"""The Requester's cancel and reschedule (SID-86), and re-sharing the Scout's link.

Rules (also in the README under "Cancel and reschedule"):
- Cancel: any time before COMPLETED. The quest becomes CANCELLED, every open Scout/Helper link stops
  working, outstanding check-in codes die, any reward rows are voided, and the Scout and Helper are
  told. Cancelling twice is a no-op.
- Reschedule: before CHECKED_IN. A new time window, place or call link. If a Helper already
  accepted, they must accept the new time: the quest goes back to VOUCHED, their existing link asks
  again (with the new details) and the meetup brief is rewritten when they accept. Only the latest
  time counts. The Scout and Helper are told.
"""

from __future__ import annotations

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from contacts.models import Suppression
from core.errors import InvalidTransition
from core.messaging import send_email
from quests.event_types import EventType
from quests.events import record_event
from quests.helper import time_text
from quests.models import Completion, Event, Invite, Quest, Route
from quests.scout import first_name
from quests.state import transition, transition_route
from quests.tokens import invite_url, mint_invite

QS, RS = Quest.Status, Route.Status
HELPER_INVOLVED = (RS.FORWARDED, RS.ACCEPTED)
_CLEAR_CODE = {"checkin_token_hash": "", "pin_hash": "", "code_expires_at": None}


def _active_route(quest: Quest) -> Route | None:
    return (
        Route.objects.filter(quest=quest, status__in=Route.ACTIVE_STATUSES)
        .select_related("scout", "helper_contact")
        .first()
    )


def _tell(quest: Quest, route: Route | None, *, scout_text: str, helper_text: str | None, subject: str) -> None:
    """Email the Scout and (if they already got the link) the Helper, then log who was told."""
    if route is None:
        return
    told = []
    if send_email(route.scout.email, subject, f"Hi {first_name(route.scout.display_name)}, {scout_text}").sent:
        told.append("SCOUT")
    opted_out = route.helper_contact is not None and Suppression.is_suppressed(route.helper_contact.identifier_hashes())
    if helper_text and route.helper_contact is not None and not opted_out:
        hello = f"Hi {first_name(route.helper_contact.display_name)}, {helper_text}"
        if send_email(route.helper_contact.email, subject, hello).sent:
            told.append("HELPER")
    record_event(
        quest=quest,
        type=EventType.NOTIFIED,
        actor="system",
        actor_kind=Event.ActorKind.SYSTEM,
        reference=str(route.pk),
        summary="Told the Scout and the Helper." if helper_text else "Told the Scout.",
        data={"told": told, "helper_included": bool(helper_text)},
    )


def cancel(quest: Quest, *, actor: str) -> Quest:
    requester = quest.requester.display_name or "The Requester"
    with transaction.atomic():
        locked = Quest.objects.select_for_update().get(pk=quest.pk)
        if locked.status == QS.CANCELLED:
            return locked
        if locked.status == QS.COMPLETED:
            raise InvalidTransition("A completed quest can't be cancelled.")
        if locked.is_final:
            raise InvalidTransition("This quest has already ended.")
        route = _active_route(locked)
        helper_knows = route is not None and route.status in HELPER_INVOLVED
        transition(
            locked.pk,
            QS.CANCELLED,
            actor=actor,
            actor_kind=Event.ActorKind.HUMAN,
            reason=f"{first_name(actor)} cancelled the quest.",
        )
        for open_route in Route.objects.filter(quest=locked, status__in=Route.ACTIVE_STATUSES):
            transition_route(
                open_route.pk, RS.EXPIRED, actor="system", actor_kind=Event.ActorKind.SYSTEM, reason="Quest cancelled."
            )
        Invite.objects.filter(route__quest=locked, revoked_at__isnull=True).update(revoked_at=timezone.now())
        Completion.objects.filter(quest=locked).update(**_CLEAR_CODE)
    _tell(
        locked,
        route,
        subject=f"{first_name(requester)} cancelled their quest",
        scout_text=f"{requester} cancelled the quest you were helping with: {quest.ask}\nThanks for being willing!",
        helper_text=f"{requester} cancelled the quest: {quest.ask}\nNo need to do anything. Thanks!"
        if helper_knows
        else None,
    )
    return Quest.objects.get(pk=quest.pk)


