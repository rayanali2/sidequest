from datetime import timedelta
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone

from accounts.models import RoutingConsent, User
from accounts.serializers import PublicUserSerializer
from core.messaging import SendResult, deliver, send_sms, sms_allowed
from quests import emails, scout
from quests.dispatch import move_to_next_scout
from quests.models import Event, Invite, Quest, Route
from quests.test_helper import QUIET, build_world

TWILIO = {
    "TWILIO_ACCOUNT_SID": "AC_test",
    "TWILIO_AUTH_TOKEN": "token",
    "TWILIO_FROM": "+15005550006",
    "TWILIO_VERIFIED_NUMBERS": {"+14165550101"},
}
SMS_OK = SendResult(True, "SMS", provider_id="SM123")
EMAIL_OK = SendResult(True, "EMAIL", provider_id="em_1")


def twilio_response(status: int, body: dict) -> mock.Mock:
    response = mock.Mock(status_code=status)
    response.json.return_value = body
    return response


@override_settings(**TWILIO)
class SendSmsTests(TestCase):
    """SID-117: only to numbers the trial account can reach, normalized, with honest failure reasons."""

    def test_number_is_normalized_and_sent(self) -> None:
        with mock.patch("core.messaging.httpx.post", return_value=twilio_response(201, {"sid": "SM1"})) as post:
            result = send_sms("(416) 555-0101", "hello")
        self.assertEqual((result.sent, result.channel, result.provider_id), (True, "SMS", "SM1"))
        self.assertEqual(post.call_args.kwargs["data"], {"From": "+15005550006", "To": "+14165550101", "Body": "hello"})

    def test_unverified_number_never_reaches_twilio(self) -> None:
        with mock.patch("core.messaging.httpx.post") as post:
            result = send_sms("+14165550199", "hello")
        self.assertEqual((result.sent, result.reason), (False, "unverified"))
        post.assert_not_called()
        self.assertFalse(sms_allowed("+14165550199"))

    def test_twilios_own_unverified_error_is_named(self) -> None:
        refused = twilio_response(400, {"code": 21608, "message": "The number is unverified."})
        with (
            override_settings(TWILIO_VERIFIED_NUMBERS={"*"}),
            mock.patch("core.messaging.httpx.post", return_value=refused),
            self.assertLogs("core.messaging", "WARNING"),
        ):
            self.assertEqual(send_sms("+14165550199", "hello").reason, "unverified")

    def test_bad_number_and_unconfigured(self) -> None:
        self.assertEqual(send_sms("12", "x").reason, "bad_number")
        self.assertEqual(send_sms("", "x").reason, "no_number")
        with override_settings(TWILIO_AUTH_TOKEN=""):
            self.assertEqual(send_sms("+14165550101", "x").reason, "not_configured")
        with override_settings(TWILIO_AUTH_TOKEN="", TWILIO_API_KEY_SID="SK_test"):  # half a key is no key
            self.assertEqual(send_sms("+14165550101", "x").reason, "not_configured")

    def test_auth_token_signs_by_default(self) -> None:
        with mock.patch("core.messaging.httpx.post", return_value=twilio_response(201, {"sid": "SM1"})) as post:
            send_sms("+14165550101", "hello")
        self.assertEqual(post.call_args.kwargs["auth"], ("AC_test", "token"))

    def test_api_key_signs_instead_of_auth_token(self) -> None:
        with (
            override_settings(TWILIO_AUTH_TOKEN="", TWILIO_API_KEY_SID="SK_test", TWILIO_API_KEY_SECRET="secret"),
            mock.patch("core.messaging.httpx.post", return_value=twilio_response(201, {"sid": "SM2"})) as post,
        ):
            self.assertTrue(send_sms("+14165550101", "hello").sent)
        self.assertEqual(post.call_args.kwargs["auth"], ("SK_test", "secret"))
        self.assertIn("/Accounts/AC_test/Messages.json", post.call_args.args[0])

    def test_deliver_texts_first_then_falls_back_to_email(self) -> None:
        common = {"sms_text": "t", "email_to": "a@example.org", "subject": "s", "text": "b", "html": None,
                  "idempotency_key": "k"}  # fmt: skip
        with (
            mock.patch("core.messaging.send_sms", return_value=SMS_OK) as sms,
            mock.patch("core.messaging.send_email", return_value=EMAIL_OK) as email,
        ):
            result, attempts = deliver(phone="+14165550101", **common)
            self.assertEqual((result.channel, attempts), ("SMS", [{"channel": "SMS", "reason": None}]))
            email.assert_not_called()  # one message per person
            sms.return_value = SendResult(False, "SMS", reason="network_error")
            result, attempts = deliver(phone="+14165550101", **common)
            self.assertEqual(result.channel, "EMAIL")
            self.assertEqual([a["channel"] for a in attempts], ["SMS", "EMAIL"])
            sms.reset_mock()
            result, attempts = deliver(phone="+14165550199", **common)  # unverified: straight to email
            sms.assert_not_called()
            self.assertEqual((result.channel, len(attempts)), ("EMAIL", 1))


