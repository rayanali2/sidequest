"""Who may be a Scout, which contacts may be considered, and the keyword fallback ranking
(SID-69, SID-70). These are hard rules in code: the ranking agent (SID-71) only ever sees this pool.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from django.db.models import Q

from accounts.models import Friendship, RoutingConsent, User
from contacts import identity
from contacts.models import Contact, Suppression
from quests.models import Quest, Route

POOL_CAP = 200  # per Scout, so one agent run stays small
_WORD = re.compile(r"[a-z][a-z0-9+-]{1,}")
_STOP = {"the", "and", "for", "with", "who", "a", "an", "of", "at", "in", "to", "on", "my", "need", "someone"}


def eligible_scouts(requester: User, quest: Quest | None = None) -> list[User]:
    """Confirmed friends who granted `routing_allowed` to this Requester and have contacts.
    Scouts already tried on this quest are skipped."""
    friendships = Friendship.objects.filter(
        Q(user_a=requester) | Q(user_b=requester), status=Friendship.Status.CONFIRMED
    ).values_list("user_a_id", "user_b_id")
    friend_ids = {b if a == requester.pk else a for a, b in friendships}
    allowed = set(
        RoutingConsent.objects.filter(scout_id__in=friend_ids, requester=requester, routing_allowed=True).values_list(
            "scout_id", flat=True
        )
    )
    with_contacts = set(Contact.objects.filter(owner_id__in=allowed).values_list("owner_id", flat=True).distinct())
    tried = set(Route.objects.filter(quest=quest).values_list("scout_id", flat=True)) if quest else set()
    ids = (allowed & with_contacts) - tried - {requester.pk}
    return list(User.objects.filter(pk__in=ids, is_active=True).order_by("pk"))


def invited_on_quest(quest: Quest, exclude_route: Route | None = None) -> tuple[set[int], set[str]]:
    """Contact ids and identifier hashes of everyone already asked to help on this quest: the current
    Helper of every route plus every Helper who passed. Matching by hash catches the same person in
    two Scouts' contacts."""
    routes = Route.objects.filter(quest=quest)
    if exclude_route is not None:
        routes = routes.exclude(pk=exclude_route.pk)
    ids: set[int] = set()
    for helper_id, declined in routes.values_list("helper_contact_id", "declined_helpers"):
        if helper_id:
            ids.add(helper_id)
        ids.update(declined or [])
    if exclude_route is not None:
        ids.update(exclude_route.declined_helpers or [])
    hashes: set[str] = set()
    for contact in Contact.objects.filter(pk__in=ids):
        hashes.update(contact.identifier_hashes())
    return ids, hashes


def candidate_pool(quest: Quest, scouts: list[User] | None = None) -> dict[int, list[Contact]]:
    """For each eligible Scout, the contacts the ranking may consider. Never includes the Requester,
    the Scout themselves, suppressed people or anyone already invited for this quest."""
    scouts = scouts if scouts is not None else eligible_scouts(quest.requester, quest)
    invited_ids, invited_hashes = invited_on_quest(quest)
    blocked = set(identity.identifier_hashes(quest.requester.email, None)) | invited_hashes
    pool: dict[int, list[Contact]] = {}
    for scout in scouts:
        scout_hashes = set(identity.identifier_hashes(scout.email, None))
        contacts = []
        for contact in Contact.objects.filter(owner=scout).order_by("pk"):
            hashes = set(contact.identifier_hashes())
            if contact.pk in invited_ids or hashes & (blocked | scout_hashes):
                continue
            if Suppression.is_suppressed(list(hashes)):
                continue
            contacts.append(contact)
            if len(contacts) >= POOL_CAP:
                break
        if contacts:
            pool[scout.pk] = contacts
    return pool


def ask_terms(quest: Quest) -> set[str]:
    structured = quest.structured or {}
    text = " ".join(
        [
            quest.ask,
            quest.criteria,
            " ".join(structured.get("tags") or []),
            " ".join(structured.get("qualifications") or []),
        ]
    ).lower()
    return {w for w in _WORD.findall(text) if w not in _STOP}


@dataclass
class ScoredContact:
    contact: Contact
    score: int
    evidence: list[dict] = field(default_factory=list)


def _profile_quote(profile: dict, hits: set[str]) -> str:
    """A verbatim piece of the cached profile that matched (a summary sentence, else a topic), so the
    evidence can be checked against the field like any other."""
    for sentence in re.split(r"(?<=[.!?])\s+", profile.get("summary") or ""):
        if hits & set(_WORD.findall(sentence.lower())):
            return sentence
    for topic in profile.get("topics") or []:
        if hits & set(_WORD.findall(topic.lower())):
            return topic
    return ""


def score_contact(contact: Contact, terms: set[str]) -> ScoredContact:
    """Keyword score with the matching fields cited as evidence (title 3, tags 2, company 1, profile 1)."""
    profile = contact.public_profile or {}
    fields = [
        ("title", contact.title, 3),
        ("tags", " ".join(contact.tags or []), 2),
        ("company", contact.company, 1),
        ("public_profile", " ".join([profile.get("summary", "")] + list(profile.get("topics") or [])), 1),
    ]
    score, evidence = 0, []
    for name, value, weight in fields:
        hits = terms & set(_WORD.findall((value or "").lower()))
        if hits:
            score += weight * len(hits)
            cited = value if name != "public_profile" else _profile_quote(profile, hits)
            evidence.append({"type": "field", "field": name, "value": cited[:200]})
    return ScoredContact(contact, score, evidence)


def _with_history(reason: str, past) -> str:
    said = past.text()
    return f"{reason}. {said}." if said else f"{reason}."


def fallback_ranking(quest: Quest, pool: dict[int, list[Contact]] | None = None) -> dict:
    """Deterministic ranking in the same shape as the agent's `Ranking` output (SID-62 fallback)."""
    from quests import history

    pool = pool if pool is not None else candidate_pool(quest)
    terms = ask_terms(quest)
    # SID-103: past results nudge the order (always less than one keyword match), from real people only.
    scout_past = history.scout_history(pool)
    past = history.contact_history(c.contact_hash for contacts in pool.values() for c in contacts)
    nobody = history.History()

    def nudge(contact: Contact) -> float:
        return past.get(contact.contact_hash or "", nobody).bonus(history.CONTACT_CAP)

    scouts = []
    for scout_id, contacts in pool.items():
        scored = sorted(
            (score_contact(c, terms) for c in contacts), key=lambda s: (-(s.score + nudge(s.contact)), s.contact.pk)
        )
        helpers = [
            {
                "contact_id": s.contact.pk,
                "reason": _with_history(
                    "Matches the ask on " + ", ".join(e["field"] for e in s.evidence),
                    past.get(s.contact.contact_hash or "", nobody),
                ),
                "evidence": s.evidence,
                "confidence": "medium" if s.score >= 3 else "low",
            }
            for s in scored[:3]
            if s.score > 0  # history never makes a non-match a match
        ]
        best = scored[0].score + nudge(scored[0].contact) if scored and scored[0].score > 0 else 0
        scout_was = scout_past.get(scout_id, nobody)
        scouts.append(
            {
                "scout_id": scout_id,
                "reason": _with_history(
                    f"{len(helpers)} contact(s) match the ask" if helpers else "No clear match in their contacts",
                    scout_was,
                ),
                "helpers": helpers,
                "_score": best + (scout_was.bonus(history.SCOUT_CAP) if helpers else 0),
            }
        )
    scouts.sort(key=lambda s: (-s["_score"], s["scout_id"]))
    for scout in scouts:
        scout.pop("_score")
    return {"scouts": scouts}
