"""Meet, check in, complete (SID-88..91).

IRL: once a Helper accepts, the Requester shows a short-lived QR code (a deep link) with a 6-digit PIN
under it. The Helper scans the QR, or types the PIN on their own invite page, and the quest moves to
CHECKED_IN. That only shows the two people met, so the copy says "checked in", never "verified", and
completion still needs both people to confirm the favor actually happened. REMOTE quests skip the
code: both confirm after the call.

Only HMACs of the code and PIN are stored. A new code replaces the old one and resets the PIN
attempts. A wrong PIN is counted and committed before the error goes back, so retries can't skip it.
"""

from __future__ import annotations

import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from core.errors import CheckinExpired, CheckinInvalid, InvalidTransition, PinLocked
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.helper import is_winner, refuse
from quests.models import Completion, Event, Invite, Quest, Route
from quests.scout import first_name
from quests.state import transition
from quests.tokens import hash_token, resolve_invite

QS = Quest.Status
CHECKED = (QS.CHECKED_IN, QS.COMPLETED)


def _code_hash(raw: str) -> str:
    return hash_token(f"checkin:{raw}")


def _pin_hash(quest_id, pin: str) -> str:
    return hash_token(f"pin:{quest_id}:{pin}")


def helper_name(quest: Quest) -> str:
    route = quest.routes.filter(status=Route.Status.ACCEPTED).select_related("helper_contact").first()
    return route.helper_contact.display_name if route and route.helper_contact else "The Helper"


def issue_code(quest: Quest) -> dict:
    """The Requester's QR + PIN (SID-88). IRL only, once a Helper has accepted."""
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest.pk)
        if quest.mode != Quest.Mode.IRL:
            raise InvalidTransition("Remote quests don't use a check-in code.")
        if quest.status != QS.ACCEPTED:
            waiting = quest.status in (QS.CREATED, QS.SCOUTING, QS.VOUCHED)
            raise InvalidTransition(
                "Check-in opens once a Helper accepts." if waiting else "This quest is past check-in."
            )
        raw, pin = secrets.token_urlsafe(16), f"{secrets.randbelow(10**6):06d}"
        expires = timezone.now() + timedelta(seconds=settings.CHECKIN_CODE_TTL_SECONDS)
        completion, _ = Completion.objects.select_for_update().get_or_create(quest=quest)
        completion.checkin_token_hash, completion.pin_hash = _code_hash(raw), _pin_hash(quest.pk, pin)
        completion.pin_attempts, completion.code_expires_at = 0, expires
        completion.save(update_fields=["checkin_token_hash", "pin_hash", "pin_attempts", "code_expires_at"])
    return {
        "url": f"{settings.PUBLIC_BASE_URL}/c/{raw}",
        "pin": pin,
        "expires_at": expires,
        "ttl_seconds": settings.CHECKIN_CODE_TTL_SECONDS,
        "message": f"Show this to {first_name(helper_name(quest))} to check in.",
    }


def _helper_showed_up(quest: Quest) -> None:
    """The Helper checked in or confirmed themselves after an AI stand-in said yes for them: the step is
    theirs now (SID-97), which is also what earns the share. The stand-in's event stays in the log."""
    from quests.helper import helper_step_by, take_over

    route = Route.objects.select_for_update().filter(quest=quest, status=Route.Status.ACCEPTED).first()
    if route is None or helper_step_by(route) != "STAND_IN":
        return
    route.helper_confirmation = {**(route.helper_confirmation or {}), "by": "HUMAN"}
    route.save(update_fields=["helper_confirmation", "updated_at"])
    take_over(quest, route, f"{first_name(helper_name(quest))} showed up themselves after the AI stand-in's yes.")


def _check_in(quest: Quest, completion: Completion, method: str) -> None:
    _helper_showed_up(quest)
    name = helper_name(quest)
    transition(
        quest.pk,
        QS.CHECKED_IN,
        actor=name,
        actor_kind=Event.ActorKind.HUMAN,
        reason=f"{first_name(name)} checked in.",
        data={"method": method},
    )
    completion.checked_in_at = timezone.now()
    completion.save(update_fields=["checked_in_at"])


def checkin_with_pin(raw_invite: str, pin: str) -> dict:
    """The Helper types the Requester's PIN on their own invite page (SID-89)."""
    found = resolve_invite(raw_invite, Invite.Role.HELPER, mark_redeemed=False)
    requester = first_name(found.route.quest.requester.display_name or "the Requester")
    wrong = False
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=found.route.quest_id)
        route = Route.objects.select_for_update().get(pk=found.route_id)
        invite = Invite.objects.select_for_update().get(pk=found.pk)
        if not is_winner(invite, route):
            refuse(invite, route, quest)
        if quest.mode != Quest.Mode.IRL:
            raise InvalidTransition("Remote quests don't need a check-in.")
        if quest.status in CHECKED:
            return {"status": QS.CHECKED_IN}
        if quest.status != QS.ACCEPTED:
            raise InvalidTransition("This quest can't check in right now.")
        completion, _ = Completion.objects.select_for_update().get_or_create(quest=quest)
        if not completion.pin_hash:
            raise CheckinInvalid(f"Ask {requester} to open their check-in code first.")
        if completion.pin_attempts >= settings.CHECKIN_PIN_ATTEMPTS:
            raise PinLocked(f"Too many tries. Ask {requester} for a fresh code.")
        if completion.code_expires_at is None or completion.code_expires_at <= timezone.now():
            raise CheckinExpired(f"That code expired. Ask {requester} for a fresh one.")
        if hmac.compare_digest(_pin_hash(quest.pk, pin), completion.pin_hash):
            _check_in(quest, completion, "PIN")
        else:
            completion.pin_attempts += 1
            completion.save(update_fields=["pin_attempts"])
            wrong = True
    if wrong:  # raised after the commit so the attempt counts
        raise CheckinInvalid("That PIN is wrong.")
    return {"status": QS.CHECKED_IN}


