"""TEST_MODE_LABELS=False (the stage demo): no text people read says "test mode", "not real money" or
"simulated", and taking the words out leaves clean sentences. The default (on) is covered by every other test."""

import re
from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone

from questmaster import llm
from quests import emails, lifecycle
from quests.models import Event, Quest, Route
from quests.receipt import _labels_kept
from quests.test_helper import build_world
from rewards import payouts, test_payments
from rewards.test_payments import STRIPE, complete
from rewards.test_payouts import PayoutsBase, ready_account

TEST_WORDS = re.compile(r"test mode|test money|not real money|simulated", re.IGNORECASE)
# What a cut can leave behind: "today.." / "held ." / "two  spaces" / an empty "()" / a trailing " · ".
LEFTOVERS = re.compile(r"\.\.|\s\.|[ ]{2,}|\(\s*\)|·\s*$|·\s*·")
OFF = {"TEST_MODE_LABELS": False}


class LabelsOff(TestCase):
    def assertClean(self, text: str) -> None:
        self.assertNotRegex(text, TEST_WORDS)
        self.assertNotRegex(text, LEFTOVERS)


@override_settings(**STRIPE, **OFF)
class LabelsOffMoneyTests(PayoutsBase, LabelsOff):
    def test_a_paid_quest_says_nothing_about_test_money_anywhere(self) -> None:
        ready_account(self, self.stripe, contact=self.runbo)
        ready_account(self, self.stripe, user=self.adarsh)
        complete(self, self.token)
        events = Event.objects.filter(quest=self.quest).exclude(type__in=["ai_call", "ai_fallback_used"])
        for summary in events.values_list("summary", flat=True):
            self.assertClean(summary)
        self.assertEqual(
            Event.objects.get(quest=self.quest, type="payment_captured").summary,
            "Charged $20.00 CAD: both people confirmed.",
        )
        self.assertEqual(
            set(Event.objects.filter(quest=self.quest, type="reward_transferred").values_list("summary", flat=True)),
            {"$16.00 CAD sent to Runbo.", "$4.00 CAD sent to Adarsh."},
        )
        self.client.force_login(self.rayan)
        quest = self.client.get(f"/api/quests/{self.quest.pk}").json()
        self.assertEqual(
            [share["label"] for share in quest["payment"]["shares"]],
            ["Helper share: $16.00 CAD · sent", "Scout share: $4.00 CAD · sent"],
        )
        self.assertEqual(quest["payment"]["label"], "")
        receipt = self.client.get(f"/api/quests/{self.quest.pk}/receipt").json()
        self.assertEqual(receipt["reward"]["label"], "$20.00 CAD")
        self.assertEqual(receipt["reward"]["message"], "$16.00 CAD Helper / $4.00 CAD Scout.")
        self.assertClean(receipt["summary"]["text"])
        self.assertTrue(receipt["reward"]["simulated"])  # the flag stays: only the words go

    def test_waiting_shares_and_the_claim_email(self) -> None:
        complete(self, self.token)
        waiting = Event.objects.filter(quest=self.quest, type="reward_unclaimed").order_by("summary")
        self.assertEqual(
            [e.summary for e in waiting],
            [
                "Adarsh's $4.00 CAD is waiting until they connect Stripe in the app.",
                "Runbo's $16.00 CAD is waiting until they connect Stripe from their link.",
            ],
        )
        _, _, body = self.mail.call_args.args
        self.assertIn("Your $16.00 CAD share is waiting. Claim it here:\n", body)
        self.assertClean(body)
        self.client.force_login(self.adarsh)
        self.assertEqual(self.client.get("/api/me/payouts").json()["label"], "")

    def test_cancelling_releases_the_hold_in_plain_words(self) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            lifecycle.cancel(Quest.objects.get(pk=self.quest.pk), actor="Rayan")
        self.assertEqual(
            Event.objects.get(quest=self.quest, type="payment_released").summary,
            "Card hold of $20.00 CAD released: the quest was cancelled. Nothing was charged.",
        )

    def test_simulated_shares_say_on_its_way_without_stripe(self) -> None:
        with override_settings(STRIPE_SECRET_KEY=""):
            row = payouts.LedgerEntry(recipient_role="HELPER", amount_cents=1600, currency="CAD", status="ALLOCATED")
            self.assertEqual(payouts.share_view(row)["label"], "Helper share: $16.00 CAD · on its way")


@override_settings(**OFF)
class LabelsOffMessageTests(LabelsOff):
    def setUp(self) -> None:
        build_world(self)
        Route.objects.filter(pk=self.route.pk).update(helper_contact=self.runbo, vouch="fits")
        self.route = Route.objects.select_related("quest__requester", "scout", "helper_contact").get(pk=self.route.pk)

    def test_texts_and_emails_name_the_share_without_test_mode(self) -> None:
        until = timezone.now() + timedelta(hours=48)
        scout_mail = emails.scout_email(self.quest, self.adarsh, "https://x/s/t", until)
        helper_mail = emails.helper_invite(self.route, "https://x/h/t", until)
        for text in (scout_mail.text, helper_mail.text):
            self.assertClean(text)
        self.assertIn("Your share: $4.00 CAD\n", scout_mail.text)
        self.assertIn("Your share: $16.00 CAD\n", helper_mail.text)
        scout_text = emails.scout_sms(self.quest, "L")
        helper_text = emails.helper_sms(self.route, "L")
        self.assertIn(" $4.00 CAD for you. Pick someone", scout_text)
        self.assertIn(" $16.00 CAD for you. Details", helper_text)
        for text in (scout_text, helper_text):
            self.assertClean(text)

    def test_the_summary_prompt_and_its_check(self) -> None:
        prompt, _ = llm.load_prompt.__wrapped__("outcome_summary")
        self.assertNotIn('say "test mode"', prompt)
        self.assertIn("Don't say whether it is test money.", prompt)
        self.assertFalse(_labels_kept("Rayan asked; $16.00 CAD goes to Runbo (Stripe test mode)."))
        self.assertTrue(_labels_kept("Rayan asked; $16.00 CAD goes to Runbo."))
        with override_settings(TEST_MODE_LABELS=True):
            self.assertIn('say "test mode" with it.', llm.load_prompt.__wrapped__("outcome_summary")[0])
            self.assertTrue(_labels_kept("$16.00 CAD goes to Runbo (Stripe test mode)."))


@override_settings(**STRIPE, **OFF)
class LabelsOffHoldTests(LabelsOff):
    # The card-flow setup and helpers, without re-running that class's own tests here.
    setUp = test_payments.HoldBeforeDispatchTests.setUp
    run_quest = test_payments.HoldBeforeDispatchTests.run_quest
    payment = test_payments.HoldBeforeDispatchTests.payment

    def test_the_hold_and_the_card_request(self) -> None:
        refused = self.run_quest().json()["error"]["message"]
        self.assertEqual(
            refused, "Put a card down for the $20.00 CAD bounty first. It's charged only when the favor is done."
        )
        first = self.payment().json()
        self.assertEqual(first["label"], "")
        self.assertTrue(first["test_mode"])  # the flag stays: only the words go
        self.stripe.device_confirms(first["intent_id"])
        self.client.get(f"/api/quests/{self.quest.pk}/payment")
        self.assertEqual(
            Event.objects.get(quest=self.quest, type="payment_authorized").summary,
            "$20.00 CAD held on the Requester's card. It's charged only when the favor is done.",
        )
