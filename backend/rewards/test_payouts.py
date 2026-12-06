import json
import threading
from datetime import timedelta
from unittest import mock, skipUnless

from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from contacts.models import Contact, Suppression
from core.errors import InvalidTransition
from quests import checkin, scout
from quests.models import Event, Invite, Quest
from quests.test_helper import QUIET, accept, build_world, pick
from rewards import payments, payouts
from rewards.models import LedgerEntry, PayoutAccount
from rewards.test_payments import STRIPE, FakeStripe, complete, sign


def ready_account(t, stripe: FakeStripe, *, user=None, contact=None) -> PayoutAccount:
    """A connected account that has finished onboarding."""
    data = stripe.create_express_account(idempotency_key=f"setup:{user or contact}", metadata={})
    stripe.finish_onboarding(data["id"])
    key = payouts.person_key_user(user) if user else payouts.person_key_contact(contact)
    return PayoutAccount.objects.create(
        person_hash=key, stripe_account_id=data["id"], user=user, contact=contact, transfers_ready=True
    )


class PayoutsBase(TestCase):
    def setUp(self) -> None:
        self.stripe = FakeStripe()
        self.stripe.install(self)
        self.mail = mock.patch("rewards.payouts.send_email").start()
        self.addCleanup(mock.patch.stopall)
        build_world(self)
        self.stripe.held(self.quest)
        self.token = pick(self, self.runbo)

    def rows(self) -> dict[str, LedgerEntry]:
        return {row.recipient_role: row for row in LedgerEntry.objects.filter(quest=self.quest)}


