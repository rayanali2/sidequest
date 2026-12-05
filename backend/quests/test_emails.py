from unittest import mock

from django.test import TestCase, override_settings

from accounts.models import RoutingConsent
from core.messaging import SendResult, send_email
from quests import emails, scout
from quests.models import Event, Invite, Quest, Route
from quests.test_helper import QUIET, build_world
from quests.tokens import mint_invite

LINK = "https://oneaway.example/s/abc"


@override_settings(**QUIET)
class EmailTemplateTests(TestCase):
    """SID-116: what the Scout and the Helper read, in text and HTML."""

    def setUp(self) -> None:
        build_world(self, ask="Intro to a <script>alert(1)</script> founder")
        self.route.refresh_from_db()

    def test_scout_email_has_the_ask_the_labeled_share_and_the_real_expiry(self) -> None:
        invite, _ = mint_invite(self.route, Invite.Role.SCOUT)
        email = emails.scout_email(self.quest, self.rythm, LINK, invite.expires_at)
        self.assertEqual(email.subject, "Rayan needs a quick favor. Can you help?")
        self.assertIn("Your share: $4.00 CAD (Stripe test mode, not real money)", email.text)
        self.assertIn(LINK, email.text)
        self.assertIn(emails._until(invite.expires_at), email.text)
        self.assertIn("Stan HQ", email.text)
        self.assertNotIn("<script>", email.html)  # user-written text is escaped
        self.assertIn("&lt;script&gt;", email.html)

    def test_helper_invite_names_the_scout_only_with_consent(self) -> None:
        Route.objects.filter(pk=self.route.pk).update(
            helper_contact=self.runbo, vouch="Runbo <b>built</b> two startups"
        )
        route = Route.objects.select_related("quest__requester", "scout", "helper_contact").get(pk=self.route.pk)
        invite, _ = mint_invite(route, Invite.Role.HELPER)
        quiet = emails.helper_invite(route, LINK, invite.expires_at)
        self.assertEqual(quiet.subject, "A friend of Rayan referred you for Rayan's request")
        self.assertNotIn("Rythm", quiet.text + quiet.html)
        self.assertIn('"Runbo <b>built</b> two startups"', quiet.text)
        self.assertNotIn("<b>built</b>", quiet.html)
        self.assertIn("Your share: $16.00 CAD (Stripe test mode, not real money)", quiet.text)
        self.assertIn("Don't contact me again", quiet.text)
        for secret in ("rythm@example.com", "rayan@example.com", "+14165550101"):
            self.assertNotIn(secret, quiet.text + quiet.html)
        RoutingConsent.objects.filter(scout=self.rythm).update(mention_allowed=True)
        named = emails.helper_invite(route, LINK, invite.expires_at, stand_in=True)
        self.assertEqual(named.subject, "Rythm Panchal (a friend of Rayan) referred you for Rayan's request")
        self.assertIn("Sent by an AI stand-in for Rythm.", named.text)

    def test_free_quest_mentions_no_money(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(reward_type="FREE", reward_cents=0)
        quest = Quest.objects.get(pk=self.quest.pk)
        invite, _ = mint_invite(self.route, Invite.Role.SCOUT)
        self.assertNotIn("$", emails.scout_email(quest, self.rythm, LINK, invite.expires_at).text)

    def test_failed_helper_send_is_recorded_and_falls_back_to_the_link(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        failed = SendResult(False, "EMAIL", reason="http_500")
        with (
            mock.patch("quests.scout.send_email", return_value=failed),
            mock.patch("quests.scout.send_sms", return_value=SendResult(False, "SMS", reason="not_configured")),
        ):
            result = scout.forward(self.route, channel="SEND_FOR_ME")
        self.assertEqual(result["status"], "NOT_SENT")
        event = Event.objects.get(type="send_failed")
        self.assertEqual(event.data["reason"], "not_configured")
        self.assertNotIn("runbo@example.com", event.summary + str(event.data))


@override_settings(RESEND_API_KEY="re_test", RESEND_FROM="OneAway <hi@oneaway.example>")
class ResendIdempotencyTests(TestCase):
    def test_the_idempotency_key_reaches_resend(self) -> None:
        response = mock.Mock(status_code=200)
        response.json.return_value = {"id": "email_123"}
        with mock.patch("core.messaging.httpx.post", return_value=response) as post:
            result = send_email("a@example.org", "Hi", "Text", "<p>Text</p>", idempotency_key="helper-invite:7")
        self.assertEqual((result.sent, result.provider_id), (True, "email_123"))
        self.assertEqual(post.call_args.kwargs["headers"]["Idempotency-Key"], "helper-invite:7")
        self.assertEqual(post.call_args.kwargs["json"]["html"], "<p>Text</p>")
