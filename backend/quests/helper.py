"""What a Helper can do from their signed link (SID-82..85). No account, no app.

The card shows only what the Helper needs to decide: the ask, who referred them (the Scout by name
only with mention_allowed), the vouch, the action, the duration, their share and the meetup options
from the quest (never inferred from the Helper's location).

`accept_helper` is the only code that sets the winning Helper. It locks quest, then route, then
invite (the same order the Scout's vouch uses), checks eligibility under the lock, and revokes every
other Helper link on the quest, so two accepts, or an accept racing a decline, can't both win.

Decline and "don't contact me again" go back to the same Scout for another Helper (at most
MAX_HELPERS_PER_SCOUT), then to the next Scout, then an honest expiry. Opting out is recorded first
and works from any link, even an expired or filled one.
"""

from __future__ import annotations

import re

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from contacts.models import Contact, Suppression
from core.errors import AlreadyFilled, InvalidTransition, LinkExpired
from core.messaging import send_email
from questmaster.fallbacks import meetup_brief_template, with_fallback
from questmaster.llm import data_block
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.models import Completion, Event, Invite, Quest, Route
from quests.scout import allowed_helper, first_name, referrer_label, reward_view
from quests.state import transition, transition_route
from quests.tokens import invite_url, mint_invite, resolve_invite

QS, RS = Quest.Status, Route.Status
FILLED = (QS.ACCEPTED, QS.CHECKED_IN, QS.COMPLETED)
LIVE_ROUTE = (RS.VOUCHED, RS.FORWARDED)

MESSAGES = {
    "OPEN": None,
    "ACCEPTED": "You're in. The meetup details are below.",
    "CHECKED_IN": "Checked in. Once the favor's done, confirm it below.",
    "COMPLETED": "Done. Thanks for helping!",
    "FILLED": "This one's filled. Thanks for looking!",
    "CLOSED": "Thanks, this quest has moved on.",
    "CANCELLED": "The Requester cancelled this quest.",
    "EXPIRED": "This quest has expired.",
}


def is_winner(invite: Invite, route: Route) -> bool:
    """This link belongs to the Helper who accepted (several links can exist for that one person)."""
    return route.status == RS.ACCEPTED and invite.revoked_at is None and invite.contact_id == route.helper_contact_id


def is_live(invite: Invite, route: Route, quest: Quest) -> bool:
    return (
        invite.revoked_at is None
        and invite.expires_at > timezone.now()
        and invite.contact_id is not None
        and invite.contact_id == route.helper_contact_id
        and route.status in LIVE_ROUTE
        and quest.status == QS.VOUCHED
    )


def card_status(invite: Invite) -> str:
    route, quest = invite.route, invite.route.quest
    if quest.status == QS.CANCELLED:
        return "CANCELLED"
    if quest.status == QS.EXPIRED:
        return "EXPIRED"
    if is_winner(invite, route):
        return {QS.COMPLETED: "COMPLETED", QS.CHECKED_IN: "CHECKED_IN"}.get(quest.status, "ACCEPTED")
    if quest.status in FILLED:
        return "FILLED"
    return "OPEN" if is_live(invite, route, quest) else "CLOSED"


def _qualifications(quest: Quest) -> list[str]:
    listed = [q for q in (quest.structured or {}).get("qualifications") or [] if isinstance(q, str) and q.strip()]
    if quest.criteria and quest.criteria not in listed:
        listed.insert(0, quest.criteria)
    return listed


