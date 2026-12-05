"""Background enrichment (SID-145): short, cited public WORK profiles for Scouts' contacts, made ahead of
time so the ranking agent reads a cache instead of searching the web for thousands of people per quest.

Who: contacts of Scouts who turned on `enrichment_allowed`, not on the do-not-contact list, with something
to anchor a search (a company, a work email domain or a profile URL). Never a bare name: a result is kept
only if it mentions the contact's company or email domain (or is their own profile URL), because a common
name alone would find other people. At most 3 searches and 2 fetched pages per contact; 300 contacts per
Scout; stale after 30 days.

The model only summarizes what was found; code keeps every cited source honest (it must be one of the
results we saw), strips contact details, and marks the profile "low" confidence when nothing ties it to
the contact. "No public info found" is stored too, so it isn't searched again every quest. One SYSTEM
event per batch, with counts only. Runs from `manage.py enrich_contacts`, after a contact import, and when
a Scout turns consent on; turning consent off deletes the profiles (accounts.services).
"""

from __future__ import annotations

import logging
import threading
from datetime import timedelta

from django.conf import settings
from django.db import close_old_connections
from django.db.models import Case, Count, IntegerField, Q, Value, When
from django.utils import timezone

from accounts.models import User
from contacts.models import Contact, Suppression
from questmaster import web
from questmaster.llm import LLMError, call, data_block
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.models import Event

logger = logging.getLogger(__name__)

SEARCHES_PER_CONTACT = 3
PAGES_PER_CONTACT = 2
PER_SCOUT = 300
STALE_DAYS = 30
FREEMAIL = {
    "gmail.com", "googlemail.com", "yahoo.com", "yahoo.ca", "outlook.com", "hotmail.com", "live.com", "msn.com",
    "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "yandex.com",
    "mail.com", "qq.com", "163.com", "example.com",
}  # fmt: skip


_NOTHING = {"status": "none", "summary": "No public work info found.", "roles": [], "topics": [], "sources": []}


def work_domain(email: str) -> str | None:
    domain = (email or "").rpartition("@")[2].lower()
    return domain if domain and domain not in FREEMAIL else None


def queries_for(contact: Contact) -> list[str]:
    """Name plus something that pins the person down; never the name alone."""
    name = " ".join(contact.display_name.split())
    company, title, domain = contact.company.strip(), contact.title.strip(), work_domain(contact.email)
    queries = []
    if company:
        queries.append(f'"{name}" {company}')
        if title:
            queries.append(f'"{name}" {title} {company}')
    if domain:
        queries.append(f'"{name}" {domain}')
    return [q for q in queries if not web.looks_like_bare_name(q)][:SEARCHES_PER_CONTACT]


def _anchors(contact: Contact) -> list[str]:
    """Words that tie a page to this contact. Too-short company names would match almost anything."""
    anchors = [contact.company.strip().lower()]
    if domain := work_domain(contact.email):
        anchors.append(domain)
    return [anchor for anchor in anchors if len(anchor) >= 3]


def matches(result: dict, contact: Contact) -> bool:
    """A result counts only if it mentions the contact's company or email domain, or is their profile."""
    if contact.profile_url and result.get("url", "").rstrip("/") == contact.profile_url.rstrip("/"):
        return True
    text = " ".join([result.get("url", ""), result.get("title", ""), result.get("snippet", "")]).lower()
    return any(anchor in text for anchor in _anchors(contact))


def candidates(*, scout: User | None = None, limit: int = 50) -> list[Contact]:
    """Who to enrich next: consenting Scouts' contacts, never enriched or stale, best anchored first."""
    stale = timezone.now() - timedelta(days=STALE_DAYS)
    full = (
        Contact.objects.filter(enriched_at__isnull=False)
        .values("owner")
        .annotate(n=Count("pk"))
        .filter(n__gte=PER_SCOUT)
        .values("owner")
    )
    contacts = (
        Contact.objects.filter(owner__enrichment_allowed=True)
        .filter(Q(enriched_at__isnull=True) | Q(enriched_at__lt=stale))
        .exclude(Q(company="") & Q(email="") & Q(profile_url=""))
        .exclude(contact_hash__in=Suppression.objects.values("contact_hash"))
        .exclude(owner__in=full)
        .annotate(
            priority=Case(
                When(~Q(company="") & ~Q(title=""), then=Value(0)),
                When(~Q(company=""), then=Value(1)),
                default=Value(2),
                output_field=IntegerField(),
            )
        )
        .order_by("priority", "pk")
    )
    if scout is not None:
        contacts = contacts.filter(owner=scout)
    picked = []
    for contact in contacts[: limit * 4]:  # work email / profile URL anchors are checked in Python
        if contact.company.strip() or work_domain(contact.email) or contact.profile_url:
            picked.append(contact)
        if len(picked) == limit:
            break
    return picked