@override_settings(**QUIET, **TWILIO)
class SmsInTheLoopTests(TestCase):
    def setUp(self) -> None:
        build_world(self)  # Runbo's phone is +14165550101 (verified above)

    def test_helper_invite_goes_by_text_with_the_referral_wording(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        with (
            mock.patch("core.messaging.send_sms", return_value=SMS_OK) as sms,
            mock.patch("core.messaging.send_email") as email,
        ):
            self.assertEqual(scout.forward(self.route, channel="SEND_FOR_ME")["status"], "FORWARDED")
            again = scout.forward(self.route, channel="SEND_FOR_ME")  # double tap
        self.assertEqual(again["status"], "FORWARDED")
        self.assertEqual(sms.call_count, 1)
        email.assert_not_called()
        to, text = sms.call_args.args
        self.assertEqual(to, "+14165550101")
        self.assertTrue(text.startswith("A friend of Rayan referred you for Rayan's request: "))
        self.assertIn("$16.00 CAD for you (Stripe test mode).", text)
        self.assertRegex(text, r"Details, accept or opt out: http\S+/h/\S+$")  # the link is last and whole
        self.assertNotIn("Adarsh", text)  # mention_allowed is off
        self.assertLess(len(text), 320 - len("Sent from your Twilio trial account - "))
        sent = Event.objects.get(type="invite_sent")
        self.assertEqual(
            (sent.data["sent_by"], sent.data["message_id"], sent.data["vouch"]), ("SMS", "SM123", "Runbo fits")
        )
        self.assertEqual(Invite.objects.get(role="HELPER", channel="SMS").contact_id, self.runbo.pk)
        self.assertNotIn("+14165550101", str(sent.data) + sent.summary)

    def test_stand_in_text_says_so_and_names_the_scout_only_with_consent(self) -> None:
        Route.objects.filter(pk=self.route.pk).update(helper_contact=self.runbo, vouch="fits")
        route = Route.objects.select_related("quest__requester", "scout", "helper_contact").get(pk=self.route.pk)
        self.assertTrue(emails.helper_sms(route, "L", stand_in=True).startswith("AI stand-in for a friend of Rayan: "))
        RoutingConsent.objects.filter(scout=self.adarsh).update(mention_allowed=True)
        named = emails.helper_sms(route, "L", stand_in=True)
        self.assertTrue(named.startswith("AI stand-in for Adarsh: Adarsh (a friend of Rayan) referred you"))

    def test_the_ask_ends_with_one_stop_whether_or_not_it_had_one(self) -> None:
        Route.objects.filter(pk=self.route.pk).update(helper_contact=self.runbo, vouch="fits")
        for ask, shown in [
            ("A 5-minute intro chat, at Stan HQ today.", "at Stan HQ today. "),
            ("A 5-minute intro chat, at Stan HQ today", "at Stan HQ today. "),
            ("Who knows a founder?", "a founder? "),
        ]:
            Quest.objects.filter(pk=self.quest.pk).update(ask=ask, structured=None)
            route = Route.objects.select_related("quest__requester", "scout", "helper_contact").get(pk=self.route.pk)
            for text in (emails.scout_sms(route.quest, "L"), emails.helper_sms(route, "L")):
                self.assertIn(shown, text)
                self.assertNotRegex(text, r"[.?!]\.")

    def test_a_long_ask_is_cut_but_the_link_never_is(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(ask="word " * 100, structured=None)
        quest = Quest.objects.select_related("requester").get(pk=self.quest.pk)
        link = "https://oneaway.example/s/" + "x" * 32
        text = emails.scout_sms(quest, link)
        self.assertTrue(text.endswith(link))
        self.assertLess(len(text), 260)

    def test_scout_link_is_texted_when_the_scout_gave_a_verified_number(self) -> None:
        User.objects.filter(pk=self.jimmy.pk).update(phone="+14165550101")
        with mock.patch("core.messaging.send_sms", return_value=SMS_OK) as sms:
            move_to_next_scout(Quest.objects.get(pk=self.quest.pk), reason="Trying someone else.", declined=True)
        self.assertEqual(sms.call_args.args[0], "+14165550101")
        self.assertIn("Rayan needs a quick favor: ", sms.call_args.args[1])
        dispatched = Event.objects.filter(type="dispatched").order_by("-id").first()
        self.assertEqual((dispatched.data["channel"], dispatched.summary), ("SMS", "Sent to Jimmy by text."))

    def test_send_for_me_again_after_a_minute_sends_again(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        with mock.patch("core.messaging.send_sms", return_value=SMS_OK) as sms:
            scout.forward(self.route, channel="SEND_FOR_ME")
            Invite.objects.filter(role="HELPER").update(created_at=timezone.now() - timedelta(minutes=2))
            scout.forward(self.route, channel="SEND_FOR_ME")
        self.assertEqual(sms.call_count, 2)


class MyPhoneTests(TestCase):
    def test_phone_is_normalized_validated_and_private(self) -> None:
        user = User.objects.create(username="adarsh", display_name="Adarsh")
        self.client.force_login(user)
        saved = self.client.patch("/api/me", {"phone": "416-555-0101"}, content_type="application/json")
        self.assertEqual(saved.json()["phone"], "+14165550101")
        bad = self.client.patch("/api/me", {"phone": "12345"}, content_type="application/json")
        self.assertEqual(bad.status_code, 400)
        user.refresh_from_db()
        self.assertNotIn("phone", PublicUserSerializer(user).data)  # friends never see it
        cleared = self.client.patch("/api/me", {"phone": ""}, content_type="application/json")
        self.assertEqual(cleared.json()["phone"], "")
