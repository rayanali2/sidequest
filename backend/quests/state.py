"""Deterministic quest and route lifecycles (SID-44, SID-45).

Code, not the model, decides state. Every change goes through `transition` / `transition_route`:
they lock the row, refuse moves that aren't in the table, treat a repeat of the current state as a
harmless no-op (double-taps, retries, a stand-in and a real person acting a second apart), and
write an Event for every real change.

Route state is separate from quest state: a Scout declining changes the route, not the quest.
The ledger keeps its own status too (rewards app).
"""

from __future__ import annotations

from typing import Any

from django.db import transaction
from django.utils import timezone

from core.errors import InvalidTransition
from quests import deadlines
from quests.events import record_event
from quests.models import Invite, Quest, Route

QS = Quest.Status
RS = Route.Status

QUEST_MOVES: dict[str, set[str]] = {
    QS.CREATED: {QS.SCOUTING, QS.CANCELLED, QS.EXPIRED},
    QS.SCOUTING: {QS.VOUCHED, QS.CANCELLED, QS.EXPIRED},
    # VOUCHED -> SCOUTING: the Helper declined or timed out; back to the Scout or on to the next Scout.
    QS.VOUCHED: {QS.ACCEPTED, QS.SCOUTING, QS.CANCELLED, QS.EXPIRED},
    # ACCEPTED -> VOUCHED: a reschedule needs the Helper to re-accept, or a real Helper declined
    # after an AI stand-in accepted for them. CHECKED_IN is IRL-only; REMOTE completes directly.
    QS.ACCEPTED: {QS.CHECKED_IN, QS.COMPLETED, QS.VOUCHED, QS.CANCELLED, QS.EXPIRED},
    QS.CHECKED_IN: {QS.COMPLETED, QS.CANCELLED, QS.EXPIRED},
    QS.COMPLETED: set(),
    QS.CANCELLED: set(),
    QS.EXPIRED: set(),
}

ROUTE_MOVES: dict[str, set[str]] = {
    RS.PENDING: {RS.VOUCHED, RS.DECLINED, RS.ESCALATED, RS.EXPIRED},
    RS.VOUCHED: {RS.FORWARDED, RS.PENDING, RS.DECLINED, RS.ESCALATED, RS.EXPIRED},
    # FORWARDED -> PENDING: the Helper declined or timed out; the Scout picks someone else.
    RS.FORWARDED: {RS.ACCEPTED, RS.PENDING, RS.DECLINED, RS.ESCALATED, RS.EXPIRED},
    # ACCEPTED -> FORWARDED: reschedule (Helper re-accepts). ACCEPTED -> PENDING: real Helper
    # declined after a stand-in accepted. Final routes (DECLINED/ESCALATED/EXPIRED) never move.
    RS.ACCEPTED: {RS.FORWARDED, RS.PENDING, RS.EXPIRED},
    RS.DECLINED: set(),
    RS.ESCALATED: set(),
    RS.EXPIRED: set(),
}


HELPER_LINKS_CLOSED = {RS.PENDING, RS.DECLINED, RS.ESCALATED, RS.EXPIRED}


def can_transition(quest: Quest, to_status: str) -> bool:
    if to_status not in QUEST_MOVES.get(quest.status, set()):
        return False
    if to_status == QS.CHECKED_IN and quest.mode != Quest.Mode.IRL:
        return False
    if quest.status == QS.ACCEPTED and to_status == QS.COMPLETED and quest.mode != Quest.Mode.REMOTE:
        return False  # IRL quests complete only after check-in
    return True


def transition(
    quest_id: Any,
    to_status: str,
    *,
    actor: str,
    actor_kind: str,
    reason: str = "",
    data: dict[str, Any] | None = None,
) -> Quest:
    """Move a quest to `to_status`. Same-state is a no-op (no Event). Raises InvalidTransition."""
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest_id)
        if quest.status == to_status:
            return quest
        if not can_transition(quest, to_status):
            raise InvalidTransition(f"A {quest.get_mode_display()} quest can't go from {quest.status} to {to_status}.")
        from_status = quest.status
        quest.status = to_status
        quest.save(update_fields=["status", "updated_at"])
        record_event(
            quest=quest,
            type=f"quest_{to_status.lower()}",
            actor=actor,
            actor_kind=actor_kind,
            summary=reason or f"Quest moved from {from_status} to {to_status}.",
            data={"from": from_status, "to": to_status} | (data or {}),
        )
        if to_status in (Quest.Status.CANCELLED, Quest.Status.EXPIRED):
            from rewards.ledger import void_rows  # rewards builds on quests, not the other way round

            void_rows(quest)  # same transaction: a cancelled quest never keeps a live reward row
        if quest.is_final:
            from rewards.payments import on_final

            on_final(quest)  # after the commit: charge the held bounty, or release it (Stripe test mode)
        deadlines.on_quest_status(quest, to_status)
        return quest


def transition_route(
    route_id: Any,
    to_status: str,
    *,
    actor: str,
    actor_kind: str,
    reason: str = "",
    data: dict[str, Any] | None = None,
) -> Route:
    """Move a route to `to_status`. Never changes the quest's status. Same-state is a no-op."""
    with transaction.atomic():
        route = Route.objects.select_for_update().get(pk=route_id)
        if route.status == to_status:
            return route
        if to_status not in ROUTE_MOVES.get(route.status, set()):
            raise InvalidTransition(f"This route can't go from {route.status} to {to_status}.")
        from_status = route.status
        route.status = to_status
        route.save(update_fields=["status", "updated_at"])
        deadlines.on_route_status(route, to_status)
        if to_status in HELPER_LINKS_CLOSED:
            # A Helper link only lives while its route is VOUCHED / FORWARDED / ACCEPTED, so a late
            # accept on a declined, replaced or abandoned route sees a closed page (SID-84, SID-85).
            Invite.objects.filter(route=route, role=Invite.Role.HELPER, revoked_at__isnull=True).update(
                revoked_at=timezone.now()
            )
        record_event(
            quest=route.quest,
            type=f"route_{to_status.lower()}",
            actor=actor,
            actor_kind=actor_kind,
            reference=str(route.pk),
            summary=reason or f"Route moved from {from_status} to {to_status}.",
            data={"from": from_status, "to": to_status, "position": route.position} | (data or {}),
        )
        return route
