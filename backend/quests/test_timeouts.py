import threading
from datetime import timedelta
from unittest import mock, skipUnless

from django.core.management import call_command
from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from pydantic_ai.models.test import TestModel

from contacts.models import Suppression
from core.messaging import SendResult
from questmaster.llm import use_model
from quests import checkin, helper, lifecycle, scout, standin
from quests.models import Event, Invite, Quest, Route, StepDeadline
from quests.test_helper import QUIET, accept, build_world, pick
from quests.timeouts import run_due

TIMERS = {"TIMEOUT_SCOUT_S": 30, "TIMEOUT_HELPER_S": 30, "TIMEOUT_CHECKIN_S": 60}


def open_steps(quest) -> list[str]:
    return list(
        StepDeadline.objects.filter(quest=quest, fired_at=None, cancelled_at=None).values_list("step", flat=True)
    )


def expire(step: str) -> None:
    StepDeadline.objects.filter(step=step, fired_at=None, cancelled_at=None).update(
        due_at=timezone.now() - timedelta(seconds=1)
    )


def stand_ins_on(t) -> None:
    Quest.objects.filter(pk=t.quest.pk).update(stand_in_enabled=True)


@override_settings(**QUIET, **TIMERS, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class DeadlineTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def test_deadlines_follow_the_steps(self) -> None:
        self.assertEqual(open_steps(self.quest), ["SCOUT"])
        self.client.force_login(self.emma)
        countdown = self.client.get(f"/api/quests/{self.quest.pk}").json()["deadline"]
        self.assertEqual(countdown["step"], "SCOUT")
        token = pick(self, self.sofia)
        self.assertEqual(open_steps(self.quest), ["HELPER"])
        accept(token)
        self.assertEqual(open_steps(self.quest), ["CHECKIN"])
        checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
        self.assertEqual(open_steps(self.quest), [])

    def test_helper_decline_restarts_the_scout_clock_and_cancel_stops_everything(self) -> None:
        helper.decline_helper(pick(self, self.sofia))
        self.assertEqual(open_steps(self.quest), ["SCOUT"])
        self.client.force_login(self.emma)
        self.client.post(f"/api/quests/{self.quest.pk}/cancel")
        self.assertEqual(open_steps(self.quest), [])

    def test_fires_once_and_does_nothing_if_the_step_already_finished(self) -> None:
        expire("SCOUT")
        pick(self, self.sofia)  # the Scout answered just in time: the deadline was cancelled
        self.assertEqual(run_due(), 0)
        StepDeadline.objects.create(
            quest=self.quest, route=self.route, step="SCOUT", due_at=timezone.now() - timedelta(seconds=1)
        )  # a stale timer
        self.assertEqual(run_due(), 1)
        self.assertEqual(run_due(), 0)
        self.assertFalse(Event.objects.filter(type="step_timed_out").exists())
        self.assertEqual(Route.objects.get(pk=self.route.pk).status, "FORWARDED")  # unchanged by the stale timer

    def test_overdue_deadline_fires_on_the_next_tick_after_a_restart(self) -> None:
        expire("SCOUT")
        call_command("run_timeouts", "--once", stdout=open("/dev/null", "w"))
        self.assertTrue(Event.objects.filter(type="step_timed_out", data__step="SCOUT").exists())


@override_settings(**QUIET, **TIMERS, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class StandInsOffTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def test_scout_timeout_moves_to_the_next_scout(self) -> None:
        expire("SCOUT")
        run_due()
        self.assertEqual(Route.objects.get(pk=self.route.pk).status, "ESCALATED")
        self.assertEqual(Route.objects.get(quest=self.quest, status="PENDING").scout, self.jimmy)
        self.assertEqual(Event.objects.get(type="step_timed_out").summary, "Liam didn't answer in time.")
        self.assertFalse(Event.objects.filter(actor_kind="STAND_IN").exists())

    def test_helper_timeout_goes_back_to_the_scout(self) -> None:
        pick(self, self.sofia)
        expire("HELPER")
        run_due()
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual((route.status, route.declined_helpers), ("PENDING", [self.sofia.pk]))
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "SCOUTING")
        self.assertFalse(Event.objects.filter(actor_kind="STAND_IN").exists())

    def test_check_in_timeout_nudges_both_then_expires_well_after_the_meetup(self) -> None:
        ends = timezone.now() + timedelta(hours=2)
        Quest.objects.filter(pk=self.quest.pk).update(window_end=ends)
        token = pick(self, self.sofia)
        accept(token)
        expire("CHECKIN")
        with mock.patch("quests.lifecycle.send_email", return_value=SendResult(True, "EMAIL")) as email:
            run_due()
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual(quest.status, "ACCEPTED")  # nothing is cancelled by the first timeout
        self.assertIn("Show a fresh code", Event.objects.get(type="step_timed_out").summary)
        self.assertEqual({call.args[0] for call in email.call_args_list}, {"emma@example.com", "sofia@example.com"})
        nudge = Event.objects.get(type="notified", data__about="checkin")
        self.assertEqual(nudge.data["told"], ["REQUESTER", "HELPER"])
        # The quest expires 30 minutes after the time window, not on a short timer.
        no_show = StepDeadline.objects.get(step="NO_SHOW", fired_at=None, cancelled_at=None)
        self.assertAlmostEqual(no_show.due_at, ends + timedelta(minutes=30), delta=timedelta(seconds=5))
        self.assertEqual(run_due(), 0)

        expire("NO_SHOW")
        with mock.patch("quests.lifecycle.send_email", return_value=SendResult(True, "EMAIL")):
            run_due()
        quest.refresh_from_db()
        self.assertEqual(quest.status, "EXPIRED")
        self.assertEqual(Event.objects.get(type="quest_expired").summary, "Nobody checked in, so the quest expired.")
        self.assertEqual(Event.objects.get(type="reward_voided").summary, "No reward paid: the quest expired.")
        self.assertEqual(self.client.get(f"/api/helper/{token}").json()["status"], "EXPIRED")  # the link is closed
        self.assertEqual(open_steps(self.quest), [])

    def test_checking_in_or_rescheduling_stops_the_no_show_clock(self) -> None:
        token = pick(self, self.sofia)
        accept(token)
        expire("CHECKIN")
        run_due()
        self.assertEqual(open_steps(self.quest), ["NO_SHOW"])
        checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
        self.assertEqual(open_steps(self.quest), [])
        self.assertFalse(lifecycle.expire_no_show(self.quest.pk))  # a late firing does nothing
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "CHECKED_IN")

    def test_a_helper_who_opted_out_isnt_nudged(self) -> None:
        accept(pick(self, self.sofia))
        Suppression.suppress(self.sofia.email, None)
        expire("CHECKIN")
        with mock.patch("quests.lifecycle.send_email", return_value=SendResult(True, "EMAIL")) as email:
            run_due()
        self.assertEqual([call.args[0] for call in email.call_args_list], ["emma@example.com"])

    def test_stand_in_service_refuses_when_off(self) -> None:
        with self.assertRaises(standin.StandInsOff):
            standin.act_for_scout(self.route.pk)


