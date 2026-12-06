import threading
from unittest import skipUnless

from django.db import connection
from django.test import TestCase, TransactionTestCase

from accounts.models import User
from core.errors import InvalidTransition
from quests.models import Event, Quest, Route
from quests.state import QUEST_MOVES, ROUTE_MOVES, can_transition, transition, transition_route

QS, RS = Quest.Status, Route.Status
SYSTEM = {"actor": "system", "actor_kind": Event.ActorKind.SYSTEM}


def make_quest(mode: str = Quest.Mode.IRL, status: str = QS.CREATED) -> Quest:
    requester = User.objects.create(username=f"req-{User.objects.count()}")
    return Quest.objects.create(requester=requester, ask="intro", mode=mode, status=status)


class QuestTransitionTests(TestCase):
    def test_happy_path_irl_writes_one_event_per_move(self) -> None:
        quest = make_quest()
        path = [QS.SCOUTING, QS.VOUCHED, QS.ACCEPTED, QS.CHECKED_IN, QS.COMPLETED]
        for step in path:
            quest = transition(quest.pk, step, **SYSTEM)
        self.assertEqual(quest.status, QS.COMPLETED)
        types = list(Event.objects.filter(quest=quest).values_list("type", flat=True))
        self.assertEqual(types, [f"quest_{s.lower()}" for s in path])

    def test_remote_skips_check_in(self) -> None:
        quest = make_quest(mode=Quest.Mode.REMOTE, status=QS.ACCEPTED)
        with self.assertRaises(InvalidTransition):
            transition(quest.pk, QS.CHECKED_IN, **SYSTEM)
        self.assertEqual(transition(quest.pk, QS.COMPLETED, **SYSTEM).status, QS.COMPLETED)

    def test_irl_cannot_complete_without_check_in(self) -> None:
        quest = make_quest(status=QS.ACCEPTED)
        with self.assertRaises(InvalidTransition):
            transition(quest.pk, QS.COMPLETED, **SYSTEM)

    def test_replay_is_a_no_op_without_new_event(self) -> None:
        quest = make_quest()
        transition(quest.pk, QS.SCOUTING, **SYSTEM)
        transition(quest.pk, QS.SCOUTING, **SYSTEM)
        self.assertEqual(Event.objects.filter(quest=quest).count(), 1)

    def test_backward_moves_allowed(self) -> None:
        quest = make_quest(status=QS.VOUCHED)
        self.assertEqual(transition(quest.pk, QS.SCOUTING, **SYSTEM).status, QS.SCOUTING)
        quest = make_quest(status=QS.ACCEPTED)
        self.assertEqual(transition(quest.pk, QS.VOUCHED, **SYSTEM).status, QS.VOUCHED)

    def test_no_backward_move_after_check_in(self) -> None:
        quest = make_quest(status=QS.CHECKED_IN)
        for target in (QS.ACCEPTED, QS.VOUCHED, QS.SCOUTING):
            with self.assertRaises(InvalidTransition):
                transition(quest.pk, target, **SYSTEM)

    def test_final_states_never_move(self) -> None:
        for final in Quest.FINAL_STATUSES:
            quest = make_quest(status=final)
            for target in QS.values:
                if target != final:
                    with self.assertRaises(InvalidTransition):
                        transition(quest.pk, target, **SYSTEM)

    def test_every_non_final_state_can_cancel_and_expire(self) -> None:
        for status in QS.values:
            if status not in Quest.FINAL_STATUSES:
                self.assertTrue({QS.CANCELLED, QS.EXPIRED} <= QUEST_MOVES[status])

    def test_rejected_move_changes_nothing(self) -> None:
        quest = make_quest()
        with self.assertRaises(InvalidTransition):
            transition(quest.pk, QS.COMPLETED, **SYSTEM)
        quest.refresh_from_db()
        self.assertEqual(quest.status, QS.CREATED)
        self.assertFalse(Event.objects.filter(quest=quest).exists())

    def test_can_transition_table_matches_disallowed(self) -> None:
        quest = make_quest()
        self.assertFalse(can_transition(quest, QS.VOUCHED))
        self.assertTrue(can_transition(quest, QS.SCOUTING))


class RouteTransitionTests(TestCase):
    def setUp(self) -> None:
        self.quest = make_quest(status=QS.SCOUTING)
        self.scout = User.objects.create(username="adarsh")
        self.route = Route.objects.create(quest=self.quest, scout=self.scout)

    def test_happy_path_and_events_reference_route(self) -> None:
        for step in (RS.VOUCHED, RS.FORWARDED, RS.ACCEPTED):
            transition_route(self.route.pk, step, **SYSTEM)
        events = Event.objects.filter(quest=self.quest, type__startswith="route_")
        self.assertEqual(events.count(), 3)
        self.assertTrue(all(e.reference == str(self.route.pk) for e in events))

    def test_route_change_never_changes_quest(self) -> None:
        transition_route(self.route.pk, RS.DECLINED, **SYSTEM)
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, QS.SCOUTING)

    def test_helper_decline_returns_to_scout(self) -> None:
        for step in (RS.VOUCHED, RS.FORWARDED, RS.PENDING):
            transition_route(self.route.pk, step, **SYSTEM)
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, RS.PENDING)

    def test_final_routes_never_move(self) -> None:
        transition_route(self.route.pk, RS.ESCALATED, **SYSTEM)
        with self.assertRaises(InvalidTransition):
            transition_route(self.route.pk, RS.PENDING, **SYSTEM)
        for final in (RS.DECLINED, RS.ESCALATED, RS.EXPIRED):
            self.assertEqual(ROUTE_MOVES[final], set())

    def test_route_replay_is_no_op(self) -> None:
        transition_route(self.route.pk, RS.VOUCHED, **SYSTEM)
        transition_route(self.route.pk, RS.VOUCHED, **SYSTEM)
        self.assertEqual(Event.objects.filter(type="route_vouched").count(), 1)


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
class ConcurrentTransitionTests(TransactionTestCase):
    def test_accept_and_decline_race_has_exactly_one_winner(self) -> None:
        quest = make_quest(status=QS.VOUCHED)
        barrier = threading.Barrier(2)
        outcomes: list[str] = []

        def attempt(target: str) -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                transition(quest.pk, target, **SYSTEM)
                outcomes.append(f"ok:{target}")
            except InvalidTransition:
                outcomes.append(f"rejected:{target}")
            finally:
                thread_connection.close()

        threads = [threading.Thread(target=attempt, args=(t,)) for t in (QS.ACCEPTED, QS.SCOUTING)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        self.assertEqual(sum(o.startswith("ok:") for o in outcomes), 1, outcomes)
        self.assertEqual(Event.objects.filter(quest=quest).count(), 1)