def helper_card(invite: Invite) -> dict:
    """Only what the Helper needs. Never an email, phone or profile URL for anyone."""
    route, quest = invite.route, invite.route.quest
    status = card_status(invite)
    involved = status in ("OPEN", "ACCEPTED", "CHECKED_IN", "COMPLETED")  # a stale link mustn't see a newer vouch
    completion = Completion.objects.filter(quest=quest).first() if involved else None
    remote = quest.mode == Quest.Mode.REMOTE
    return {
        # Flat on purpose: web/components/helper-link.tsx reads status, ask, location, scout, requester
        # and reward (submission/backend-gaps.md item 1).
        "status": status,
        "message": MESSAGES[status],
        "ask": (quest.structured or {}).get("structured_ask") or quest.ask,
        "success_condition": quest.success_condition or None,
        "qualifications": _qualifications(quest),
        "duration_minutes": quest.duration_minutes,
        "mode": quest.mode,
        "location": None if remote else (quest.location or None),
        "window_start": quest.window_start,
        "window_end": quest.window_end,
        # Remote: the call link is only shown once this Helper has accepted (SID-91).
        "call_link": (quest.call_link or None) if remote and status in ("ACCEPTED", "COMPLETED") else None,
        "requester": {"display_name": quest.requester.display_name or "Someone"},
        # The Scout is named to the Helper only if they allowed it (mention_allowed).
        "scout": {"display_name": route.scout.display_name} if _scout_named(route) else None,
        "referred_by": referrer_label(route),
        "vouch": (route.vouch or None) if involved else None,
        "vouch_by_stand_in": involved and route.actor == Route.Actor.STAND_IN,
        # An AI stand-in said yes for this Helper; their own accept or decline replaces it (SID-97).
        "accepted_by_stand_in": status in ("ACCEPTED", "CHECKED_IN") and helper_step_by(route) == "STAND_IN",
        "reward": reward_view(quest, "HELPER"),
        "brief": completion.brief if completion else None,
        "progress": {
            "checked_in": bool(completion and completion.checked_in_at),
            "helper_confirmed": bool(completion and completion.helper_confirmed),
            "requester_confirmed": bool(completion and completion.requester_confirmed),
        },
        # SID-140: after completion, the Helper's share and whether to offer "Claim your reward".
        "claim": _claim_card(quest, route) if status == "COMPLETED" else None,
    }


def _claim_card(quest: Quest, route: Route) -> dict | None:
    from rewards.payouts import claim_card

    return claim_card(quest, route)


def claim_reward(raw: str, *, start: bool) -> dict:
    """SID-140: the Helper claims their share from their own link once the quest is done. Works after the
    link's expiry (the share waits with no deadline); only the Helper who did the favor can claim."""
    from rewards.payouts import claim

    invite = resolve_invite(raw, Invite.Role.HELPER, mark_redeemed=False, allow_expired=True)
    route = Route.objects.select_related("quest", "helper_contact").get(pk=invite.route_id)
    if not is_winner(invite, route):
        raise InvalidTransition("Only the Helper who did the favor can claim its reward.")
    return claim(route.quest, route, start=start)


def _scout_named(route: Route) -> bool:
    from accounts.services import consent_for

    return bool(route.scout.display_name) and consent_for(route.scout, route.quest.requester).mention_allowed


def open_card(raw: str) -> dict:
    invite = resolve_invite(raw, Invite.Role.HELPER, mark_redeemed=False)
    if Invite.objects.filter(pk=invite.pk, redeemed_at__isnull=True).update(redeemed_at=timezone.now()):
        record_event(
            quest=invite.route.quest,
            type=EventType.HELPER_OPENED,
            actor="Helper",
            actor_kind=Event.ActorKind.HUMAN,
            reference=str(invite.route_id),
            summary="The Helper opened their invite.",
        )
    return helper_card(invite)


def refuse(invite: Invite, route: Route, quest: Quest) -> None:
    """Raise the error that matches why this link can't act any more."""
    if quest.status in FILLED:
        raise AlreadyFilled("This one's filled. Thanks for looking!")
    if quest.status == QS.CANCELLED:
        raise LinkExpired("The Requester cancelled this quest.")
    if quest.status == QS.EXPIRED or invite.expires_at <= timezone.now():
        raise LinkExpired("This quest has expired.")
    raise LinkExpired("This invite is no longer active.")


def helper_step_by(route: Route) -> str | None:
    """Who said yes for the Helper on this route: HUMAN, STAND_IN, or None if nobody has yet."""
    return (route.helper_confirmation or {}).get("by")


def take_over(quest: Quest, route: Route, summary: str, *, step: str = "HELPER") -> None:
    """A real person replaced an AI stand-in's answer (SID-97). The stand-in's event stays in the log.
    `step` (SCOUT or HELPER) is whose answer it was, for the receipt."""
    replaced = (
        Event.objects.filter(quest=quest, actor_kind=Event.ActorKind.STAND_IN)
        .order_by("-id")
        .values_list("id", flat=True)
        .first()
    )
    record_event(
        quest=quest,
        type=EventType.TAKEOVER,
        actor="system",
        actor_kind=Event.ActorKind.HUMAN,
        reference=str(route.pk),
        summary=summary,
        data={"replaces_event": replaced, "step": step},
    )