@override_settings(**STRIPE)
class TransferTests(PayoutsBase):
    """SID-141: one Transfer per share, exactly once, tied to the charge; amounts from the split."""

    def test_ready_accounts_get_one_transfer_each_tied_to_the_charge(self) -> None:
        helper_account = ready_account(self, self.stripe, contact=self.runbo)
        scout_account = ready_account(self, self.stripe, user=self.adarsh)
        complete(self, self.token)
        quest = Quest.objects.get(pk=self.quest.pk)
        rows = self.rows()
        self.assertEqual(
            {role: row.status for role, row in rows.items()}, {"HELPER": "TRANSFERRED", "SCOUT": "TRANSFERRED"}
        )
        sent = {t["destination"]: t for t in self.stripe.transfers.values()}
        self.assertEqual(sent[helper_account.stripe_account_id]["amount"], 1600)
        self.assertEqual(sent[scout_account.stripe_account_id]["amount"], 400)
        self.assertEqual(sum(t["amount"] for t in sent.values()), quest.reward_cents)
        self.assertEqual({t["source_transaction"] for t in sent.values()}, {quest.payment_charge_id})
        self.assertEqual({t["transfer_group"] for t in sent.values()}, {f"quest_{quest.pk}"})
        self.assertEqual(
            sorted(self.stripe.made("transfer")),
            [f"quest:{quest.pk}:transfer:HELPER", f"quest:{quest.pk}:transfer:SCOUT"],
        )
        self.assertEqual(rows["HELPER"].stripe_transfer_id, sent[helper_account.stripe_account_id]["id"])
        summaries = set(Event.objects.filter(type="reward_transferred").values_list("summary", flat=True))
        self.assertEqual(
            summaries, {"$16.00 CAD sent to Runbo (Stripe test mode).", "$4.00 CAD sent to Adarsh (Stripe test mode)."}
        )
        payments.sync(quest.pk)  # again: nothing more
        payouts.transfer_rows(quest.pk)
        self.assertEqual(len(self.stripe.transfers), 2)
        self.assertEqual(Event.objects.filter(type="reward_transferred").count(), 2)
        self.assertIsNone(quest.payment_retry_at)

    def test_no_accounts_shares_wait_unclaimed_and_the_helper_is_emailed_once(self) -> None:
        complete(self, self.token)
        rows = self.rows()
        self.assertEqual({row.status for row in rows.values()}, {"UNCLAIMED"})
        self.assertEqual(self.stripe.transfers, {})
        waiting = Event.objects.filter(type="reward_unclaimed").order_by("summary")
        self.assertEqual(
            [e.summary for e in waiting],
            [
                "Adarsh's $4.00 CAD is waiting until they connect Stripe in the app (test mode).",
                "Runbo's $16.00 CAD is waiting until they connect Stripe from their link (test mode).",
            ],
        )
        self.mail.assert_called_once()
        to, subject, body = self.mail.call_args.args
        self.assertEqual((to, subject), ("runbo@example.com", "Your $16.00 CAD for helping Rayan"))
        self.assertIn("/h/", body)
        self.assertIn("Stripe test mode, not real money", body)
        self.assertIsNone(Quest.objects.get(pk=self.quest.pk).payment_retry_at)  # nothing to retry: it waits
        self.client.force_login(self.rayan)
        payment = self.client.get(f"/api/quests/{self.quest.pk}").json()["payment"]
        self.assertEqual(
            [share["label"] for share in payment["shares"]],
            [
                "Helper share: $16.00 CAD · unclaimed · Stripe test mode",
                "Scout share: $4.00 CAD · unclaimed · Stripe test mode",
            ],
        )

    def test_opted_out_helper_gets_no_claim_email(self) -> None:
        accept(self.token)
        Suppression.suppress(self.runbo.email, self.runbo.phone)  # "don't contact me again", after helping
        checkin.checkin_with_pin(self.token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
        checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
        with self.captureOnCommitCallbacks(execute=True):
            checkin.helper_confirm(self.token, done=True)
        self.assertEqual(self.rows()["HELPER"].status, "UNCLAIMED")
        self.mail.assert_not_called()

    def test_a_failed_transfer_is_retried_with_the_same_key(self) -> None:
        ready_account(self, self.stripe, contact=self.runbo)
        ready_account(self, self.stripe, user=self.adarsh)
        self.stripe.transfers_down = True
        with self.assertLogs("rewards", "WARNING"):
            complete(self, self.token)
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual({row.status for row in self.rows().values()}, {"FAILED"})
        self.assertEqual(quest.payment_status, "CAPTURED")
        self.assertGreater(quest.payment_retry_at, timezone.now())
        self.assertEqual(Event.objects.filter(type="reward_transfer_failed").count(), 2)

        self.stripe.transfers_down = False
        Quest.objects.filter(pk=quest.pk).update(payment_retry_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(payments.retry_due(), 1)
        self.assertEqual({row.status for row in self.rows().values()}, {"TRANSFERRED"})
        self.assertEqual(
            set(self.stripe.made("transfer")), {f"quest:{quest.pk}:transfer:HELPER", f"quest:{quest.pk}:transfer:SCOUT"}
        )
        self.assertEqual(len(self.stripe.transfers), 2)
        self.assertIsNone(Quest.objects.get(pk=quest.pk).payment_retry_at)

    def test_a_refused_transfer_retries_under_a_new_key(self) -> None:
        account = ready_account(self, self.stripe, contact=self.runbo)
        self.stripe.accounts[account.stripe_account_id]["capabilities"]["transfers"] = "inactive"  # Stripe says no
        with self.assertLogs("rewards", "WARNING"):
            complete(self, self.token)
        helper_row = self.rows()["HELPER"]
        self.assertEqual(helper_row.status, "FAILED")
        self.assertGreaterEqual(helper_row.transfer_attempt, 1)  # each refusal: nothing created, new key next
        self.stripe.finish_onboarding(account.stripe_account_id)
        Quest.objects.filter(pk=self.quest.pk).update(payment_retry_at=timezone.now())
        payments.retry_due()
        self.assertEqual(self.rows()["HELPER"].status, "TRANSFERRED")
        self.assertIn(
            f"quest:{self.quest.pk}:transfer:HELPER:{helper_row.transfer_attempt}", self.stripe.made("transfer")
        )
        self.assertEqual(len(self.stripe.transfers), 1)

    @override_settings(STRIPE_DEMO_PAYOUTS=True)
    def test_stage_demo_payouts_make_test_accounts_and_pay_at_once(self) -> None:
        complete(self, self.token)
        self.assertEqual({row.status for row in self.rows().values()}, {"TRANSFERRED"})
        demo = PayoutAccount.objects.filter(kind="DEMO")
        self.assertEqual(demo.count(), 2)
        names = {(a["individual"]["first_name"], a["individual"]["last_name"]) for a in self.stripe.accounts.values()}
        self.assertEqual(names, {("Runbo", "Li"), ("Adarsh", "Recipient")})
        self.mail.assert_not_called()

    def test_without_a_stripe_key_nothing_is_sent(self) -> None:
        with override_settings(STRIPE_SECRET_KEY=""):
            complete(self, self.token)
            card = self.client.get(f"/api/helper/{self.token}").json()
        self.assertEqual({row.status for row in self.rows().values()}, {"ALLOCATED"})
        self.assertEqual(self.stripe.made("transfer"), [])
        self.assertEqual(card["claim"]["share"]["label"], "Helper share: $16.00 CAD · simulated")
        self.assertFalse(card["claim"]["can_claim"])


@override_settings(**STRIPE)
class StandInShareWithStripeTests(TestCase):
    """Only earned shares are charged and sent."""

    def setUp(self) -> None:
        self.stripe = FakeStripe()
        self.stripe.install(self)
        mock.patch("rewards.payouts.send_email").start()
        self.addCleanup(mock.patch.stopall)
        build_world(self, stand_in_enabled=True)
        self.intent_id = self.stripe.held(self.quest)

    def test_a_stand_in_vouch_means_the_requester_is_charged_only_the_helpers_share(self) -> None:
        result = scout.vouch(
            self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits", actor_kind="STAND_IN"
        )
        scout.forward(self.route, channel="COPY", stand_in=True)
        ready_account(self, self.stripe, contact=self.runbo)
        ready_account(self, self.stripe, user=self.adarsh)
        complete(self, result["helper_link"].rsplit("/", 1)[-1])
        intent = self.stripe.intents[self.intent_id]
        self.assertEqual((intent["status"], intent["amount_received"]), ("succeeded", 1600))
        captured = Event.objects.get(type="payment_captured")
        self.assertTrue(captured.summary.startswith("Charged $16.00 CAD of the $20.00 CAD held (Stripe test mode)"))
        self.assertEqual(captured.data["amount_cents"], 1600)
        rows = dict(LedgerEntry.objects.filter(quest=self.quest).values_list("recipient_role", "status"))
        self.assertEqual(rows, {"HELPER": "TRANSFERRED", "SCOUT": "WITHHELD"})
        self.assertEqual([t["amount"] for t in self.stripe.transfers.values()], [1600])  # nothing sent to the Scout
        self.client.force_login(self.rayan)
        payment = self.client.get(f"/api/quests/{self.quest.pk}").json()["payment"]
        self.assertEqual(payment["message"], "Charged $16.00 CAD.")
        self.assertIsNone(Quest.objects.get(pk=self.quest.pk).payment_retry_at)

    def test_when_no_share_is_earned_the_hold_is_released_not_charged(self) -> None:
        token = pick(self, self.runbo)
        with mock.patch("rewards.ledger._assert_distinct", side_effect=InvalidTransition("No one can be rewarded.")):
            with self.assertLogs("rewards.ledger", "WARNING"):
                complete(self, token)
        self.assertEqual(self.stripe.intents[self.intent_id]["status"], "canceled")
        self.assertEqual(self.stripe.made("capture"), [])
        released = Event.objects.get(type="payment_released")
        self.assertIn("no share was earned. Nothing was charged.", released.summary)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "RELEASED")


@override_settings(**STRIPE)
class ClaimTests(PayoutsBase):
    """SID-139/140: connecting Stripe is never needed to help; shares wait, then pay once."""

    def test_helper_claims_from_their_link_after_completion(self) -> None:
        before = self.client.post(f"/api/helper/{self.token}/claim")
        self.assertEqual(before.status_code, 409)  # not done yet: accepting never needs Stripe
        complete(self, self.token)
        card = self.client.get(f"/api/helper/{self.token}").json()
        self.assertEqual((card["claim"]["can_claim"], card["claim"]["account"]["status"]), (True, "NONE"))

        first = self.client.post(f"/api/helper/{self.token}/claim").json()
        self.assertTrue(first["account"]["onboarding_url"].startswith("https://connect.stripe.com/"))
        self.assertEqual(first["account"]["status"], "PENDING")
        again = self.client.post(f"/api/helper/{self.token}/claim").json()
        self.assertEqual(again["account"]["status"], "PENDING")
        self.assertEqual(len(self.stripe.made("account")), 1)  # opened twice: one account
        account = PayoutAccount.objects.get()
        self.assertEqual((account.contact_id, account.user_id), (self.runbo.pk, None))

        self.stripe.finish_onboarding(account.stripe_account_id)
        done = self.client.get(f"/api/helper/{self.token}/claim").json()  # read back: no webhook needed
        self.assertEqual((done["share"]["status"], done["can_claim"]), ("TRANSFERRED", False))
        self.assertEqual(done["account"]["status"], "READY")
        self.assertEqual(len(self.stripe.transfers), 1)
        self.client.get(f"/api/helper/{self.token}/claim")
        self.assertEqual(len(self.stripe.transfers), 1)

    def test_the_claim_answer_already_says_sent_when_background_work_has_not_run(self) -> None:
        complete(self, self.token)
        self.client.post(f"/api/helper/{self.token}/claim")
        self.stripe.finish_onboarding(PayoutAccount.objects.get().stripe_account_id)
        # In production the other Stripe work runs on a worker thread; the Helper's own share must not
        # wait for it, or the page they came back to says "unclaimed" with nothing left to tap.
        with mock.patch("rewards.payments.kick"):
            done = self.client.get(f"/api/helper/{self.token}/claim").json()
        self.assertEqual((done["share"]["status"], done["can_claim"]), ("TRANSFERRED", False))
        self.assertIn("sent", done["share"]["label"])
        self.assertEqual(len(self.stripe.transfers), 1)

    def test_only_the_winning_link_can_claim(self) -> None:
        complete(self, self.token)
        Invite.objects.filter(route=self.route, role="HELPER").update(revoked_at=timezone.now())
        self.assertEqual(self.client.post(f"/api/helper/{self.token}/claim").status_code, 409)

    def test_scout_connects_in_the_app_and_the_waiting_share_is_paid(self) -> None:
        complete(self, self.token)
        self.client.force_login(self.adarsh)
        self.assertEqual(self.client.get("/api/me/payouts").json()["status"], "NONE")
        started = self.client.post("/api/me/payouts").json()
        self.assertEqual(started["status"], "PENDING")
        self.assertIsNotNone(started["onboarding_url"])
        self.assertFalse(self.client.get("/api/me").json()["has_payout_account"])
        self.stripe.finish_onboarding(PayoutAccount.objects.get(user=self.adarsh).stripe_account_id)
        self.assertEqual(self.client.get("/api/me/payouts").json()["status"], "READY")
        self.assertEqual(self.rows()["SCOUT"].status, "TRANSFERRED")
        self.assertEqual(self.rows()["HELPER"].status, "UNCLAIMED")
        self.assertTrue(self.client.get("/api/me").json()["has_payout_account"])

    def test_one_person_one_account_across_roles(self) -> None:
        as_helper = Contact.objects.create(
            owner=self.jimmy, source="MANUAL", display_name="R P", email="ADARSH@example.com"
        )
        self.assertEqual(payouts.person_key_user(self.adarsh), payouts.person_key_contact(as_helper))

    def test_account_updated_webhook_pays_what_waited(self) -> None:
        complete(self, self.token)
        self.client.post(f"/api/helper/{self.token}/claim")
        account = PayoutAccount.objects.get()
        self.stripe.finish_onboarding(account.stripe_account_id)
        body = json.dumps(
            {
                "id": "evt_acct_1",
                "type": "account.updated",
                "livemode": False,
                "data": {"object": self.stripe.accounts[account.stripe_account_id]},
            }
        ).encode()
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                "/webhooks/stripe", body, content_type="application/json", HTTP_STRIPE_SIGNATURE=sign(body)
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.rows()["HELPER"].status, "TRANSFERRED")
        self.assertTrue(PayoutAccount.objects.get().transfers_ready)

    def test_transfer_webhooks_reconcile_and_record_reversals(self) -> None:
        ready_account(self, self.stripe, contact=self.runbo)
        complete(self, self.token)
        row = self.rows()["HELPER"]
        transfer = self.stripe.transfers[row.stripe_transfer_id]

        def deliver(kind: str, event_id: str):
            body = json.dumps({"id": event_id, "type": kind, "livemode": False, "data": {"object": transfer}}).encode()
            return self.client.post(
                "/webhooks/stripe", body, content_type="application/json", HTTP_STRIPE_SIGNATURE=sign(body)
            )

        deliver("transfer.created", "evt_tr_1")  # we already know: nothing changes
        self.assertEqual(Event.objects.filter(type="reward_transferred", data__role="HELPER").count(), 1)
        deliver("transfer.reversed", "evt_tr_2")
        self.assertEqual(self.rows()["HELPER"].status, "REVERSED")
        reversal = Event.objects.get(type="reward_voided", data__reversed=True)
        self.assertEqual(reversal.summary, "Runbo's $16.00 CAD was reversed in Stripe (test mode).")

    def test_a_lost_transfer_response_is_reconciled_by_the_webhook(self) -> None:
        complete(self, self.token)  # no accounts: rows wait
        row = self.rows()["HELPER"]
        lost = {"id": "tr_test_lost", "object": "transfer", "metadata": {"ledger_id": str(row.pk)}}
        body = json.dumps(
            {"id": "evt_tr_3", "type": "transfer.created", "livemode": False, "data": {"object": lost}}
        ).encode()
        self.client.post("/webhooks/stripe", body, content_type="application/json", HTTP_STRIPE_SIGNATURE=sign(body))
        row.refresh_from_db()
        self.assertEqual((row.status, row.stripe_transfer_id), ("TRANSFERRED", "tr_test_lost"))


