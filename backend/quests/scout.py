"""What a Scout can do from their signed link (SID-76..81). No account needed.

The Scout sees the ask, their share and QuestMaster's suggestions from their OWN contacts, picks a
Helper (or names someone new), writes a one-line vouch that QuestMaster checks (at most one
clarification; it never certifies truth), and forwards. Server guards keep roles pairwise distinct,
honour the do-not-contact list, and never expose the Helper's contact details to the Requester.
"""

from __future__ import annotations

from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from contacts import identity
from contacts.models import Contact, Suppression
from core.errors import InvalidTransition
from core.messaging import deliver
from questmaster.fallbacks import vouch_check_fallback, with_fallback
from questmaster.llm import data_block
from quests import emails
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.models import Invite, Quest, Route
from quests.routing import invited_on_quest
from quests.state import transition, transition_route
from quests.tokens import invite_url, mint_invite
from rewards.ledger import test_label
from rewards.split import split_reward

OPEN_FOR_SCOUT = (Route.Status.PENDING, Route.Status.VOUCHED)
RESEND_GAP = timedelta(seconds=60)  # "Send for me" twice within this is one message, not two


def reward_view(quest: Quest, role: str) -> dict:
    if quest.reward_type == Quest.RewardType.CASH:
        split = split_reward(quest.reward_cents, quest.currency, quest.helper_share_pct)
        share = split.scout_cents if role == "SCOUT" else split.helper_cents
        return {
            "type": "CASH",
            "simulated": True,
            "currency": split.currency,
            "total_cents": split.total_cents,
            "share_cents": share,
            "label": test_label(),
        }
    if quest.reward_type == Quest.RewardType.PERK and quest.perk:
        return {"type": "PERK", "perk": quest.perk, "label": quest.perk}
    return {"type": "FREE", "label": "No cash reward"}


def _suggestions(route: Route) -> list[dict]:
    """QuestMaster's picks, refreshed from the Scout's own contacts (deleted/declined/suppressed dropped)."""
    ids = [s.get("contact_id") for s in route.suggested_contacts or []]
    contacts = {c.pk: c for c in Contact.objects.filter(owner=route.scout, pk__in=ids)}
    rows = []
    for entry in route.suggested_contacts or []:
        contact = contacts.get(entry.get("contact_id"))
        if contact is None or contact.pk in (route.declined_helpers or []) or not allowed_helper(route, contact):
            continue
        rows.append(
            {
                "contact_id": contact.pk,
                "display_name": contact.display_name,
                "title": contact.title or None,
                "company": contact.company or None,
                "reason": entry.get("reason", ""),
                "evidence": entry.get("evidence", []),
                "confidence": entry.get("confidence", "medium"),
            }
        )
    return rows


def scout_card(route: Route) -> dict:
    quest = route.quest
    # Open while the Scout can still act: before they vouch, or while an AI stand-in's vouch is waiting
    # on the Helper and their own pick can replace it (SID-97). Once a Helper has said yes it is closed.
    replaceable = route.actor == Route.Actor.STAND_IN and route.status in (Route.Status.VOUCHED, Route.Status.FORWARDED)
    is_open = (route.status in OPEN_FOR_SCOUT or replaceable) and not quest.is_final
    return {
        "status": "OPEN" if is_open else "CLOSED",
        "message": None if is_open else "Thanks, this quest has moved on.",
        "requester": {"display_name": quest.requester.display_name or "A friend"},
        "quest": {
            "ask": quest.ask,
            "mode": quest.mode,
            "location": quest.location,
            "window_start": quest.window_start,
            "window_end": quest.window_end,
            "duration_minutes": quest.duration_minutes,
        },
        "reward": reward_view(quest, "SCOUT"),
        "suggested_helpers": _suggestions(route) if is_open else [],
        "stand_in": route.actor == Route.Actor.STAND_IN,
        "clarification": (route.vouch_check or {}).get("clarification")
        if route.status == Route.Status.PENDING
        else None,
    }


def allowed_helper(route: Route, contact: Contact) -> bool:
    """Pairwise-distinct roles and the do-not-contact list (SID-81)."""
    hashes = set(contact.identifier_hashes())
    quest = route.quest
    blocked = set(identity.identifier_hashes(quest.requester.email, None)) | set(
        identity.identifier_hashes(route.scout.email, None)
    )
    # Anyone already invited on another route of this quest (or who passed on this one) isn't asked twice.
    invited_ids, invited_hashes = invited_on_quest(quest, exclude_route=route)
    if contact.pk in invited_ids:
        return False
    if hashes & (blocked | invited_hashes):
        return False
    return not Suppression.is_suppressed(list(hashes))