def accept_helper(
    raw: str,
    *,
    qualified: bool | None = None,
    available: bool | None = None,
    actor_kind: str = Event.ActorKind.HUMAN,
) -> dict:
    """First eligible accept wins (SID-84). Same link again → success with no new events.

    `qualified` / `available` are the Helper's ticks (SID-82). An explicit "no" is refused; a page
    that doesn't ask yet sends neither, which is stored as "not stated" rather than as a yes."""
    if qualified is False or available is False:
        raise ValidationError({"confirm": ["You can accept once you meet the qualifications and are free then."]})
    found = resolve_invite(raw, Invite.Role.HELPER, mark_redeemed=False)
    return accept_invite(found.pk, qualified=qualified, available=available, actor_kind=actor_kind)


def accept_invite(
    invite_id,
    *,
    qualified: bool | None = None,
    available: bool | None = None,
    actor_kind: str = Event.ActorKind.HUMAN,
) -> dict:
    """The only code that sets the winning Helper. An AI stand-in (SID-96) comes through here too: it
    never overrides a person (a lost race is a no-op), and a person's yes after a stand-in's yes is a
    takeover (SID-97) with no second ACCEPTED event."""
    stand_in = actor_kind == Event.ActorKind.STAND_IN
    route_id, quest_id = Invite.objects.values_list("route_id", "route__quest_id").get(pk=invite_id)
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest_id)
        route = Route.objects.select_for_update().get(pk=route_id)
        invite = Invite.objects.select_for_update().get(pk=invite_id)
        now = timezone.now()
        if is_winner(invite, route):
            if not stand_in and helper_step_by(route) == Event.ActorKind.STAND_IN:
                take_over(quest, route, "The Helper confirmed the AI stand-in's yes themselves.")
                Route.objects.filter(pk=route.pk).update(
                    helper_confirmation={
                        "qualified": qualified,
                        "available": available,
                        "at": now.isoformat(),
                        "by": actor_kind,
                    },
                    updated_at=now,
                )
            brief = Completion.objects.filter(quest=quest).values_list("brief", flat=True).first()
            return {"status": "ACCEPTED", "brief": brief}
        if not is_live(invite, route, quest):
            if stand_in:
                return {"status": "NOOP"}  # a person answered first, or the quest moved on
            refuse(invite, route, quest)
        contact = route.helper_contact
        if not allowed_helper(route, contact):  # suppressed since, or the Requester/Scout under another row
            if stand_in:
                return {"status": "NOOP"}
            raise InvalidTransition("This invite can't be accepted.")
        name = contact.display_name or "The Helper"
        actor = f"AI stand-in for {first_name(name)}" if stand_in else name
        if route.status == RS.VOUCHED:  # the Scout copied the link without telling us; it was forwarded
            transition_route(
                route.pk,
                RS.FORWARDED,
                actor=actor,
                actor_kind=actor_kind,
                reason="The Helper opened the link.",
                data={"channel": "LINK"},
            )
        transition_route(
            route.pk,
            RS.ACCEPTED,
            actor=actor,
            actor_kind=actor_kind,
            reason=f"An AI stand-in accepted for {first_name(name)}." if stand_in else f"{first_name(name)} accepted.",
            # The Requester learns who the Helper is only now that the Helper has agreed (never contact details).
            data={
                "helper": {"display_name": name, "title": contact.title or None, "company": contact.company or None},
                "vouch": route.vouch or None,
                "stand_in": stand_in,
            },
        )
        transition(
            quest.pk,
            QS.ACCEPTED,
            actor=actor,
            actor_kind=actor_kind,
            reason=f"{first_name(name)} is in." if not stand_in else f"AI stand-in: {first_name(name)} is in.",
            data={"stand_in": stand_in},
        )
        Route.objects.filter(pk=route.pk).update(
            helper_confirmation={
                "qualified": qualified,
                "available": available,
                "at": now.isoformat(),
                "by": actor_kind,
            },
            updated_at=now,
        )
        Invite.objects.filter(pk=invite.pk, redeemed_at__isnull=True).update(redeemed_at=now)
        # Only one Helper wins: every other open Helper link on this quest now shows "filled".
        Invite.objects.filter(route__quest=quest, role=Invite.Role.HELPER, revoked_at__isnull=True).exclude(
            contact_id=contact.pk, route=route
        ).update(revoked_at=now)
        Completion.objects.get_or_create(quest=quest)
    return {"status": "ACCEPTED", "brief": generate_brief(quest.pk)}


def time_text(quest: Quest) -> str:
    if not quest.window_start:
        return ""
    start = timezone.localtime(quest.window_start).strftime("%I:%M %p").lstrip("0")
    if quest.window_end:
        return f"{start} to {timezone.localtime(quest.window_end).strftime('%I:%M %p').lstrip('0')}"
    return start


