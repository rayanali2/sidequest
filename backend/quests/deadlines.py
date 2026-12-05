"""Step deadlines (SID-95): opened and closed by the state moves themselves, so they can't drift.

- A route waiting on its Scout (PENDING) has a SCOUT deadline.
- A route waiting on its Helper (VOUCHED / FORWARDED) has a HELPER deadline.
- An accepted IRL route has a CHECKIN deadline; when it passes with no check-in, a NO_SHOW deadline
  follows (30 minutes after the meetup time), after which the quest expires.
- Anything else (declined, escalated, expired; quest checked in or final) has none.
"""

from __future__ import annotations

from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from quests.models import Quest, Route, StepDeadline

Step = StepDeadline.Step
RS = Route.Status


def _seconds(step: str) -> int:
    return {
        Step.SCOUT: settings.TIMEOUT_SCOUT_S,
        Step.HELPER: settings.TIMEOUT_HELPER_S,
        Step.CHECKIN: settings.TIMEOUT_CHECKIN_S,
    }[step]


def _open(quest_id, route_id):
    return StepDeadline.objects.filter(quest_id=quest_id, route_id=route_id, fired_at=None, cancelled_at=None)


def close(*, quest_id=None, route_id=None) -> int:
    rows = StepDeadline.objects.filter(fired_at=None, cancelled_at=None)
    rows = rows.filter(route_id=route_id) if route_id is not None else rows.filter(quest_id=quest_id)
    return rows.update(cancelled_at=timezone.now())


def start(route: Route, step: str, *, keep_running: bool = False, due_at=None) -> None:
    """Start `step`'s countdown for this route, replacing any other open one. With `keep_running`, an
    already-open deadline for the same step keeps its due time (e.g. VOUCHED → FORWARDED). `due_at`
    sets the moment directly instead of the step's usual length."""
    current = _open(route.quest_id, route.pk)
    if keep_running and current.filter(step=step).exists():
        current.exclude(step=step).update(cancelled_at=timezone.now())
        return
    current.update(cancelled_at=timezone.now())
    due_at = due_at or timezone.now() + timedelta(seconds=_seconds(step))
    StepDeadline.objects.create(quest_id=route.quest_id, route=route, step=step, due_at=due_at)


def no_show_due(quest: Quest):
    """When an accepted quest with no check-in expires: CHECKIN_EXPIRE_AFTER_S after the meetup time
    (the end of the time window, else its start plus the duration, else now)."""
    now = timezone.now()
    meetup_ends = quest.window_end
    if meetup_ends is None and quest.window_start is not None:
        meetup_ends = quest.window_start + timedelta(minutes=quest.duration_minutes)
    return max(meetup_ends or now, now) + timedelta(seconds=settings.CHECKIN_EXPIRE_AFTER_S)


def on_route_status(route: Route, to_status: str) -> None:
    if to_status == RS.PENDING:
        start(route, Step.SCOUT)
    elif to_status in (RS.VOUCHED, RS.FORWARDED):
        start(route, Step.HELPER, keep_running=True)
    elif to_status == RS.ACCEPTED:
        close(route_id=route.pk)
        if Quest.objects.filter(pk=route.quest_id, mode=Quest.Mode.IRL).exists():
            start(route, Step.CHECKIN)
    else:
        close(route_id=route.pk)


def on_quest_status(quest: Quest, to_status: str) -> None:
    if to_status in (Quest.Status.CHECKED_IN, *Quest.FINAL_STATUSES):
        close(quest_id=quest.pk)


def current(quest: Quest) -> dict | None:
    """The countdown the UI shows: the open deadline due soonest."""
    row = StepDeadline.objects.filter(quest=quest, fired_at=None, cancelled_at=None).order_by("due_at").first()
    return {"step": row.step, "due_at": row.due_at} if row else None
