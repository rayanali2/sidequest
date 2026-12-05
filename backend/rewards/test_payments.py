"""Stripe test-mode hold, capture, release and Transfers (SID-137, SID-141), with Stripe faked."""

from unittest import mock

from django.test import TestCase, override_settings
from pydantic_ai.models.test import TestModel

from questmaster.llm import use_model
from quests.models import Event, Quest
from quests.state import transition
from quests.test_create import DEMO_ASK, screen_output
from quests.test_helper import QUIET, build_world
from rewards import payments, stripe_api
from rewards.models import LedgerEntry
from rewards.test_ledger import complete

KEY = {"STRIPE_SECRET_KEY": "sk_test_fake", "STRIPE_TEST_PAYMENT_METHOD": "pm_card_visa"}


class FakeStripe:
    """Records calls; one PaymentIntent per idempotency key, like Stripe."""

    def __init__(self, *, connect=True, transfers="active", fail_on=None):
        self.calls, self.intents = [], {}
        self.connect, self.transfers, self.fail_on = connect, transfers, fail_on

    def __call__(self, method, path, data=None, *, idempotency_key=""):
        self.calls.append((method, path, data or {}, idempotency_key))
        if self.fail_on == path:
            raise stripe_api.StripeError("card_declined", code="card_declined", status=402)
        if path == "/payment_intents":
            intent = self.intents.setdefault(
                idempotency_key, {"id": f"pi_{len(self.intents) + 1}", "status": "requires_capture"}
            )
            if not data.get("confirm"):
                intent = intent | {"status": "requires_payment_method", "client_secret": "pi_x_secret_y"}
            return intent
        if path.endswith("/capture"):
            return {"status": "succeeded"}
        if path.endswith("/cancel"):
            return {"status": "canceled"}
        if path.startswith("/payment_intents/"):
            return {"latest_charge": "ch_1"}
        if path.startswith("/accounts/"):
            if not self.connect:
                raise stripe_api.StripeError("Connect isn't enabled. Sign up for Connect", status=400, connect=True)
            return {"capabilities": {"transfers": self.transfers}}
        if path == "/transfers":
            return {"id": f"tr_{data['metadata[role]']}"}
        raise AssertionError(path)

    def paths(self):
        return [path for _, path, _, _ in self.calls]


@override_settings(**QUIET, **KEY)
class BountyTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        Quest.objects.filter(pk=self.quest.pk).update(payment_intent_id="", payment_status="NONE")
        self.quest.refresh_from_db()

    def stripe(self, **kw):
        fake = FakeStripe(**kw)
        patcher = mock.patch("rewards.stripe_api.request", fake)
        patcher.start()
        self.addCleanup(patcher.stop)
        return fake

    def test_hold_then_capture_on_completion(self) -> None:
        fake = self.stripe()
        payments.authorize(self.quest)
        payments.authorize(self.quest)  # a double-tap makes no second PaymentIntent
        self.quest.refresh_from_db()
        self.assertEqual((self.quest.payment_intent_id, self.quest.payment_status), ("pi_1", "AUTHORIZED"))
        self.assertEqual(fake.paths().count("/payment_intents"), 1)
        method, path, data, key = fake.calls[0]
        self.assertEqual(
            (data["amount"], data["capture_method"], data["transfer_group"], data["metadata[quest_id]"], key),
            (2000, "manual", str(self.quest.pk), str(self.quest.pk), f"quest:{self.quest.pk}:pi"),
        )
        complete(self)
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.payment_status, "CAPTURED")
        self.assertIn("/payment_intents/pi_1/capture", fake.paths())
        self.assertEqual(Event.objects.filter(type="payment_captured").count(), 1)

    def test_no_key_or_a_live_key_keeps_the_ledger_only(self) -> None:
        fake = self.stripe()
        for key in ("", "sk_live_nope"):
            with override_settings(STRIPE_SECRET_KEY=key):
                payments.authorize(self.quest)
        self.assertEqual(fake.calls, [])
        self.assertEqual(self.quest.payment_status, "NONE")

    def test_a_stripe_error_is_recorded_and_the_quest_still_completes(self) -> None:
        self.stripe(fail_on="/payment_intents")
        payments.authorize(self.quest)
        self.assertEqual(Event.objects.get(type="payment_failed").data["code"], "card_declined")
        complete(self)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "COMPLETED")
        self.assertEqual(LedgerEntry.objects.filter(quest=self.quest).count(), 2)

    def test_without_a_test_payment_method_the_client_gets_the_secret(self) -> None:
        self.stripe()
        with override_settings(STRIPE_TEST_PAYMENT_METHOD=""):
            payments.authorize(self.quest)
        self.assertEqual(self.quest.payment_status, "REQUIRES_PAYMENT")
        self.assertEqual(self.quest.client_secret, "pi_x_secret_y")

    def test_cancel_releases_the_hold(self) -> None:
        fake = self.stripe()
        payments.authorize(self.quest)
        self.quest.refresh_from_db()
        with self.captureOnCommitCallbacks(execute=True):
            transition(self.quest.pk, "CANCELLED", actor="Rayan", actor_kind=Event.ActorKind.HUMAN)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "RELEASED")
        self.assertIn("/payment_intents/pi_1/cancel", fake.paths())
        self.assertEqual(Event.objects.filter(type="payment_released").count(), 1)

    def test_create_endpoint_puts_the_bounty_on_hold(self) -> None:
        self.stripe()
        self.client.force_login(self.rayan)
        with use_model(TestModel(custom_output_args=screen_output())):
            body = self.client.post(
                "/api/quests",
                {"ask": DEMO_ASK, "reward_type": "CASH", "reward_cents": 2000},
                content_type="application/json",
            ).json()
        self.assertEqual(body["payment_status"], "AUTHORIZED")


