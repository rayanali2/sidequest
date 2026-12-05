"""Pitch and pilot numbers computed only from the event log (SID-48). No hard-coded values:
a metric with no data is None, never a made-up number."""

from __future__ import annotations

from datetime import datetime
from statistics import median
from typing import Any

from quests.event_types import EventType
from quests.models import Event, Quest

MILESTONES = {
    "time_to_scout_s": (EventType.SCOUT_PICKED, EventType.QUEST_SCOUTING),
    "time_to_accept_s": (EventType.QUEST_ACCEPTED,),
    "time_to_complete_s": (EventType.QUEST_COMPLETED,),
}
FINISHED = (Quest.Status.COMPLETED, Quest.Status.CANCELLED, Quest.Status.EXPIRED)


def _seconds(start: datetime, end: datetime | None) -> float | None:
    return round((end - start).total_seconds(), 1) if end else None


def _median(values: list[float | None]) -> float | None:
    present = [v for v in values if v is not None]
    return round(median(present), 1) if present else None


def compute_metrics(include_test: bool = False) -> dict[str, Any]:
    quests = Quest.objects.all() if include_test else Quest.objects.filter(is_test=False)
    quests = list(quests.order_by("created_at"))
    by_quest: dict[Any, list[Event]] = {q.pk: [] for q in quests}
    for event in Event.objects.filter(quest_id__in=by_quest.keys()).order_by("id"):
        by_quest[event.quest_id].append(event)

    per_quest = []
    human_steps = stand_in_steps = 0
    for quest in quests:
        events = by_quest[quest.pk]
        row: dict[str, Any] = {"quest_id": str(quest.pk), "status": quest.status}
        for key, types in MILESTONES.items():
            first = next((e.timestamp for e in events if e.type in types), None)
            row[key] = _seconds(quest.created_at, first)
        row["stand_in_steps"] = sum(e.actor_kind == Event.ActorKind.STAND_IN for e in events)
        human_steps += sum(e.actor_kind == Event.ActorKind.HUMAN for e in events)
        stand_in_steps += row["stand_in_steps"]
        per_quest.append(row)

    finished = [q for q in quests if q.status in FINISHED]
    completed = [q for q in finished if q.status == Quest.Status.COMPLETED]
    participant_steps = human_steps + stand_in_steps
    return {
        "quests": len(quests),
        "finished": len(finished),
        "completed": len(completed),
        "completion_rate": round(len(completed) / len(finished), 3) if finished else None,
        "stand_in_rate": round(stand_in_steps / participant_steps, 3) if participant_steps else None,
        "median": {key: _median([row[key] for row in per_quest]) for key in MILESTONES},
        "per_quest": per_quest,
        "includes_test_data": include_test,
    }