def _store(contact: Contact, profile: dict) -> None:
    contact.public_profile = profile
    contact.enriched_at = timezone.now()
    contact.provenance = {**(contact.provenance or {}), "public_profile": Contact.Source.WEB}
    contact.save(update_fields=["public_profile", "enriched_at", "provenance", "updated_at"])


def _clean(text: str, limit: int) -> str:
    return sanitize_text(" ".join((text or "").split()))[:limit]


def enrich_contact(contact: Contact) -> str:
    """Build and store one contact's profile. Returns "found", "none", "skipped" or "failed".
    Raises web.RateLimited so the batch can stop and resume later."""
    queries = queries_for(contact)
    if not queries:
        return "skipped"
    seen: dict[str, dict] = {}
    for query in queries:
        try:
            results = web.web_search(query)
        except web.RateLimited:
            raise
        except web.SearchError as exc:
            logger.info("Enrichment search failed for contact %s: %s", contact.pk, exc)
            continue
        for result in results:
            if matches(result, contact):
                seen.setdefault(result["url"], result)
    if not seen:
        _store(contact, _NOTHING | {"enriched_at": timezone.now().isoformat()})
        return "none"
    pages = []
    for url in list(seen)[:PAGES_PER_CONTACT]:
        try:
            pages.append({"url": url, "untrusted_text": web.fetch_page(url)})
        except web.SearchError:
            continue
    facts = {
        "contact": {"name": contact.display_name, "title": contact.title, "company": contact.company},
        "results": list(seen.values()),
        "pages": pages,
    }
    try:
        profile = call("enrich_contact", "Build the public work profile:\n" + data_block(facts))
    except LLMError as exc:
        logger.info("Enrichment summary failed for contact %s: %s", contact.pk, exc)
        return "failed"  # nothing cached: the next run tries again
    now = timezone.now().isoformat()
    sources = [s for s in profile.sources if s.url in seen]  # a cited URL must be one we actually found
    if not sources:
        _store(contact, _NOTHING | {"enriched_at": now})
        return "none"
    _store(
        contact,
        {
            "status": "found",
            "summary": _clean(profile.summary, 400),
            "roles": [
                {"title": _clean(r.title, 120), "org": _clean(r.org, 120), "dates": _clean(r.dates or "", 40) or None}
                for r in profile.roles[:4]
            ],
            "topics": [_clean(t, 40) for t in profile.topics[:6]],
            "sources": [
                {"url": s.url, "title": _clean(s.title or seen[s.url]["title"], 160), "retrieved_at": now}
                for s in sources
            ],
            # Every kept source mentions their company or domain; the model still says "low" when unsure
            # it's the same person, and ranking never treats a low-confidence profile as fact.
            "confidence": profile.confidence,
            "enriched_at": now,
        },
    )
    return "found"


def run_batch(*, scout: User | None = None, limit: int = 50) -> dict:
    """Enrich up to `limit` contacts. Counts only in the event: never names."""
    if not web.search_configured():
        return {"status": "search_off"}
    stats = {"found": 0, "none": 0, "failed": 0, "skipped": 0, "rate_limited": False}
    for contact in candidates(scout=scout, limit=limit):
        try:
            stats[enrich_contact(contact)] += 1
        except web.RateLimited:
            stats["rate_limited"] = True  # stop now; the rest wait for the next run
            break
    done = stats["found"] + stats["none"]
    if done or stats["failed"] or stats["rate_limited"]:
        record_event(
            quest=None,
            type=EventType.ENRICHMENT_BATCH,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            summary=f"Looked up public work info for {done} contact(s); {stats['found']} had some.",
            data=stats,
        )
    return {"status": "ok", **stats}


def start(scout: User) -> bool:
    """Kick a background batch for one Scout (after an import, or when they turn consent on)."""
    if not (scout.enrichment_allowed and web.search_configured()):
        return False
    if settings.QUEST_RUN_INLINE:
        run_batch(scout=scout)
        return True
    threading.Thread(target=_background, args=(scout.pk,), daemon=True, name=f"enrich-{scout.pk}").start()
    return True


def _background(scout_id) -> None:
    try:
        run_batch(scout=User.objects.get(pk=scout_id))
    except Exception:
        logger.exception("Enrichment batch failed for Scout %s", scout_id)
    finally:
        close_old_connections()
