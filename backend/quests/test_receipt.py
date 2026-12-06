from datetime import timedelta
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone
from pydantic_ai.models.test import TestModel

from questmaster.llm import use_model
from quests import checkin, helper, lifecycle, receipt, scout
from quests.access import viewer_token
from quests.models import Completion, Event, Quest, Route
from quests.test_guards import assert_no_contact_details, complete, contact_strings
from quests.test_helper import QUIET, accept, build_world, pick


@override_settings(**QUIET)
class ReceiptTests(TestCase):
    """SID-101: the real path, the evidence, the outcome and the split, and nothing the Requester may not see."""

    def setUp(self) -> None:
        build_world(self)
        self.client.force_login(self.rayan)

    def receipt(self) -> dict:
        response = self.client.get(f"/api/quests/{self.quest.pk}/receipt")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_completed_quest_shows_path_vouch_evidence_and_split(self) -> None:
        complete(self, pick(self, self.runbo))
        body = self.receipt()
        path = body["path"]
        self.assertEqual(
            (path["requester"]["display_name"], path["scout"]["display_name"], path["helper"]["display_name"]),
            ("Rayan", "Adarsh", "Runbo Li"),
        )
        self.assertEqual((path["helper"]["title"], path["helper"]["choice"]), ("CEO", "SUGGESTED"))
        self.assertEqual((path["reroutes"], path["note"]), (0, None))
        self.assertEqual(body["vouch"], {"text": "Runbo Li fits", "by_stand_in": False})
        self.assertEqual((body["outcome"]["status"], body["outcome"]["label"]), ("COMPLETED", "Completed"))
        self.assertIsNotNone(body["outcome"]["seconds_to_end"])
        evidence = body["evidence"]
        self.assertEqual(evidence["checkin_method"], "PIN")
        self.assertTrue(
            evidence["checked_in_at"] and evidence["requester_confirmed_at"] and evidence["helper_confirmed_at"]
        )
        reward = body["reward"]
        self.assertEqual((reward["allocated"], reward["simulated"]), (True, True))
        self.assertEqual(reward["message"], "$16.00 CAD Helper / $4.00 CAD Scout (simulated).")
        self.assertEqual([(s["role"], s["amount_cents"]) for s in reward["shares"]], [("HELPER", 1600), ("SCOUT", 400)])
        self.assertFalse(body["stand_in_used"])
        secrets = contact_strings(self.runbo, self.priya) | {"adarsh@example.com", "https://example.com/runbo"}
        assert_no_contact_details(self, body, secrets, "receipt")

    def test_before_the_helper_answers_they_are_named_but_the_vouch_waits(self) -> None:
        self.assertIsNone(self.receipt()["path"]["helper"])  # nobody asked yet
        pick(self, self.runbo)
        body = self.receipt()
        self.assertEqual(body["outcome"]["label"], "In progress")
        helper = body["path"]["helper"]
        self.assertEqual((helper["display_name"], helper["title"], helper["accepted"]), ("Runbo Li", "CEO", False))
        self.assertIsNone(body["vouch"])
        self.assertTrue(body["summary"]["text"].startswith("Rayan asked and Adarsh vouched for Runbo. Waiting for"))
        assert_no_contact_details(self, body, contact_strings(self.runbo, self.priya), "receipt before accept")
        self.assertFalse(body["reward"]["allocated"])
        self.assertIn("Released only when both people confirm: $16.00 CAD to the Helper", body["reward"]["message"])

    def test_cancelled_quest_says_no_reward_was_paid(self) -> None:
        accept(pick(self, self.runbo))
        lifecycle.cancel(Quest.objects.get(pk=self.quest.pk), actor="Rayan")
        body = self.receipt()
        self.assertEqual(body["outcome"]["label"], "Cancelled")
        self.assertEqual(body["reward"]["message"], "No reward went out: the quest was cancelled.")
        self.assertEqual(body["reward"]["shares"], [])
        self.assertTrue(body["summary"]["text"].startswith("Rayan cancelled this quest."))

    def test_reroute_is_noted_and_a_helper_who_backed_out_is_not_shown(self) -> None:
        token = pick(self, self.runbo)
        helper.accept_helper(token, actor_kind="STAND_IN")
        helper.decline_helper(token)  # the real Helper says no after the stand-in's yes
        self.assertIsNone(self.receipt()["path"]["helper"])
        scout.decline(Route.objects.get(pk=self.route.pk), reason="no_fit")
        body = self.receipt()
        self.assertEqual((body["path"]["reroutes"], body["path"]["note"]), (1, "After 1 reroute."))
        self.assertEqual(body["path"]["scout"]["display_name"], "Jimmy")

    def test_free_quest_shows_free_not_zero_dollars(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(reward_type="FREE", reward_cents=0)
        reward = self.receipt()["reward"]
        self.assertEqual((reward["type"], reward["label"]), ("FREE", "Free"))
        self.assertNotIn("$", str(reward))

    def test_only_the_requester_or_a_viewer_token_can_read_it(self) -> None:
        self.client.force_login(self.jimmy)
        self.assertEqual(self.client.get(f"/api/quests/{self.quest.pk}/receipt").status_code, 403)
        self.client.logout()
        token = viewer_token(self.quest)
        self.assertEqual(self.client.get(f"/api/quests/{self.quest.pk}/receipt?token={token}").status_code, 200)


@override_settings(**QUIET, STAND_IN_DEMO=True)
class ReceiptStandInTests(TestCase):
    """SID-99 on the receipt: every stand-in step is marked, and a takeover shows the person."""

    def setUp(self) -> None:
        build_world(self, stand_in_enabled=True)

    def stand_in_vouch(self) -> str:
        result = scout.vouch(
            self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits", actor_kind="STAND_IN"
        )
        scout.forward(self.route, channel="COPY", stand_in=True)
        return result["helper_link"].rsplit("/", 1)[-1]

    def test_stand_in_steps_are_badged_and_the_summary_says_so(self) -> None:
        token = self.stand_in_vouch()
        helper.accept_helper(token, actor_kind="STAND_IN")
        checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
        checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
        checkin.helper_confirm(token, done=True)
        body = receipt.build(Quest.objects.get(pk=self.quest.pk))
        scout_step, helper_step = body["path"]["scout"], body["path"]["helper"]
        self.assertTrue(scout_step["by_stand_in"] and body["vouch"]["by_stand_in"] and body["stand_in_used"])
        # The Helper showed up (check-in and confirm are theirs), so the stand-in's yes was taken over.
        self.assertEqual((helper_step["by_stand_in"], helper_step["stand_in_answered_first"]), (False, True))
        self.assertIn("An AI stand-in answered for the Scout, Adarsh.", body["summary"]["text"])
        self.assertIn("An AI stand-in answered for the Helper first", body["summary"]["text"])
        # No share for the step a stand-in handled: the Helper earns theirs, the Scout's isn't given.
        reward = body["reward"]
        self.assertEqual(
            {s["role"]: s["status"] for s in reward["shares"]}, {"HELPER": "ALLOCATED", "SCOUT": "WITHHELD"}
        )
        self.assertEqual(
            reward["message"],
            "$16.00 CAD Helper (simulated). The Scout's $4.00 CAD isn't given or charged: "
            "an AI stand-in answered for them.",
        )
        self.assertIn("not given, an AI stand-in answered", reward["shares"][1]["label"])

    def test_takeover_shows_the_person_and_notes_the_stand_in_went_first(self) -> None:
        self.stand_in_vouch()
        token = scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo, truly")["helper_link"]
        accept(token.rsplit("/", 1)[-1])
        body = receipt.build(Quest.objects.get(pk=self.quest.pk))
        self.assertEqual(
            (body["path"]["scout"]["by_stand_in"], body["path"]["scout"]["stand_in_answered_first"]), (False, True)
        )
        self.assertEqual(body["vouch"], {"text": "Runbo, truly", "by_stand_in": False})
        self.assertFalse(body["stand_in_used"])


@override_settings(**QUIET)
class OutcomeSummaryTests(TestCase):
    """SID-102: one summary at completion, grounded in the record, template otherwise."""

    def setUp(self) -> None:
        build_world(self)
        self.token = pick(self, self.runbo)

    def stored(self) -> dict | None:
        return Completion.objects.get(quest=self.quest).outcome_summary

    def test_without_a_model_the_template_tells_the_story(self) -> None:
        complete(self, self.token)
        summary = self.stored()
        self.assertEqual(summary["source"], "template")
        self.assertTrue(
            summary["text"].startswith(
                "Rayan asked, Adarsh vouched for Runbo, and both confirmed it happened in 1 min."
            )
        )
        self.assertIn("$16.00 CAD Helper / $4.00 CAD Scout (simulated).", summary["text"])
        event = Event.objects.get(type="outcome_summary")
        self.assertEqual((event.actor_kind, event.summary), ("SYSTEM", summary["text"]))
        self.assertEqual(receipt.build(Quest.objects.get(pk=self.quest.pk))["summary"], summary)

    def test_a_grounded_model_summary_is_kept(self) -> None:
        text = "Rayan wanted a quick founder chat. Adarsh vouched for Runbo, they met, and both confirmed. $16 went to Runbo."
        with use_model(TestModel(custom_output_args={"summary": text})):
            complete(self, self.token)
        self.assertEqual(self.stored(), {"text": text, "source": "ai"})
        self.assertEqual(Event.objects.get(type="outcome_summary").actor_kind, "AI")

    def test_a_summary_with_an_invented_fact_falls_back(self) -> None:
        invented = "Rayan met Runbo at Soho House and agreed to invest $500000."
        with use_model(TestModel(custom_output_args={"summary": invented})):
            complete(self, self.token)
        summary = self.stored()
        self.assertEqual(summary["source"], "template")
        self.assertNotIn("Soho", summary["text"])
        self.assertTrue(Event.objects.filter(type="ai_fallback_used", data__reason="ungrounded").exists())

    def test_a_summary_that_hides_a_stand_in_falls_back(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(stand_in_enabled=True)
        Route.objects.filter(pk=self.route.pk).update(actor="STAND_IN")
        with use_model(TestModel(custom_output_args={"summary": "Rayan asked and Adarsh vouched for Runbo."})):
            complete(self, self.token)
        self.assertIn("An AI stand-in answered for the Scout", self.stored()["text"])

    def test_contact_details_never_reach_the_model_or_the_summary(self) -> None:
        with mock.patch("quests.receipt.with_fallback", wraps=receipt.with_fallback) as asked:
            complete(self, self.token)
        prompt = asked.call_args.args[1]
        for secret in ("runbo@example.com", "+14165550101", "adarsh@example.com", "example.com"):
            self.assertNotIn(secret, prompt)
        self.assertIn('"scout": "Adarsh"', prompt)  # first names only

    def test_written_once_and_never_for_an_unfinished_quest(self) -> None:
        self.assertIsNone(receipt.summarize(self.quest.pk))
        complete(self, self.token)
        first = self.stored()
        with use_model(TestModel(custom_output_args={"summary": "Rayan asked again."})):
            self.assertEqual(receipt.summarize(self.quest.pk), first)
        self.assertEqual(Event.objects.filter(type="outcome_summary").count(), 1)

    def test_a_summary_failure_never_fails_the_confirm(self) -> None:
        accept(self.token)
        checkin.checkin_with_pin(self.token, checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"])
        checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
        with (
            mock.patch("quests.receipt.summarize", side_effect=RuntimeError("boom")),
            self.assertLogs("quests.receipt", "ERROR"),
        ):
            result = checkin.helper_confirm(self.token, done=True)
        self.assertEqual(result["status"], "COMPLETED")
        body = receipt.build(Quest.objects.get(pk=self.quest.pk))
        self.assertEqual(body["summary"]["source"], "template")  # the receipt still has words


@override_settings(**QUIET)
class TimelineStaysOpenTests(TestCase):
    """The split, charge and summary land just after the last step; the timeline waits for them."""

    def setUp(self) -> None:
        build_world(self)
        complete(self, pick(self, self.runbo))
        self.url = f"/api/quests/{self.quest.pk}/events?token={viewer_token(self.quest)}"

    @override_settings(SSE_END_GRACE_SECONDS=8)
    def test_polling_isnt_done_until_the_log_has_been_quiet(self) -> None:
        self.assertFalse(self.client.get(self.url).json()["done"])
        Event.objects.filter(quest=self.quest).update(timestamp=timezone.now() - timedelta(seconds=9))
        self.assertTrue(self.client.get(self.url).json()["done"])