def search_own_contacts(route: Route, query: str) -> list[dict]:
    contacts = Contact.objects.filter(owner=route.scout).order_by("display_name")
    if query:
        contacts = (
            contacts.filter(display_name__icontains=query)
            | contacts.filter(title__icontains=query)
            | contacts.filter(company__icontains=query)
        )
    rows = []
    for contact in contacts[:50]:
        if contact.pk in (route.declined_helpers or []) or not allowed_helper(route, contact):
            continue
        rows.append(
            {
                "contact_id": contact.pk,
                "display_name": contact.display_name,
                "title": contact.title or None,
                "company": contact.company or None,
            }
        )
    return rows


def _resolve_helper(route: Route, contact_id: int | None, new_person: dict | None) -> tuple[Contact, str]:
    if contact_id:
        contact = Contact.objects.filter(owner=route.scout, pk=contact_id).first()
        if contact is None:
            raise ValidationError({"contact_id": ["That isn't one of your contacts."]})
        suggested = {s.get("contact_id") for s in route.suggested_contacts or []}
        choice = Route.HelperChoice.SUGGESTED if contact.pk in suggested else Route.HelperChoice.SCOUT_CHOSEN
    else:
        person = new_person or {}
        email, phone = (person.get("email") or "").strip(), (person.get("phone") or "").strip()
        if not person.get("name") or not (identity.normalize_email(email) or identity.normalize_phone(phone)):
            raise ValidationError({"new_person": ["Give a name and a valid email or phone."]})
        existing = Contact.objects.filter(
            owner=route.scout, contact_hash__in=identity.identifier_hashes(email, phone)
        ).first()
        if existing is not None:  # already in their contacts: reuse, don't duplicate
            contact, choice = existing, Route.HelperChoice.SCOUT_CHOSEN
        else:
            contact = Contact(
                owner=route.scout,
                source=Contact.Source.MANUAL,
                display_name=person["name"][:200],
                email=email,
                phone=phone,
                provenance={"email": "MANUAL", "phone": "MANUAL", "added_on_quest": str(route.quest_id)},
            )
            choice = Route.HelperChoice.NEW_PERSON
    if contact.pk in (route.declined_helpers or []):
        raise ValidationError({"contact_id": ["That person already passed on this quest."]})
    if not allowed_helper(route, contact):
        # Neutral wording: don't reveal whether someone opted out.
        raise ValidationError({"contact_id": ["That person can't be invited for this quest."]})
    if contact.pk is None:
        contact.save()
    return contact, choice


TAKEOVER_STATUSES = (Route.Status.VOUCHED, Route.Status.FORWARDED, Route.Status.ACCEPTED)


