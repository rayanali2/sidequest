"""Step timeouts (SID-95): a plain, deterministic timer. No model calls unless a handler asks a stand-in.

`run_due()` claims due deadlines with FOR UPDATE SKIP LOCKED and marks them fired before handling,
so each fires at most once even with two runners. Every handler re-checks the step under the quest
lock: if the person already answered, it does nothing. `manage.py run_timeouts` calls it every second.

| Step    | Stand-ins on (demo)            | Stand-ins off                              |
| SCOUT   | The Scout stand-in vouches     | Route escalates; the next Scout is asked   |
| HELPER  | The Helper stand-in answers    | Back to the Scout for another Helper       |
| CHECKIN | Logged only                    | Both people nudged; NO_SHOW is scheduled   |
| NO_SHOW | (never scheduled)              | Quest expires: no charge, no reward        |
"""

from __future__ import annotations

import logging

from django.db import transaction
from django.db.models.functions import Now

from quests import helper, standin
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Event, Invite, Quest, Route, StepDeadline
from quests.scout import first_name

logger = logging.getLogger(__name__)
QS, RS, Step = Quest.Status, Route.Status, StepDeadline.Step


def run_due(limit: int = 20) -> int:
    with transaction.atomic():
        due = list(
            StepDeadline.objects.select_for_update(skip_locked=True)
            .filter(fired_at=None, cancelled_at=None, due_at__lte=Now())
            .order_by("due_at")[:limit]
        )
        StepDeadline.objects.filter(pk__in=[d.pk for d in due]).update(fired_at=Now())
    for deadline in due:
        try:
            HANDLERS[deadline.step](deadline)
        except Exception:  # one bad step must not stop the clock for every other quest
            logger.exception("Timeout handler failed for %s", deadline)
    return len(due)


def _timed_out(quest: Quest, route: Route | None, step: str, summary: str) -> None:
    record_event(
        quest=quest,
        type=EventType.STEP_TIMED_OUT,
        actor="system",
        actor_kind=Event.ActorKind.SYSTEM,
        reference=str(route.pk) if route else "",
        summary=summary,
        data={"step": step, "stand_in": quest.stand_in_enabled},
    )


def scout_timed_out(deadline: StepDeadline) -> None:
    from quests.dispatch import move_to_next_scout

    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=deadline.quest_id)
        route = Route.objects.select_for_update().get(pk=deadline.route_id)
        if quest.is_final or route.status != RS.PENDING:
            return  # the Scout already answered
        _timed_out(quest, route, Step.SCOUT, f"{first_name(route.scout.display_name)} didn't answer in time.")
        if not quest.stand_in_enabled:
            move_to_next_scout(quest, reason="Trying someone else.")
            return
    standin.act_for_scout(route.pk)  # outside the lock: the model call can take seconds


def helper_timed_out(deadline: StepDeadline) -> None:
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=deadline.quest_id)
        route = Route.objects.select_for_update().get(pk=deadline.route_id)
        if quest.status != QS.VOUCHED or route.status not in (RS.VOUCHED, RS.FORWARDED):
            return  # the Helper already answered, or the quest moved on
        _timed_out(quest, route, Step.HELPER, "The Helper didn't answer in time.")
        stand_in = quest.stand_in_enabled
    if stand_in:
        standin.act_for_helper(route.pk)
        return
    invite = (
        Invite.objects.filter(
            route_id=route.pk, role=Invite.Role.HELPER, contact_id=route.helper_contact_id, revoked_at__isnull=True
        )
        .order_by("-created_at")
        .first()
    )
    if invite is not None:
        helper.decline_invite(
            invite.pk, actor_kind=Event.ActorKind.SYSTEM, reason="The Helper didn't answer in time; back to the Scout."
        )


def checkin_timed_out(deadline: StepDeadline) -> None:
    """A stand-in can't meet anyone, so this never answers for a person. Demo quests (stand-ins on) are
    only logged: a stage timer mustn't disturb a meetup that's about to happen. Otherwise both people
    get one nudge, and the quest expires if there's still no check-in well after the meetup time."""
    from quests import deadlines, lifecycle

    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=deadline.quest_id)
        if quest.status != QS.ACCEPTED:
            return
        _timed_out(
            quest,
            None,
            Step.CHECKIN,
            "Check-in hasn't happened yet. Show a fresh code, reschedule or cancel.",
        )
        if quest.stand_in_enabled or deadline.route_id is None:
            return
        route = Route.objects.select_for_update().get(pk=deadline.route_id)
        deadlines.start(route, Step.NO_SHOW, due_at=deadlines.no_show_due(quest))
    lifecycle.nudge_checkin(quest.pk)


def no_show_timed_out(deadline: StepDeadline) -> None:
    from quests import lifecycle

    lifecycle.expire_no_show(deadline.quest_id)


HANDLERS = {
    Step.SCOUT: scout_timed_out,
    Step.HELPER: helper_timed_out,
    Step.CHECKIN: checkin_timed_out,
    Step.NO_SHOW: no_show_timed_out,
}