@override_settings(**QUIET, **TIMERS, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class StandInTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        stand_ins_on(self)

    def test_the_whole_loop_finishes_with_labeled_stand_ins(self) -> None:
        expire("SCOUT")
        run_due()
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual((route.status, route.actor, route.helper_contact), ("VOUCHED", "STAND_IN", self.sofia))
        self.assertTrue(route.vouch.startswith("AI stand-in:"))
        self.assertEqual(Event.objects.get(type="route_vouched").actor_kind, "STAND_IN")
        self.assertEqual(Event.objects.get(type="route_vouched").actor, "AI stand-in for Liam")
        self.assertNotIn("Sofia", Event.objects.get(type="stand_in_reply").summary)  # no name before accept

        expire("HELPER")
        run_due()
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual(quest.status, "ACCEPTED")
        accepted = Event.objects.get(type="quest_accepted")
        self.assertEqual((accepted.actor_kind, accepted.data["stand_in"]), ("STAND_IN", True))
        token = Invite.objects.filter(role="HELPER", revoked_at=None).latest("created_at")
        self.assertEqual(Route.objects.get(pk=route.pk).helper_confirmation["by"], "STAND_IN")
        self.assertIsNotNone(token)

    def test_ungrounded_model_vouch_falls_back_and_grounded_one_is_kept(self) -> None:
        made_up = {"action": "vouch", "contact_id": None, "vouch": "Sofia led a Series B at Stripe in 2021."}
        with use_model(TestModel(custom_output_args=made_up)):
            standin.act_for_scout(self.route.pk)
        reply = Event.objects.get(type="stand_in_reply")
        self.assertEqual(reply.data["source"], "template")
        self.assertNotIn("Stripe", Route.objects.get(pk=self.route.pk).vouch)
        self.assertTrue(standin.grounded("Sofia Reyes is a CEO and a founder.", self.sofia, self.quest.ask))
        self.assertFalse(standin.grounded("Sofia Reyes ran Acme for 10 years.", self.sofia, self.quest.ask))

    def test_stand_in_never_overrides_a_person(self) -> None:
        pick(self, self.sofia)  # the real Scout vouched
        self.assertEqual(standin.act_for_scout(self.route.pk), {"status": "NOOP"})
        self.assertEqual(Route.objects.get(pk=self.route.pk).actor, "HUMAN")

    def test_person_acting_while_the_model_writes_wins(self) -> None:
        def real_scout_first(*args, **kwargs):
            scout.vouch(self.route, contact_id=self.priya.pk, new_person=None, text="Priya fits")
            from questmaster.fallbacks import stand_in_scout_fallback

            return stand_in_scout_fallback([{"contact_id": self.sofia.pk, "display_name": "Sofia Reyes"}]), True

        with mock.patch("quests.standin.with_fallback", side_effect=real_scout_first):
            self.assertEqual(standin.act_for_scout(self.route.pk), {"status": "NOOP"})
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual((route.actor, route.helper_contact, route.vouch), ("HUMAN", self.priya, "Priya fits"))


@override_settings(**QUIET, **TIMERS)
class DemoCheckinTimeoutTests(TestCase):
    def test_a_demo_quest_is_only_logged_never_nudged_or_expired(self) -> None:
        build_world(self)
        stand_ins_on(self)
        accept(pick(self, self.sofia))
        expire("CHECKIN")
        with mock.patch("quests.lifecycle.send_email") as email:
            run_due()
        email.assert_not_called()
        self.assertEqual(open_steps(self.quest), [])  # no expiry clock on stage
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "ACCEPTED")
        self.assertEqual(Event.objects.filter(type="step_timed_out").count(), 1)


