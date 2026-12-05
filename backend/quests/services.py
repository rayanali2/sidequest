"""Quest creation with QuestMaster screening (SID-64, SID-66)."""

from __future__ import annotations

import logging

from django.db import IntegrityError, transaction

from accounts.models import User
from core.errors import ScreeningRejected
from questmaster.fallbacks import screen_by_rules, with_fallback
from questmaster.llm import data_block
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Event, Quest

logger = logging.getLogger(__name__)


def screen_ask(fields: dict):
    """Structure and screen the ask with QuestMaster; rules take over if the model is unavailable."""
    payload = {
        key: fields.get(key) for key in ("ask", "criteria", "success_condition", "mode", "location", "duration_minutes")
    }
    prompt = f"Screen and structure this ask:\n{data_block(payload)}"
    return with_fallback("screen", prompt, lambda: screen_by_rules(fields["ask"]))


def create_quest(requester: User, fields: dict) -> tuple[Quest, bool]:
    """Returns (quest, created). Same idempotency key → the existing quest, no second screening."""
    key = fields.pop("idempotency_key", "") or None
    if key and (existing := Quest.objects.filter(requester=requester, idempotency_key=key).first()):
        return existing, False

    result, used_fallback = screen_ask(fields)
    if not result.allowed:
        raise ScreeningRejected(result.explanation or "This ask can't be sent.")

    try:
        with transaction.atomic():
            quest = Quest.objects.create(
                requester=requester,
                idempotency_key=key,
                is_test=requester.is_test,
                structured=result.model_dump(),
                **fields,
            )
            record_event(
                quest=quest,
                type=EventType.QUEST_CREATED,
                actor=requester.display_name or "Requester",
                actor_kind=Event.ActorKind.HUMAN,
                summary="Quest created.",
                data={"mode": quest.mode, "reward_type": quest.reward_type},
            )
            record_event(
                quest=quest,
                type=EventType.SCREENED,
                actor="QuestMaster",
                actor_kind=Event.ActorKind.SYSTEM if used_fallback else Event.ActorKind.AI,
                summary=f"Ask screened{' by rules' if used_fallback else ''}: {result.structured_ask}",
                data={"tags": result.tags, "qualifications": result.qualifications, "off_wedge": result.off_wedge},
            )
    except IntegrityError:  # a double-tap with the same key raced us
        return Quest.objects.get(requester=requester, idempotency_key=key), False
    _hold_bounty(quest)
    return quest, True


def _hold_bounty(quest: Quest) -> None:
    """Put a cash bounty on a Stripe test-mode hold. Never blocks or fails the quest (SID-137)."""
    from rewards import payments

    try:
        payments.authorize(quest)
    except Exception:
        logger.exception("Could not put the bounty on hold for quest %s", quest.pk)
