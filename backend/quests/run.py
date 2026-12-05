"""The one-button run (SID-67): rank, then dispatch to the top Scout. No per-step Requester approval.

POST /api/quests/{id}/run returns at once; ranking (up to ~45 s for the agent) happens in the
background and the Requester watches the live timeline. A database guard means a double-tap can
never start two runs. Later steps are driven by Scout/Helper actions and timeouts.
"""

from __future__ import annotations

import logging
import threading

from django.conf import settings
from django.db import close_old_connections
from django.utils import timezone

from quests.event_types import EventType
from quests.events import record_event
from quests.models import Quest

logger = logging.getLogger(__name__)


def claim_run(quest: Quest) -> bool:
    """Atomically mark the quest as running. False if a run already started (or it isn't CREATED)."""
    return bool(
        Quest.objects.filter(pk=quest.pk, status=Quest.Status.CREATED, run_started_at__isnull=True).update(
            run_started_at=timezone.now()
        )
    )


def execute_run(quest_id) -> None:
    from questmaster.ranking import rank_quest
    from quests.dispatch import start_scouting

    quest = Quest.objects.get(pk=quest_id)
    try:
        ranking, used_fallback = rank_quest(quest)
        start_scouting(quest, ranking, actor="QuestMaster", actor_kind="SYSTEM" if used_fallback else "AI")
    except Exception:
        logger.exception("One-button run failed for quest %s", quest_id)
        record_event(
            quest=quest,
            type=EventType.AI_FALLBACK_USED,
            actor="QuestMaster",
            actor_kind="SYSTEM",
            summary="The run hit an error; the Requester can pick a Scout by hand.",
            data={"call": "run", "reason": "error"},
        )


def _background(quest_id) -> None:
    try:
        execute_run(quest_id)
    finally:
        close_old_connections()


def start_run(quest: Quest) -> bool:
    """Start the loop if it hasn't started. Returns True if this call started it. A cash quest's bounty
    must be held on a card first (Stripe test mode): PaymentRequired / PaymentDeclined otherwise."""
    from rewards.payments import require_authorized

    if quest.status == Quest.Status.CREATED and quest.run_started_at is None:
        require_authorized(quest)
    if not claim_run(quest):
        return False
    if settings.QUEST_RUN_INLINE:
        execute_run(quest.pk)
    else:
        threading.Thread(target=_background, args=(quest.pk,), daemon=True, name=f"quest-run-{quest.pk}").start()
    return True
