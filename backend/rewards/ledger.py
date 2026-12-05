"""The reward ledger (SID-93): who gets what, in integer cents. The source of truth for the split.

Rows are written only once a quest is COMPLETED: one per role (HELPER, SCOUT), both in one
transaction, keyed `{quest_id}:{role}` so a retry or a concurrent second call never adds a row.
Cancel or expire marks rows VOID; rows are never deleted. `simulated=True` means Stripe test mode at
most: never real money, never described as held in trust. Free and perk quests get no rows, only an event.

A step an AI stand-in handled earns no share (Jimmy, Dec 5): the reward is for answering, and a stand-in
answered instead. That row is written as WITHHELD, is never sent, and the Requester isn't charged for it.
A person who answers after a stand-in (their own vouch, or showing up to check in and confirm) has taken
the step over and earns the share.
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


TEST_LABEL = "Stripe test mode, not real money"


def labels_on() -> bool:
    """Whether people are told the money is test money (TEST_MODE_LABELS, on unless the stage turns it off)."""
    from django.conf import settings

    return settings.TEST_MODE_LABELS


def paren(tag: str) -> str:
    """ " (Stripe test mode)" after an amount, or nothing with the labels off."""
    return f" ({tag})" if labels_on() else ""


def dot(tag: str) -> str:
    """ " · Stripe test mode" at the end of a label, or nothing with the labels off."""
    return f" · {tag}" if labels_on() else ""


def test_label() -> str:
    """The standalone money label: "Stripe test mode, not real money", or "" with the labels off."""
    return TEST_LABEL if labels_on() else ""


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
        route, split, withheld = _plan(quest)
        owed = {LedgerEntry.Role.HELPER: split.helper_cents, LedgerEntry.Role.SCOUT: split.scout_cents}
        people = {
            LedgerEntry.Role.HELPER: route.helper_contact.display_name,
            LedgerEntry.Role.SCOUT: route.scout.display_name,
        }
        LedgerEntry.objects.bulk_create(
            [
                LedgerEntry(
                    quest=quest,
                    currency=split.currency,
                    simulated=True,
                    recipient_role=role,
                    recipient_contact=route.helper_contact if role == LedgerEntry.Role.HELPER else None,
                    recipient_user=route.scout if role == LedgerEntry.Role.SCOUT else None,
                    amount_cents=owed[role],
                    status=LedgerEntry.Status.WITHHELD if role in withheld else LedgerEntry.Status.ALLOCATED,
                    idempotency_key=f"{quest.pk}:{role}",
                )
                for role in (LedgerEntry.Role.HELPER, LedgerEntry.Role.SCOUT)
            ],
            ignore_conflicts=True,  # the unique idempotency_key is the last line of defence
        )

        def line(role) -> str:
            return f"{money_text(owed[role], split.currency)} to {(people[role] or 'them').split()[0]}"

        given = [role for role in owed if role not in withheld]
        summary = (
            f"Reward split{paren(rail())}: {', '.join(line(role) for role in given)}." if given else "No reward given."
        )
        for role in (role for role in owed if role in withheld):
            name = (people[role] or "them").split()[0]
            summary += (
                f" {name}'s {money_text(owed[role], split.currency)} isn't given or charged: "
                "an AI stand-in answered for them."
            )
        record_event(
            quest=quest,
            type=EventType.REWARD_ALLOCATED,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            summary=summary,
            data={
                "cash": True,
                "simulated": True,
                "currency": split.currency,
                "total_cents": split.total_cents,
                "helper_cents": split.helper_cents,
                "scout_cents": split.scout_cents,
                "withheld": sorted(withheld),
                "charged_cents": sum(owed[role] for role in given),
                "stand_in": bool(withheld),
            },
        )
        return list(LedgerEntry.objects.filter(quest=quest).order_by("recipient_role"))


def _plan(quest: Quest):
    """Who is owed what on this completed cash quest: (route, split, roles whose share is withheld).
    Raises InvalidTransition when nothing can be allocated (no Helper on record, self-reward, bad sum)."""
    route = quest.routes.filter(status=Route.Status.ACCEPTED).select_related("scout", "helper_contact").first()
    if route is None or route.helper_contact is None:
        raise InvalidTransition("There's no Helper on record for this quest.")
    _assert_distinct(quest, route)
    split = split_reward(quest.reward_cents, quest.currency, quest.helper_share_pct)
    try:
        check_allocation(quest.reward_cents, [split.helper_cents, split.scout_cents])
    except SplitError as exc:
        raise InvalidTransition(str(exc)) from exc
    withheld = set()
    if route.actor == Route.Actor.STAND_IN:  # the vouch was a stand-in's and the Scout never replaced it
        withheld.add(LedgerEntry.Role.SCOUT)
    if (route.helper_confirmation or {}).get("by") == Route.Actor.STAND_IN:  # nor did the Helper step in
        withheld.add(LedgerEntry.Role.HELPER)
    return route, split, withheld


def payable_cents(quest_id) -> int:
    """What the Requester owes for a completed cash quest: the shares that were earned. 0 when nothing
    can be allocated, so a hold is released rather than charged for a reward nobody receives."""
    quest = Quest.objects.select_related("requester").get(pk=quest_id)
    if quest.status != QS.COMPLETED or quest.reward_type != Quest.RewardType.CASH or not quest.reward_cents:
        return 0
    try:
        _, split, withheld = _plan(quest)
    except InvalidTransition:
        return 0
    owed = {LedgerEntry.Role.HELPER: split.helper_cents, LedgerEntry.Role.SCOUT: split.scout_cents}
    return sum(cents for role, cents in owed.items() if role not in withheld)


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