@override_settings(**QUIET, **TIMERS, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class TakeoverTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        stand_ins_on(self)
        standin.act_for_scout(self.route.pk)  # the stand-in vouched for Sofia

    def sofia_token(self) -> str:
        from quests.tokens import mint_invite

        _, raw = mint_invite(Route.objects.select_related("helper_contact").get(pk=self.route.pk), "HELPER")
        return raw

    def test_real_scout_replaces_the_vouch_and_helper_before_accept(self) -> None:
        old = Invite.objects.get(role="HELPER", contact=self.sofia, revoked_at=None)
        result = scout.vouch(self.route, contact_id=self.priya.pk, new_person=None, text="Priya fits, I know her")
        self.assertTrue(result["took_over"])
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual((route.actor, route.helper_contact), ("HUMAN", self.priya))
        old.refresh_from_db()
        self.assertIsNotNone(old.revoked_at)
        self.assertEqual(Event.objects.filter(type="takeover").count(), 1)

    def test_scout_page_stays_open_while_their_own_pick_can_replace_the_stand_ins(self) -> None:
        # Whether or not the stand-in's invite could be sent (FORWARDED) or is still waiting (VOUCHED).
        for status in ("VOUCHED", "FORWARDED"):
            Route.objects.filter(pk=self.route.pk).update(status=status)
            route = Route.objects.get(pk=self.route.pk)
            self.assertEqual(route.actor, "STAND_IN")
            card = scout.scout_card(route)
            self.assertEqual((card["status"], card["stand_in"]), ("OPEN", True), status)
            self.assertTrue(card["suggested_helpers"])
        # Their own pick sent: the page is closed again, like any forwarded route.
        scout.vouch(self.route, contact_id=self.priya.pk, new_person=None, text="Priya fits, I know her")
        scout.forward(Route.objects.get(pk=self.route.pk), channel="COPY")
        self.assertEqual(scout.scout_card(Route.objects.get(pk=self.route.pk))["status"], "CLOSED")

    def test_scout_page_is_closed_once_the_stand_ins_helper_said_yes(self) -> None:
        standin.act_for_helper(self.route.pk)
        self.assertEqual(scout.scout_card(Route.objects.get(pk=self.route.pk))["status"], "CLOSED")

    def test_real_scout_after_the_helper_accepted_only_changes_the_words(self) -> None:
        standin.act_for_helper(self.route.pk)
        scout.vouch(self.route, contact_id=self.priya.pk, new_person=None, text="Sofia is great, from me")
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual(
            (route.helper_contact, route.vouch, route.status), (self.sofia, "Sofia is great, from me", "ACCEPTED")
        )
        self.assertEqual(Event.objects.filter(type="quest_accepted").count(), 1)

    def test_real_helper_yes_after_stand_in_yes_is_one_accept(self) -> None:
        standin.act_for_helper(self.route.pk)
        helper.accept_helper(self.sofia_token(), qualified=True, available=True)
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual(route.helper_confirmation["by"], "HUMAN")
        self.assertEqual(Event.objects.filter(type="quest_accepted").count(), 1)
        self.assertEqual(Event.objects.filter(type="takeover").count(), 1)

    def test_real_helper_no_after_stand_in_yes_wins(self) -> None:
        standin.act_for_helper(self.route.pk)
        result = helper.decline_helper(self.sofia_token())
        self.assertEqual(result["status"], "DECLINED")
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual((route.status, route.declined_helpers), ("PENDING", [self.sofia.pk]))
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "SCOUTING")
        self.assertEqual(
            Event.objects.get(type="takeover").summary, "The Helper answered themselves: they can't make it."
        )