def checkin_with_code(raw_code: str) -> dict:
    """The Helper scans the Requester's QR, which opens PUBLIC_BASE_URL/c/<code> (SID-89)."""
    quest_id = (
        Completion.objects.filter(checkin_token_hash=_code_hash(raw_code or ""))
        .values_list("quest_id", flat=True)
        .first()
    )
    if not raw_code or quest_id is None:
        raise CheckinInvalid("This check-in code isn't valid.")
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest_id)
        completion = Completion.objects.select_for_update().get(quest=quest)
        if not hmac.compare_digest(completion.checkin_token_hash, _code_hash(raw_code)):
            raise CheckinInvalid("This code was replaced. Scan the new one.")
        if quest.status in CHECKED:
            return {"status": QS.CHECKED_IN}  # the same code scanned twice
        if quest.status != QS.ACCEPTED or quest.mode != Quest.Mode.IRL:
            raise InvalidTransition("This quest can't check in right now.")
        if completion.code_expires_at is None or completion.code_expires_at <= timezone.now():
            raise CheckinExpired()
        _check_in(quest, completion, "QR")
    return {"status": QS.CHECKED_IN}


def confirm(quest_id, *, role: str, done: bool, note: str = "", actor: str) -> dict:
    """One side confirms the favor happened (SID-90). Both → COMPLETED (IRL from CHECKED_IN, REMOTE
    from ACCEPTED). "Not done" is recorded and leaves the quest open. Confirming twice is a no-op."""
    note = sanitize_text(" ".join((note or "").split()))[:280]
    field = "requester_confirmed_at" if role == "REQUESTER" else "helper_confirmed_at"
    completed_now = False
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest_id)
        completion, _ = Completion.objects.select_for_update().get_or_create(quest=quest)
        said = (completion.evidence or {}).get(role.lower()) or {}
        already = getattr(completion, field) is not None or (not done and said.get("done") is False)
        if quest.status != QS.COMPLETED and not already:
            ready = QS.CHECKED_IN if quest.mode == Quest.Mode.IRL else QS.ACCEPTED
            if quest.status != ready:
                early = quest.mode == Quest.Mode.IRL and quest.status == QS.ACCEPTED
                raise InvalidTransition(
                    "Check in first, then confirm." if early else "This quest can't be confirmed now."
                )
            now = timezone.now()
            completion.evidence = {
                **(completion.evidence or {}),
                role.lower(): {"done": done, "note": note or None, "at": now.isoformat()},
            }
            if done:
                setattr(completion, field, now)
                if role == "HELPER":
                    _helper_showed_up(quest)
            completion.save(update_fields=[field, "evidence"])
            record_event(
                quest=quest,
                type=EventType.CONFIRMED,
                actor=actor,
                actor_kind=Event.ActorKind.HUMAN,
                summary=f"{first_name(actor)} confirmed it happened." if done else f"{first_name(actor)} says not yet.",
                data={"role": role, "done": done},
            )
            if completion.requester_confirmed and completion.helper_confirmed:
                transition(
                    quest.pk, QS.COMPLETED, actor="system", actor_kind=Event.ActorKind.SYSTEM, reason="Both confirmed."
                )
                completed_now = True
        quest.refresh_from_db()
    if completed_now:
        from rewards.ledger import settle

        settle(quest.pk)  # after the commit: the split is written only for a quest that really completed
        from quests.receipt import kick_summary

        kick_summary(quest.pk)  # the receipt's summary (SID-102); never fails the confirm
    return {
        "status": quest.status,
        "requester_confirmed": completion.requester_confirmed,
        "helper_confirmed": completion.helper_confirmed,
    }


def helper_confirm(raw_invite: str, *, done: bool, note: str = "") -> dict:
    found = resolve_invite(raw_invite, Invite.Role.HELPER, mark_redeemed=False)
    route = found.route
    if not is_winner(found, route):
        refuse(found, route, route.quest)
    return confirm(route.quest_id, role="HELPER", done=done, note=note, actor=route.helper_contact.display_name)


def requester_view(quest: Quest) -> dict | None:
    """The meetup as the Requester sees it: the Helper's name (never contact details), the brief, and
    where check-in and confirmation stand. None until a Helper accepts."""
    if quest.status not in (QS.ACCEPTED, QS.CHECKED_IN, QS.COMPLETED):
        return None
    completion = Completion.objects.filter(quest=quest).first()
    return {
        "helper": {"display_name": helper_name(quest)},
        "brief": completion.brief if completion else None,
        "checked_in_at": completion.checked_in_at if completion else None,
        "requester_confirmed": bool(completion and completion.requester_confirmed),
        "helper_confirmed": bool(completion and completion.helper_confirmed),
    }
