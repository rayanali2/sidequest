from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings

TWILIO = {
    "TWILIO_ACCOUNT_SID": "AC_test",
    "TWILIO_API_KEY_SID": "SK_test",
    "TWILIO_API_KEY_SECRET": "secret",
    "TWILIO_AUTH_TOKEN": "",
    "TWILIO_FROM": "",
    "TWILIO_VERIFIED_NUMBERS": {"*"},
}
OWNED = {"incoming_phone_numbers": [{"phone_number": "+14375550100", "capabilities": {"sms": True}}]}
NONE_OWNED = {"incoming_phone_numbers": []}
BALANCE = {"balance": "20.00", "currency": "USD"}


def reply(status: int, body: dict) -> mock.Mock:
    response = mock.Mock(status_code=status)
    response.json.return_value = body
    return response


def fake_get(owned: dict, messages: list[dict] | None = None):
    messages = list(messages or [])

    def get(url: str, **kwargs):
        if url.endswith("/Balance.json"):
            return reply(200, BALANCE)
        if url.endswith("/IncomingPhoneNumbers.json"):
            return reply(200, owned)
        if "/AvailablePhoneNumbers/CA/Local.json?AreaCode=437" in url:
            return reply(200, {"available_phone_numbers": [{"phone_number": "+14375550199"}]})
        if "/Messages/" in url:
            return reply(200, messages.pop(0))
        raise AssertionError(url)

    return get


def run(**options) -> str:
    out = StringIO()
    call_command("twilio_check", stdout=out, wait=5, **options)
    return out.getvalue()


@override_settings(**TWILIO)
class TwilioCheckTests(SimpleTestCase):
    """SID-117: the live Twilio check reports, buys only when asked and owned nothing, and waits for delivery."""

    def test_report_only_buys_and_sends_nothing(self) -> None:
        with mock.patch("httpx.get", side_effect=fake_get(NONE_OWNED)), mock.patch("httpx.post") as post:
            out = run()
        post.assert_not_called()
        self.assertIn("balance: 20.00 USD", out)
        self.assertIn("numbers that can text: none", out)
        self.assertIn("The account owns no number yet.", out)

    def test_buy_takes_the_first_free_number_in_the_area_code(self) -> None:
        with (
            mock.patch("httpx.get", side_effect=fake_get(NONE_OWNED)),
            mock.patch("httpx.post", return_value=reply(201, {"phone_number": "+14375550199"})) as post,
        ):
            out = run(buy="437")
        self.assertEqual(post.call_args.kwargs["data"], {"PhoneNumber": "+14375550199", "FriendlyName": "OneAway"})
        self.assertIn("Set TWILIO_FROM=+14375550199", out)

    def test_buy_is_skipped_when_the_account_already_owns_a_number(self) -> None:
        with mock.patch("httpx.get", side_effect=fake_get(OWNED)), mock.patch("httpx.post") as post:
            out = run(buy="437")
        post.assert_not_called()
        self.assertIn("not buying: the account already owns +14375550100", out)

    @override_settings(TWILIO_FROM="+14375550100")
    def test_test_text_waits_for_delivered_and_masks_the_recipient(self) -> None:
        with (
            mock.patch("httpx.get", side_effect=fake_get(OWNED, [{"status": "sent"}, {"status": "delivered"}])),
            mock.patch("core.messaging.httpx.post", return_value=reply(201, {"sid": "SM1"})) as post,
            mock.patch("time.sleep"),
        ):
            out = run(to="416 555 0101")
        self.assertEqual(post.call_args.kwargs["data"]["To"], "+14165550101")
        self.assertIn("TWILIO_FROM +14375550100 is ready; texts go to any number.", out)
        self.assertIn("delivered to +1416…01", out)
        self.assertNotIn("5550101", out)

    @override_settings(TWILIO_FROM="+14375550100")
    def test_undelivered_text_fails_with_twilios_error_code(self) -> None:
        with (
            mock.patch("httpx.get", side_effect=fake_get(OWNED, [{"status": "undelivered", "error_code": 30007}])),
            mock.patch("core.messaging.httpx.post", return_value=reply(201, {"sid": "SM1"})),
        ):
            with self.assertRaisesMessage(CommandError, "undelivered (Twilio error 30007)"):
                run(to="+14165550101")

    def test_refused_key_is_an_error_not_a_report(self) -> None:
        with mock.patch("httpx.get", return_value=reply(401, {"code": 20003, "message": "Authenticate"})):
            with self.assertRaisesMessage(CommandError, "HTTP 401 (code 20003"):
                run()