@override_settings(**QUIET)
class CreateTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.client.force_login(self.emma)

    def create(self, **extra):
        body = {"ask": "Intro chat with a founder"} | extra
        return self.client.post("/api/quests", body, content_type="application/json").json()

    def test_stand_ins_only_when_the_server_allows_them(self) -> None:
        with override_settings(STAND_IN_DEMO=False):
            self.assertFalse(self.create(stand_in_enabled=True)["stand_in_enabled"])
        with override_settings(STAND_IN_DEMO=True):
            self.assertTrue(self.create()["stand_in_enabled"])
            self.assertFalse(self.create(stand_in_enabled=False)["stand_in_enabled"])


@skipUnless(connection.vendor == "postgresql", "SKIP LOCKED needs Postgres (runs in CI)")
@override_settings(**QUIET, **TIMERS)
class TwoRunnersTests(TransactionTestCase):
    def test_two_runners_fire_a_deadline_once(self) -> None:
        build_world(self)
        expire("SCOUT")
        barrier = threading.Barrier(2)
        fired: list[int] = []

        def tick() -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                fired.append(run_due())
            finally:
                thread_connection.close()

        threads = [threading.Thread(target=tick) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(sorted(fired), [0, 1])
        self.assertEqual(Event.objects.filter(type="step_timed_out").count(), 1)