def vouch(
    route: Route, *, contact_id: int | None, new_person: dict | None, text: str, actor_kind: str = "HUMAN"
) -> dict:
    """Pick a Helper + one-line vouch. QuestMaster may ask ONE clarification; the second try always goes.

    An AI stand-in (SID-96) vouches only while the route still waits on the Scout, and skips the check
    (its vouch is grounded in the contact's fields already). A real Scout's vouch after a stand-in's
    replaces it (SID-97): before the Helper accepted it may also change the Helper; after, only the words."""
    from quests.helper import take_over

    stand_in = actor_kind == "STAND_IN"
    route = Route.objects.select_related("quest", "scout", "quest__requester", "helper_contact").get(pk=route.pk)
    takeover = not stand_in and route.actor == Route.Actor.STAND_IN and route.status in TAKEOVER_STATUSES
    allowed = (Route.Status.PENDING,) if stand_in else OPEN_FOR_SCOUT
    if (route.status not in allowed and not takeover) or route.quest.is_final:
        raise InvalidTransition("This quest has moved on.")
    text = " ".join((text or "").split())
    if not text:
        raise ValidationError({"vouch": ["Write one line about why they fit."]})
    if sanitize_text(text) != text:
        # The vouch is shown to the Helper and on the receipt; contact details must never ride along.
        raise ValidationError({"vouch": ["Leave out emails and phone numbers."]})
    if takeover and route.status == Route.Status.ACCEPTED:
        contact, choice = route.helper_contact, route.helper_choice  # never undo the Helper's yes
    else:
        contact, choice = _resolve_helper(route, contact_id, new_person)

    fits = True
    if not stand_in:
        already_clarified = bool((route.vouch_check or {}).get("clarification"))
        check, used_fallback = with_fallback(
            "vouch_check",
            "Check this vouch against the ask:\n"
            + data_block(
                {
                    "ask": route.quest.ask,
                    "criteria": route.quest.criteria,
                    "helper": {"title": contact.title, "company": contact.company},
                    "vouch": text,
                }
            ),
            vouch_check_fallback,
            quest=route.quest,
        )
        record_event(
            quest=route.quest,
            type=EventType.VOUCH_CHECKED,
            actor="QuestMaster",
            actor_kind="SYSTEM" if used_fallback else "AI",
            reference=str(route.pk),
            summary="Vouch checked against the ask."
            if check.fits or already_clarified
            else "QuestMaster asked one question.",
            data={"fits": check.fits, "clarification_asked": bool(check.clarification) and not already_clarified},
        )
        if check.clarification and not already_clarified:
            route.vouch_check = {"fits": check.fits, "clarification": check.clarification}
            route.save(update_fields=["vouch_check", "updated_at"])
            return {"status": "CLARIFY", "clarification": check.clarification}
        fits = check.fits

    with transaction.atomic():
        # Lock order everywhere: quest, then route, then invite (matches quests.helper.accept_invite).
        quest = Quest.objects.select_for_update().get(pk=route.quest_id)
        locked = Route.objects.select_for_update().get(pk=route.pk)
        if stand_in:
            still_open = locked.status == Route.Status.PENDING
        elif takeover:
            still_open = locked.actor == Route.Actor.STAND_IN and locked.status in TAKEOVER_STATUSES
        else:
            still_open = locked.status in OPEN_FOR_SCOUT
        if not still_open or quest.is_final:
            raise InvalidTransition("This quest has moved on.")
        changed = bool(locked.helper_contact_id and locked.helper_contact_id != contact.pk)
        if changed:
            # A different Helper now: the old Helper link stops working.
            Invite.objects.filter(route=route, role=Invite.Role.HELPER, revoked_at__isnull=True).update(
                revoked_at=timezone.now()
            )
        route.helper_contact, route.helper_choice, route.vouch = contact, choice, text[:280]
        route.vouch_check = {
            "fits": fits,
            "clarification": None,
            "checked_against_ask": not stand_in,
            "by": actor_kind,
        }
        route.actor = Route.Actor.STAND_IN if stand_in else Route.Actor.HUMAN
        route.save(update_fields=["helper_contact", "helper_choice", "vouch", "vouch_check", "actor", "updated_at"])
        scout_name = route.scout.display_name or "The Scout"
        actor = f"AI stand-in for {first_name(scout_name)}" if stand_in else scout_name
        if takeover:
            took = f"{first_name(scout_name)} wrote their own vouch, replacing the AI stand-in's."
            take_over(quest, locked, took, step="SCOUT")
        # The Requester sees who is being asked as soon as the Scout vouches (Jimmy, Dec 5): name, title
        # and company, never contact details. The Scout's words go out with the invite (and again on
        # route_accepted). helper_choice says whether the Scout took QuestMaster's suggestion or chose
        # someone themselves (SID-122). The ranked list is those same public fields for the suggestions,
        # so the run screen can light the near-misses.
        asked = contact.display_name or "someone they know"
        vouched = {
            "helper": {
                "display_name": contact.display_name or None,
                "title": contact.title or None,
                "company": contact.company or None,
            },
            "helper_choice": choice,
            "stand_in": stand_in,
            "ranked": [
                {"display_name": row["display_name"], "title": row["title"], "company": row["company"]}
                for row in _suggestions(route)
                if row.get("display_name")
            ][:5],
        }
        if locked.status == Route.Status.PENDING:
            transition_route(
                route.pk,
                Route.Status.VOUCHED,
                actor=actor,
                actor_kind=actor_kind,
                reason=f"An AI stand-in vouched for {first_name(scout_name)}'s pick, {asked}."
                if stand_in
                else f"{scout_name} vouched for {asked}.",
                data=vouched,
            )
            transition(route.quest_id, Quest.Status.VOUCHED, actor=actor, actor_kind=actor_kind)
        elif changed:
            # A different person now (no state change, so no transition): the timeline names the final one.
            record_event(
                quest=quest,
                type=EventType.ROUTE_VOUCHED,
                actor=actor,
                actor_kind=actor_kind,
                reference=str(route.pk),
                summary=f"{scout_name} changed their pick to {asked}.",
                data=vouched | {"changed": True},
            )
        link = None
        if locked.status != Route.Status.ACCEPTED:
            _, raw = mint_invite(route, Invite.Role.HELPER)
            link = invite_url(Invite.Role.HELPER, raw)
    return {"status": "VOUCHED", "helper_link": link, "share_text": share_text(route), "took_over": takeover}


def first_name(name: str) -> str:
    return (name or "").split()[0] if (name or "").split() else "there"


def referrer_label(route: Route) -> str:
    """How the Helper hears who referred them: the Scout by name only with mention_allowed."""
    from accounts.services import consent_for

    requester = route.quest.requester.display_name or "A friend"
    if consent_for(route.scout, route.quest.requester).mention_allowed:
        return f"{route.scout.display_name or 'A friend'} (a friend of {requester})"
    return f"a friend of {requester}"