@override_settings(**QUIET)
class NoStripeTests(TestCase):
    def test_connecting_without_stripe_says_so(self) -> None:
        build_world(self)
        self.client.force_login(self.adarsh)
        response = self.client.post("/api/me/payouts")
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (503, "PAYMENT_UNAVAILABLE"))
        self.assertEqual(self.client.get("/api/me/payouts").json()["status"], "NONE")


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
@override_settings(**STRIPE)
class TransferRaceTests(TransactionTestCase):
    def test_two_workers_pay_each_share_once(self) -> None:
        stripe = FakeStripe()
        stripe.install(self)
        build_world(self)
        stripe.held(self.quest)
        token = pick(self, self.runbo)
        ready_account(self, stripe, contact=self.runbo)
        ready_account(self, stripe, user=self.adarsh)
        with mock.patch("rewards.payouts.transfer_rows"):  # complete and capture, then race two payers
            accept(token)
            checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
            checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
            checkin.helper_confirm(token, done=True)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "CAPTURED")
        barrier = threading.Barrier(2)
        errors: list[str] = []

        def run() -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                payouts.transfer_rows(self.quest.pk)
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
        self.assertEqual(len(stripe.transfers), 2)
        self.assertEqual(Event.objects.filter(type="reward_transferred").count(), 2)