def reschedule(quest: Quest, *, actor: str, changes: dict) -> Quest:
    """`changes` may hold window_start, window_end, location, call_link (already type-validated)."""
    if not changes:
        raise ValidationError({"non_field_errors": ["Send a new time window, place or call link."]})
    with transaction.atomic():
        locked = Quest.objects.select_for_update().get(pk=quest.pk)
        if locked.is_final:
            raise InvalidTransition("This quest has already ended.")
        if locked.status == QS.CHECKED_IN:
            raise InvalidTransition("You've already checked in; reschedule isn't possible now.")
        for name, value in changes.items():
            setattr(locked, name, value)
        _validate(locked, changes)
        locked.save(update_fields=[*changes, "updated_at"])
        when = time_text(locked) or "a new time"
        where = locked.location if locked.mode == Quest.Mode.IRL and locked.location else ""
        record_event(
            quest=locked,
            type=EventType.RESCHEDULED,
            actor=actor,
            actor_kind=Event.ActorKind.HUMAN,
            summary=f"{first_name(actor)} moved the quest to {when}" + (f" at {where}." if where else "."),
            data={"changed": sorted(changes), "time": time_text(locked) or None, "location": where or None},
        )
        route = _active_route(locked)
        helper_knows = route is not None and route.status in HELPER_INVOLVED
        if locked.status == QS.ACCEPTED and route is not None:
            # The Helper agreed to the old time; ask again on the same link. Old codes, brief and
            # confirmations belonged to the old time.
            transition_route(
                route.pk,
                RS.FORWARDED,
                actor="system",
                actor_kind=Event.ActorKind.SYSTEM,
                reason="New time: the Helper needs to accept again.",
            )
            transition(
                locked.pk,
                QS.VOUCHED,
                actor="system",
                actor_kind=Event.ActorKind.SYSTEM,
                reason="Waiting for the Helper to accept the new time.",
            )
            Route.objects.filter(pk=route.pk).update(helper_confirmation=None, updated_at=timezone.now())
            Completion.objects.filter(quest=locked).update(
                brief=None, requester_confirmed_at=None, helper_confirmed_at=None, **_CLEAR_CODE
            )
        link = ""
        if helper_knows:
            _, raw = mint_invite(Route.objects.select_related("helper_contact").get(pk=route.pk), Invite.Role.HELPER)
            link = invite_url(Invite.Role.HELPER, raw)
    requester = quest.requester.display_name or "The Requester"
    details = f"{when}" + (f" at {where}" if where else "")
    _tell(
        locked,
        route,
        subject=f"{first_name(requester)} moved their quest",
        scout_text=f"{requester} moved the quest to {details}: {quest.ask}",
        helper_text=f"{requester} moved the quest to {details}. Still good? Accept the new time here:\n{link}"
        if helper_knows
        else None,
    )
    return Quest.objects.get(pk=quest.pk)


def _validate(quest: Quest, changes: dict) -> None:
    errors: dict[str, list[str]] = {}
    if quest.window_start and quest.window_end and quest.window_end <= quest.window_start:
        errors["window_end"] = ["The time window must end after it starts."]
    if "window_end" in changes and quest.window_end and quest.window_end <= timezone.now():
        errors["window_end"] = ["The time window has already passed."]
    if (
        quest.mode == Quest.Mode.REMOTE
        and "call_link" in changes
        and not (quest.call_link or "").startswith("https://")
    ):
        errors["call_link"] = ["Add the call link (an https Meet, Zoom or similar link)."]
    if errors:
        raise ValidationError(errors)


def scout_link(quest: Quest) -> dict:
    """A fresh link for the Scout working on the quest right now, for the Requester to send them.
    Needed when email isn't configured: the one-button run emails the link and keeps only its hash."""
    route = Route.objects.filter(quest=quest, status__in=(RS.PENDING, RS.VOUCHED)).select_related("scout").first()
    if route is None:
        raise InvalidTransition("No Scout is working on this quest right now.")
    _, raw = mint_invite(route, Invite.Role.SCOUT)
    return {
        "route_id": route.pk,
        "scout": {"id": route.scout_id, "display_name": route.scout.display_name},
        "scout_link": invite_url(Invite.Role.SCOUT, raw),
    }