def _clean_brief(value, call_link: str):
    """Strip emails/phones from model text, but never cut the quest's own call link (Zoom ids are long
    digit runs that look like phone numbers)."""
    if not isinstance(value, str):
        return value
    if call_link and call_link in value:
        return call_link.join(sanitize_text(part) for part in value.split(call_link))
    return sanitize_text(value)


def generate_brief(quest_id) -> dict | None:
    """Meetup brief (AI, template fallback), stored on the Completion. First names only."""
    quest = Quest.objects.select_related("requester").get(pk=quest_id)
    route = quest.routes.filter(status=RS.ACCEPTED).select_related("helper_contact").first()
    helper = first_name(route.helper_contact.display_name) if route and route.helper_contact else "the Helper"
    requester = first_name(quest.requester.display_name or "the Requester")
    ask = (quest.structured or {}).get("structured_ask") or quest.ask
    facts = {
        "requester": requester,
        "helper": helper,
        "ask": ask,
        "mode": quest.mode,
        "location": quest.location,
        "time": time_text(quest),
        "duration_minutes": quest.duration_minutes,
        "call_link": quest.call_link,
    }

    def template():
        return meetup_brief_template(
            mode=quest.mode,
            location=quest.location,
            time_text=facts["time"],
            requester=requester,
            helper=helper,
            ask=ask,
            call_link=quest.call_link,
        )

    brief, used_fallback = with_fallback(
        "meetup_brief", "Write the meetup brief:\n" + data_block(facts), template, quest=quest
    )
    data = brief.model_dump()
    if not used_fallback and not _grounded(data, quest, facts["time"]):
        # The model added a venue, time or link that isn't in the quest: use the template instead.
        data, used_fallback = template().model_dump(), True
        record_event(
            quest=quest,
            type=EventType.AI_FALLBACK_USED,
            actor="QuestMaster",
            actor_kind=Event.ActorKind.SYSTEM,
            summary="meetup_brief used its template (the model's brief didn't match the quest).",
            data={"call": "meetup_brief", "reason": "ungrounded"},
        )
    data = {key: _clean_brief(value, quest.call_link) for key, value in data.items()}  # no contact details
    data["time"] = facts["time"] or "the agreed time"  # the time always comes from the quest record
    data["source"] = "template" if used_fallback else "ai"
    with transaction.atomic():
        live = Quest.objects.select_for_update().filter(pk=quest.pk, status__in=FILLED).exists()
        if not live:  # cancelled or expired while the model was writing: drop it
            return None
        Completion.objects.filter(quest=quest).update(brief=data)
        record_event(
            quest=quest,
            type=EventType.MEETUP_BRIEF,
            actor="QuestMaster",
            actor_kind=Event.ActorKind.SYSTEM if used_fallback else Event.ActorKind.AI,
            summary="Meetup brief ready.",
            data={"landmark": data["landmark"], "time": data["time"], "source": data["source"]},
        )
    return data


_CLOCK = re.compile(r"\b\d{1,2}(:\d{2})?\s?(am|pm)\b", re.IGNORECASE)


def _squash(text: str) -> str:
    return re.sub(r"\s+", "", text or "").lower()


def _grounded(data: dict, quest: Quest, time_text: str) -> bool:
    """Every place, time and link in the brief must come from the quest."""
    text = f"{data.get('brief', '')} {data.get('landmark', '')}"
    if quest.mode == Quest.Mode.IRL and quest.location and _squash(quest.location) not in _squash(text):
        return False
    if quest.mode == Quest.Mode.REMOTE and quest.call_link and quest.call_link not in text:
        return False
    if time_text:
        return _squash(time_text.split(" to ")[0]) in _squash(text)
    return not _CLOCK.search(text)


def decline_helper(raw: str, *, opt_out: bool = False) -> dict:
    """Decline (SID-83) or "don't contact me again" (suppression first, then the same as decline).
    Back to the same Scout; after MAX_HELPERS_PER_SCOUT, on to the next Scout (SID-85)."""
    found = resolve_invite(raw, Invite.Role.HELPER, mark_redeemed=False, allow_expired=opt_out)
    return decline_invite(found.pk, opt_out=opt_out)