@override_settings(**QUIET, **KEY)
class TransferTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.rythm.stripe_account_id = "acct_scout"
        self.rythm.save()
        self.runbo.stripe_account_id = "acct_helper"
        self.runbo.save()
        Quest.objects.filter(pk=self.quest.pk).update(payment_intent_id="pi_1", payment_status="AUTHORIZED")

    def run_quest(self, **kw):
        fake = FakeStripe(**kw)
        with mock.patch("rewards.stripe_api.request", fake):
            complete(self)
        return fake

    def rows(self):
        return {r.recipient_role: r for r in LedgerEntry.objects.filter(quest=self.quest)}

    def test_helper_16_and_scout_4_are_transferred_with_idempotency_keys(self) -> None:
        fake = self.run_quest()
        rows = self.rows()
        self.assertEqual((rows["HELPER"].status, rows["HELPER"].stripe_transfer_id), ("TRANSFERRED", "tr_HELPER"))
        self.assertEqual((rows["SCOUT"].status, rows["SCOUT"].stripe_transfer_id), ("TRANSFERRED", "tr_SCOUT"))
        sent = {d["metadata[role]"]: (d, k) for m, p, d, k in fake.calls if p == "/transfers"}
        self.assertEqual(sent["HELPER"][0]["amount"], 1600)
        self.assertEqual(sent["SCOUT"][0]["amount"], 400)
        self.assertEqual(sent["HELPER"][0]["source_transaction"], "ch_1")
        self.assertEqual(sent["HELPER"][1], f"quest:{self.quest.pk}:transfer:HELPER")
        self.assertEqual(Event.objects.filter(type="reward_transferred", data__paid=True).count(), 2)

    def test_a_recipient_without_an_account_is_unclaimed_and_nothing_is_sent(self) -> None:
        self.rythm.stripe_account_id = ""
        self.rythm.save()
        fake = self.run_quest()
        self.assertEqual(
            (self.rows()["SCOUT"].status, self.rows()["SCOUT"].note), ("UNCLAIMED", "no_connected_account")
        )
        self.assertEqual(self.rows()["HELPER"].status, "TRANSFERRED")
        self.assertEqual([p for p in fake.paths() if p == "/transfers"], ["/transfers"])

    def test_connect_unavailable_is_recorded_on_the_ledger_and_skipped(self) -> None:
        fake = self.run_quest(connect=False)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "COMPLETED")
        for row in self.rows().values():
            self.assertEqual((row.status, row.note, row.stripe_transfer_id), ("UNCLAIMED", "connect_unavailable", ""))
        self.assertNotIn("/transfers", fake.paths())
        self.assertEqual(Event.objects.filter(type="reward_transferred", data__paid=False).count(), 2)

    def test_an_account_that_cannot_receive_yet_is_unclaimed(self) -> None:
        self.run_quest(transfers="inactive")
        self.assertEqual({r.status for r in self.rows().values()}, {"UNCLAIMED"})

    def test_a_role_handled_by_a_stand_in_is_not_paid(self) -> None:
        with mock.patch("rewards.payments._stood_in", side_effect=lambda role, route: role == "SCOUT"):
            self.run_quest()
        self.assertEqual((self.rows()["SCOUT"].status, self.rows()["SCOUT"].note), ("ALLOCATED", "stand_in_not_paid"))
        self.assertEqual(self.rows()["HELPER"].status, "TRANSFERRED")

    def test_paying_out_again_sends_nothing_twice(self) -> None:
        self.run_quest()
        fake = FakeStripe()
        with mock.patch("rewards.stripe_api.request", fake):
            payments.pay_out(self.quest.pk)
        self.assertNotIn("/transfers", fake.paths())
