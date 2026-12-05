"""The reward ledger (SID-93): who gets what, in integer cents. The source of truth for the split.

Rows are written only once a quest is COMPLETED: one per role (HELPER, SCOUT), both in one
transaction, keyed `{quest_id}:{role}` so a retry or a concurrent second call never adds a row.
Cancel or expire marks rows VOID; rows are never deleted. `simulated=True` means Stripe test mode at
most: never real money, never described as held in trust. Free and perk quests get no rows, only an event.

Open decision (flagged, not settled here): when an AI stand-in handled the Scout's or Helper's step,
the share still goes to that person and the event says a stand-in acted.
"""

from __future__ import annotations

import logging

from django.db import transaction

from contacts import identity
from core.errors import InvalidTransition
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Event, Quest, Route
from rewards.models import LedgerEntry
from rewards.split import SplitError, check_allocation, money_text, split_reward

logger = logging.getLogger(__name__)

QS = Quest.Status


def _assert_distinct(quest: Quest, route: Route) -> None:
    """No one is rewarded on their own quest; Scout and Helper are different people (SID-81)."""
    requester = set(identity.identifier_hashes(quest.requester.email, None))
    scout = set(identity.identifier_hashes(route.scout.email, None))
    helper = set(route.helper_contact.identifier_hashes())
    if route.scout_id == quest.requester_id or requester & scout or helper & (requester | scout):
        raise InvalidTransition("No one can be rewarded on their own quest.")


def rail() -> str:
    """How the money moves, for every line that shows an amount (SID-94)."""
    from rewards.stripe_gateway import enabled

    return "Stripe test mode" if enabled() else "simulated"


def allocate(quest_id) -> list[LedgerEntry]:
    """Write the split for a COMPLETED quest. Safe to call any number of times."""
    with transaction.atomic():
        quest = Quest.objects.select_for_update().select_related("requester").get(pk=quest_id)
        if quest.status != QS.COMPLETED:
            raise InvalidTransition("Rewards are allocated only once a quest is completed.")
        existing = list(LedgerEntry.objects.filter(quest=quest).order_by("recipient_role"))
        if existing:
            return existing
        if quest.reward_type != Quest.RewardType.CASH or not quest.reward_cents:
            if not Event.objects.filter(quest=quest, type=EventType.REWARD_ALLOCATED).exists():
                label = f"Perk: {quest.perk}." if quest.reward_type == Quest.RewardType.PERK else "Free quest."
                record_event(
                    quest=quest,
                    type=EventType.REWARD_ALLOCATED,
                    actor="system",
                    actor_kind=Event.ActorKind.SYSTEM,
                    summary=f"{label} No cash to split.",
                    data={"reward_type": quest.reward_type, "cash": False},
                )
            return []
        route = quest.routes.filter(status=Route.Status.ACCEPTED).select_related("scout", "helper_contact").first()
        if route is None or route.helper_contact is None:
            raise InvalidTransition("There's no Helper on record for this quest.")
        _assert_distinct(quest, route)
        split = split_reward(quest.reward_cents, quest.currency, quest.helper_share_pct)
        try:
            check_allocation(quest.reward_cents, [split.helper_cents, split.scout_cents])
        except SplitError as exc:
            raise InvalidTransition(str(exc)) from exc
        common = {"quest": quest, "currency": split.currency, "status": LedgerEntry.Status.ALLOCATED, "simulated": True}
        LedgerEntry.objects.bulk_create(
            [
                LedgerEntry(
                    recipient_role=LedgerEntry.Role.HELPER,
                    recipient_contact=route.helper_contact,
                    amount_cents=split.helper_cents,
                    idempotency_key=f"{quest.pk}:HELPER",
                    **common,
                ),
                LedgerEntry(
                    recipient_role=LedgerEntry.Role.SCOUT,
                    recipient_user=route.scout,
                    amount_cents=split.scout_cents,
                    idempotency_key=f"{quest.pk}:SCOUT",
                    **common,
                ),
            ],
            ignore_conflicts=True,  # the unique idempotency_key is the last line of defence
        )
        helper_name = (route.helper_contact.display_name or "the Helper").split()[0]
        scout_name = (route.scout.display_name or "the Scout").split()[0]
        record_event(
            quest=quest,
            type=EventType.REWARD_ALLOCATED,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            summary=(
                f"Reward split ({rail()}): {money_text(split.helper_cents, split.currency)} to {helper_name}, "
                f"{money_text(split.scout_cents, split.currency)} to {scout_name}."
            ),
            data={
                "cash": True,
                "simulated": True,
                "currency": split.currency,
                "total_cents": split.total_cents,
                "helper_cents": split.helper_cents,
                "scout_cents": split.scout_cents,
                "stand_in": route.actor == Route.Actor.STAND_IN,
            },
        )
        return list(LedgerEntry.objects.filter(quest=quest).order_by("recipient_role"))


def settle(quest_id) -> None:
    """Called right after a quest completes. A refusal is recorded, never raised at the confirmer.
    With Stripe on, the shares then go out as Transfers once the hold is captured (payouts.py)."""
    try:
        rows = allocate(quest_id)
        if rows:
            from rewards.payments import kick

            kick(quest_id)
    except InvalidTransition as exc:
        logger.warning("Reward not allocated for quest %s: %s", quest_id, exc.detail)
        record_event(
            quest=Quest.objects.get(pk=quest_id),
            type=EventType.REWARD_VOIDED,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            summary=f"No reward allocated: {exc.detail}",
            data={"reason": "refused"},
        )


def void_rows(quest: Quest) -> int:
    """Inside the CANCELLED/EXPIRED transition (quest row already locked): VOID any rows and say where
    the bounty went. Free quests have nothing to say."""
    if quest.status == QS.COMPLETED:
        raise InvalidTransition("A completed quest's reward can't be voided.")
    voided = (
        LedgerEntry.objects.filter(quest=quest)
        .exclude(status=LedgerEntry.Status.VOID)
        .update(status=LedgerEntry.Status.VOID)
    )
    if quest.reward_type == Quest.RewardType.CASH and quest.reward_cents:
        ending = "was cancelled" if quest.status == QS.CANCELLED else "expired"
        record_event(
            quest=quest,
            type=EventType.REWARD_VOIDED,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            summary=f"No reward paid: the quest {ending}.",
            data={"voided_rows": voided, "simulated": True},
        )
    return voided