def decline_invite(
    invite_id,
    *,
    opt_out: bool = False,
    actor_kind: str = Event.ActorKind.HUMAN,
    reason: str = "The Helper can't make it; back to the Scout.",
) -> dict:
    """The decline path for a person, an AI stand-in or the Helper timeout. Only a person can undo an
    accept, and only one an AI stand-in made for them (SID-97); otherwise a lost race is a no-op for the
    stand-in and the timer, and an error for a person."""
    from quests.dispatch import move_to_next_scout

    person = actor_kind == Event.ActorKind.HUMAN
    route_id, quest_id = Invite.objects.values_list("route_id", "route__quest_id").get(pk=invite_id)
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest_id)
        route = Route.objects.select_for_update().get(pk=route_id)
        invite = Invite.objects.select_for_update().get(pk=invite_id)
        newly_suppressed = 0
        if opt_out and invite.contact_id:
            who = Contact.objects.get(pk=invite.contact_id)
            newly_suppressed = Suppression.suppress(who.email, who.phone)
        takeover = (
            person
            and is_winner(invite, route)
            and helper_step_by(route) == Event.ActorKind.STAND_IN
            and quest.status == QS.ACCEPTED
        )
        if not takeover and not is_live(invite, route, quest):
            if opt_out:
                _record_opt_out(route, newly_suppressed)
                return {"status": "OPTED_OUT", "message": "Done. You won't be contacted about new quests."}
            if not person:
                return {"status": "NOOP"}
            if is_winner(invite, route):
                raise InvalidTransition("You've already accepted. If plans changed, let the Requester know.")
            refuse(invite, route, quest)
        if takeover:
            # The real Helper says no after an AI stand-in said yes for them: the real answer wins.
            take_over(quest, route, "The Helper answered themselves: they can't make it.")
            Completion.objects.filter(quest=quest).update(
                brief=None, checkin_token_hash="", pin_hash="", code_expires_at=None
            )
            transition(
                quest.pk,
                QS.VOUCHED,
                actor="system",
                actor_kind=Event.ActorKind.SYSTEM,
                reason="The AI stand-in's yes was replaced by the Helper's own answer.",
            )
        declined = [*(route.declined_helpers or []), route.helper_contact_id]
        Route.objects.filter(pk=route.pk).update(
            declined_helpers=declined, helper_confirmation=None, updated_at=timezone.now()
        )
        # Same neutral line for decline and opt-out: nobody learns that someone opted out.
        actor = {"HUMAN": "Helper", "STAND_IN": "AI stand-in for the Helper"}.get(actor_kind, "system")
        transition_route(route.pk, RS.PENDING, actor=actor, actor_kind=actor_kind, reason=reason)
        transition(
            quest.pk,
            QS.SCOUTING,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            reason="Back to the Scout for another Helper.",
        )
        if opt_out:
            _record_opt_out(route, newly_suppressed)
        exhausted = len(declined) >= settings.MAX_HELPERS_PER_SCOUT
    if exhausted:
        move_to_next_scout(quest, reason="Trying someone else.")
    else:
        ask_scout_to_repick(route.pk, Contact.objects.get(pk=declined[-1]).display_name)
    if opt_out:
        return {"status": "OPTED_OUT", "message": "Done. You won't be contacted about new quests."}
    return {"status": "DECLINED", "message": "Thanks for letting us know."}


def _record_opt_out(route: Route, newly_suppressed: int) -> None:
    """Audit-log only (no quest, so it never shows on the Requester's timeline)."""
    if newly_suppressed:
        record_event(
            type=EventType.OPTED_OUT,
            actor="Helper",
            actor_kind=Event.ActorKind.HUMAN,
            reference=str(route.pk),
            summary="Someone asked not to be contacted again.",
            data={"identifiers": newly_suppressed},
        )


def ask_scout_to_repick(route_id, helper_name: str) -> None:
    """Tell the Scout their pick can't make it, with a fresh link to choose someone else."""
    route = Route.objects.select_related("scout", "quest", "quest__requester").get(pk=route_id)
    _, raw = mint_invite(route, Invite.Role.SCOUT)
    link = invite_url(Invite.Role.SCOUT, raw)
    who = first_name(helper_name)
    requester = route.quest.requester.display_name or "your friend"
    result = send_email(
        route.scout.email,
        f"{who} can't make it. Pick someone else?",
        f"Hi {first_name(route.scout.display_name)}, {who} can't help with {requester}'s quest this time.\n\n"
        f"Pick someone else from your contacts, or tell us no one fits:\n{link}",
    )
    record_event(
        quest=route.quest,
        type=EventType.INVITE_SENT,
        actor="system",
        actor_kind=Event.ActorKind.SYSTEM,
        reference=str(route.pk),
        summary="Asked the Scout to pick another Helper.",
        data={"role": "SCOUT", "channel": "EMAIL" if result.sent else "LINK"},
    )