def stand_in_for(route: Route) -> str:
    """Whom an AI stand-in speaks for, as the Helper may hear it: the Scout's first name only with
    mention_allowed, else just "a friend of <Requester>"."""
    from accounts.services import consent_for

    if consent_for(route.scout, route.quest.requester).mention_allowed:
        return first_name(route.scout.display_name)
    return f"a friend of {route.quest.requester.display_name or 'the Requester'}"


def share_text(route: Route) -> str:
    return f"{route.quest.requester.display_name or 'A friend'} is looking for: {route.quest.ask} — I thought of you."


def forward(route: Route, *, channel: str, stand_in: bool = False) -> dict:
    """Record how the Scout forwarded. "SEND_FOR_ME" emails/texts the Helper, naming the Requester and
    the referrer (the Scout only if mention_allowed). Copy/share is done on the Scout's device."""
    route = Route.objects.select_related("quest", "scout", "quest__requester", "helper_contact").get(pk=route.pk)
    # FORWARDED again is fine: e.g. the Scout shared the link and then also tapped "Send for me".
    if route.status not in (Route.Status.VOUCHED, Route.Status.FORWARDED) or route.quest.is_final:
        raise InvalidTransition("Vouch for a Helper first.")
    sent = None
    if channel == "SEND_FOR_ME":
        helper = route.helper_contact
        if Suppression.is_suppressed(helper.identifier_hashes()):  # opted out after the vouch
            raise InvalidTransition("That person can't be invited for this quest.")
        just_sent = Invite.objects.filter(
            route=route,
            role=Invite.Role.HELPER,
            contact=helper,
            channel__in=(Invite.Channel.EMAIL, Invite.Channel.SMS),
            revoked_at__isnull=True,
            created_at__gte=timezone.now() - RESEND_GAP,
        ).exists()
        if just_sent:  # a double tap or a retried request: one message is enough
            return {"status": "FORWARDED"}
        invite, raw = mint_invite(route, Invite.Role.HELPER, Invite.Channel.EMAIL)
        link = invite_url(Invite.Role.HELPER, raw)
        email = emails.helper_invite(route, link, invite.expires_at, stand_in=stand_in)
        result, attempts = deliver(
            phone=helper.phone,
            sms_text=emails.helper_sms(route, link, stand_in=stand_in),
            email_to=helper.email,
            subject=email.subject,
            text=email.text,
            html=email.html,
            idempotency_key=f"helper-invite:{invite.pk}",
        )
        sent = result.sent
        if not sent:
            invite.revoked_at = timezone.now()  # never delivered; the copy link still works
            invite.save(update_fields=["revoked_at"])
            record_event(
                quest=route.quest,
                type=EventType.SEND_FAILED,
                actor="system",
                actor_kind="SYSTEM",
                reference=str(route.pk),
                summary="Couldn't send the Helper invite; the Scout can copy the link instead.",
                data={
                    "channel": result.channel,
                    "reason": result.reason or None,
                    "attempts": attempts,
                    "stand_in": stand_in,
                },
            )
            return {"status": "NOT_SENT", "message": "We couldn't send it. Copy the link and send it yourself."}
        if result.channel == "SMS":
            invite.channel = Invite.Channel.SMS
            invite.save(update_fields=["channel"])
    transition_route(
        route.pk,
        Route.Status.FORWARDED,
        actor=f"AI stand-in for {first_name(route.scout.display_name)}"
        if stand_in
        else route.scout.display_name or "Scout",
        actor_kind="STAND_IN" if stand_in else "HUMAN",
        reason="Forwarded to the Helper.",
        data={"channel": channel, "stand_in": stand_in},
    )
    record_event(
        quest=route.quest,
        type=EventType.INVITE_SENT,
        actor="system",
        actor_kind="SYSTEM",
        reference=str(route.pk),
        summary="Helper invite sent." if sent else "Scout shared the Helper link.",
        data={
            "channel": channel,
            "stand_in": stand_in,
            "sent_by": result.channel if sent else None,
            "message_id": (result.provider_id or None) if sent else None,
            "vouch": (route.vouch or "").strip() or None,
        },
    )
    return {"status": "FORWARDED"}


def decline(route: Route, *, reason: str, actor_kind: str = "HUMAN") -> dict:
    from quests.dispatch import move_to_next_scout

    allowed = (Route.Status.PENDING,) if actor_kind == "STAND_IN" else OPEN_FOR_SCOUT
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=route.quest_id)
        locked = Route.objects.select_for_update().get(pk=route.pk)
        if locked.status not in allowed or quest.is_final:
            raise InvalidTransition("This quest has moved on.")
        locked.decline_reason = "NO_FIT" if reason == "no_fit" else "CANT_HELP"
        locked.save(update_fields=["decline_reason", "updated_at"])
        # The Requester only ever sees a neutral line, never the reason (protects the friendship).
        move_to_next_scout(quest, reason="Trying someone else.", declined=True)
    return {"status": "DECLINED", "message": "Thanks for letting us know."}
