import threading
from unittest import mock, skipUnless

from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings

from accounts.models import User
from core.errors import InvalidTransition
from quests import checkin, helper, scout
from quests.dispatch import move_to_next_scout
from quests.models import Event, Quest, Route
from quests.state import transition
from quests.test_helper import QUIET, accept, build_world, pick
from rewards import ledger
from rewards.models import LedgerEntry


def complete(t) -> None:
    """Accept, check in with the PIN, both confirm."""
    token = pick(t, t.runbo)
    accept(token)
    pin = checkin.issue_code(Quest.objects.get(pk=t.quest.pk))["pin"]
    checkin.checkin_with_pin(token, pin)
    checkin.confirm(t.quest.pk, role="REQUESTER", done=True, actor="Rayan")
    checkin.helper_confirm(token, done=True)


@override_settings(**QUIET)
class StandInShareTests(TestCase):
    """A step an AI stand-in handled earns no share; a person who then acts themselves earns it."""

    def setUp(self) -> None:
        build_world(self, stand_in_enabled=True)

    def stand_in_vouch(self) -> str:
        result = scout.vouch(
            self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits", actor_kind="STAND_IN"
        )
        scout.forward(self.route, channel="COPY", stand_in=True)
        return result["helper_link"].rsplit("/", 1)[-1]

    def finish(self, token: str) -> None:
        checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
        checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
        checkin.helper_confirm(token, done=True)

    def statuses(self) -> dict[str, str]:
        return dict(LedgerEntry.objects.filter(quest=self.quest).values_list("recipient_role", "status"))

    def test_the_scouts_share_is_withheld_when_a_stand_in_vouched(self) -> None:
        token = self.stand_in_vouch()
        accept(token)
        self.finish(token)
        self.assertEqual(self.statuses(), {"HELPER": "ALLOCATED", "SCOUT": "WITHHELD"})
        self.assertEqual(ledger.payable_cents(self.quest.pk), 1600)
        event = Event.objects.get(type="reward_allocated")
        self.assertEqual(
            event.summary,
            "Reward split (simulated): $16.00 CAD to Runbo. Adarsh's $4.00 CAD isn't given or charged: "
            "an AI stand-in answered for them.",
        )
        self.assertEqual((event.data["withheld"], event.data["charged_cents"]), (["SCOUT"], 1600))

    def test_a_scout_who_replaces_the_stand_ins_vouch_earns_the_share(self) -> None:
        self.stand_in_vouch()
        token = scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo, truly")["helper_link"]
        token = token.rsplit("/", 1)[-1]
        accept(token)
        self.finish(token)
        self.assertEqual(self.statuses(), {"HELPER": "ALLOCATED", "SCOUT": "ALLOCATED"})
        self.assertEqual(ledger.payable_cents(self.quest.pk), 2000)

    def test_a_helper_who_shows_up_after_a_stand_ins_yes_earns_the_share(self) -> None:
        token = pick(self, self.runbo)
        helper.accept_helper(token, actor_kind="STAND_IN")
        self.assertEqual(helper.helper_step_by(Route.objects.get(pk=self.route.pk)), "STAND_IN")
        self.finish(token)  # check-in and confirm are theirs
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual(helper.helper_step_by(route), "HUMAN")
        takeover = Event.objects.get(type="takeover")
        self.assertEqual(
            (takeover.data["step"], takeover.summary),
            ("HELPER", "Runbo showed up themselves after the AI stand-in's yes."),
        )
        self.assertEqual(self.statuses(), {"HELPER": "ALLOCATED", "SCOUT": "ALLOCATED"})

    def test_nothing_is_owed_when_nothing_can_be_allocated(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        self.assertEqual(ledger.payable_cents(self.quest.pk), 0)  # not completed yet
        with mock.patch("rewards.ledger.settle"):
            self.finish(token)
        User.objects.filter(pk=self.adarsh.pk).update(email="rayan@example.com")  # self-reward: refused
        self.assertEqual(ledger.payable_cents(self.quest.pk), 0)


@override_settings(**QUIET)
class AllocateTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def test_completion_writes_two_simulated_rows_and_an_event(self) -> None:
        complete(self)
        rows = {r.recipient_role: r for r in LedgerEntry.objects.filter(quest=self.quest)}
        self.assertEqual(set(rows), {"HELPER", "SCOUT"})
        self.assertEqual((rows["HELPER"].amount_cents, rows["HELPER"].recipient_contact), (1600, self.runbo))
        self.assertEqual((rows["SCOUT"].amount_cents, rows["SCOUT"].recipient_user), (400, self.adarsh))
        self.assertTrue(all(r.simulated and r.status == "ALLOCATED" and r.currency == "CAD" for r in rows.values()))
        self.assertEqual(rows["HELPER"].idempotency_key, f"{self.quest.pk}:HELPER")
        event = Event.objects.get(type="reward_allocated")
        self.assertIn("$16.00 CAD to Runbo, $4.00 CAD to Adarsh", event.summary)
        self.assertEqual(
            (event.data["helper_cents"], event.data["scout_cents"], event.data["stand_in"]), (1600, 400, False)
        )

    def test_allocate_again_adds_nothing(self) -> None:
        complete(self)
        ledger.allocate(self.quest.pk)
        ledger.settle(self.quest.pk)
        self.assertEqual(LedgerEntry.objects.filter(quest=self.quest).count(), 2)
        self.assertEqual(Event.objects.filter(type="reward_allocated").count(), 1)

    def test_only_completed_quests_allocate(self) -> None:
        with self.assertRaises(InvalidTransition):
            ledger.allocate(self.quest.pk)
        self.assertFalse(LedgerEntry.objects.exists())

    def test_free_quest_has_no_rows_but_says_so_once(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(reward_type="FREE", reward_cents=0)
        complete(self)
        ledger.allocate(self.quest.pk)
        self.assertFalse(LedgerEntry.objects.exists())
        self.assertEqual(Event.objects.get(type="reward_allocated").summary, "Free quest. No cash to split.")

    def test_self_reward_refused_and_recorded_without_failing_the_confirm(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        pin = checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"]
        checkin.checkin_with_pin(token, pin)
        self.runbo.email = "rayan@example.com"  # the Helper turns out to be the Requester under another row
        self.runbo.save()
        checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
        with self.assertLogs("rewards.ledger", level="WARNING"):
            result = checkin.helper_confirm(token, done=True)
        self.assertEqual(result["status"], "COMPLETED")
        self.assertFalse(LedgerEntry.objects.exists())
        self.assertIn("own quest", Event.objects.get(type="reward_voided").summary)


@override_settings(**QUIET)
class VoidTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def test_cancel_voids_stray_rows_and_says_where_the_bounty_went(self) -> None:
        stray = LedgerEntry.objects.create(
            quest=self.quest,
            recipient_role="SCOUT",
            recipient_user=self.adarsh,
            amount_cents=400,
            currency="CAD",
            idempotency_key=f"{self.quest.pk}:SCOUT",
            status="ALLOCATED",
        )  # a race or manual fix left a row behind
        transition(self.quest.pk, Quest.Status.CANCELLED, actor="Rayan", actor_kind="HUMAN")
        stray.refresh_from_db()
        self.assertEqual(stray.status, "VOID")
        voided = Event.objects.get(type="reward_voided")
        self.assertEqual((voided.summary, voided.data["voided_rows"]), ("No reward paid: the quest was cancelled.", 1))

    def test_expiry_from_no_fit_records_the_void(self) -> None:
        with override_settings(MAX_SCOUTS_PER_QUEST=1):
            move_to_next_scout(Quest.objects.get(pk=self.quest.pk), reason="Timed out.")
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "EXPIRED")
        self.assertEqual(Event.objects.get(type="reward_voided").summary, "No reward paid: the quest expired.")

    def test_completed_rows_cannot_be_voided(self) -> None:
        complete(self)
        with self.assertRaises(InvalidTransition):
            ledger.void_rows(Quest.objects.get(pk=self.quest.pk))
        self.assertFalse(LedgerEntry.objects.filter(status="VOID").exists())


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
@override_settings(**QUIET)
class AllocateRaceTests(TransactionTestCase):
    def test_two_workers_allocate_once(self) -> None:
        build_world(self)
        with mock.patch("rewards.ledger.settle"):  # complete without allocating, then race two allocators
            complete(self)
        barrier = threading.Barrier(2)
        errors: list[str] = []

        def run() -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                ledger.allocate(self.quest.pk)
            except Exception as exc:  # noqa: BLE001 - surfaced below
                errors.append(repr(exc))
            finally:
                thread_connection.close()

        threads = [threading.Thread(target=run) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        self.assertEqual(LedgerEntry.objects.filter(quest_id=self.quest.pk).count(), 2)
        self.assertEqual(Event.objects.filter(type="reward_allocated").count(), 1)
        self.assertEqual(Route.objects.get(quest_id=self.quest.pk).status, "ACCEPTED")
