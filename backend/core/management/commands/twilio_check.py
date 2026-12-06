"""Check the Twilio setup against the real account, buy a number, send one test text (SID-117).

    make twilio-check                     # balance, numbers the account owns, whether TWILIO_FROM is one of them
    make twilio-check BUY=437             # buy one SMS number in that area code (only if the account owns none)
    make twilio-check TO=+14165550101     # send one text through core.messaging and wait for Twilio's verdict

Nothing is bought or sent without BUY= or TO=. The recipient's number is masked in the output.
"""

from __future__ import annotations

import time

import httpx
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from contacts.identity import normalize_phone
from core.messaging import _twilio_auth, send_sms

API = "https://api.twilio.com/2010-04-01/Accounts"
FINAL = {"delivered", "undelivered", "failed", "canceled", "received"}
TEST_BODY = "OneAway: this is a test text from the server. Nothing to do."


def mask(number: str) -> str:
    return f"{number[:5]}…{number[-2:]}" if len(number) > 7 else "…"


class Command(BaseCommand):
    help = "Check the Twilio account, optionally buy an SMS number (--buy AREA) and send one test text (--to NUMBER)."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--buy", metavar="AREA", help="Buy one SMS-capable number in this area code, e.g. 437.")
        parser.add_argument("--country", default="CA", help="Country for --buy (default CA).")
        parser.add_argument("--to", metavar="NUMBER", help="Send one test text to this number.")
        parser.add_argument("--wait", type=int, default=60, help="Seconds to wait for the delivery verdict.")

    def handle(self, *args, buy=None, country="CA", to=None, wait=60, **options) -> None:
        self.auth = _twilio_auth()
        self.base = f"{API}/{settings.TWILIO_ACCOUNT_SID}"
        if not (settings.TWILIO_ACCOUNT_SID and self.auth):
            raise CommandError(
                "Set TWILIO_ACCOUNT_SID and an API key (TWILIO_API_KEY_SID/SECRET) or TWILIO_AUTH_TOKEN."
            )

        balance = self._get("/Balance.json")
        self.stdout.write(f"balance: {balance.get('balance')} {balance.get('currency')}")
        owned = [n for n in self._get("/IncomingPhoneNumbers.json").get("incoming_phone_numbers", [])]
        sms_numbers = [n["phone_number"] for n in owned if n.get("capabilities", {}).get("sms")]
        self.stdout.write(f"numbers that can text: {', '.join(sms_numbers) or 'none'}")

        if buy:
            if sms_numbers:
                self.stdout.write(f"not buying: the account already owns {sms_numbers[0]}")
            else:
                sms_numbers = [self._buy(country, buy)]

        sender = settings.TWILIO_FROM
        if not sender:
            hint = f" Set TWILIO_FROM={sms_numbers[0]} in .env." if sms_numbers else " The account owns no number yet."
            self.stdout.write(f"TWILIO_FROM is empty, so the app sends no texts.{hint}")
        elif sender not in sms_numbers:
            self.stdout.write(f"TWILIO_FROM {sender} is not a texting number this account owns.")
        else:
            reach = (
                "any number"
                if "*" in settings.TWILIO_VERIFIED_NUMBERS
                else (f"{len(settings.TWILIO_VERIFIED_NUMBERS)} listed number(s) (TWILIO_VERIFIED_NUMBERS)")
            )
            self.stdout.write(f"TWILIO_FROM {sender} is ready; texts go to {reach}.")

        if to:
            self._send(to, wait)

    def _get(self, path: str) -> dict:
        try:
            response = httpx.get(self.base + path, auth=self.auth, timeout=20)
        except httpx.HTTPError as exc:
            raise CommandError(f"Twilio unreachable: {type(exc).__name__}") from exc
        if response.status_code >= 400:
            raise CommandError(f"Twilio refused {path}: HTTP {response.status_code} {_twilio_error(response)}")
        return response.json()

    def _buy(self, country: str, area: str) -> str:
        found = self._get(f"/AvailablePhoneNumbers/{country}/Local.json?AreaCode={area}&SmsEnabled=true&PageSize=1")
        candidates = found.get("available_phone_numbers", [])
        if not candidates:
            raise CommandError(f"No SMS number free in area code {area} ({country}). Try another area code.")
        number = candidates[0]["phone_number"]
        response = httpx.post(
            self.base + "/IncomingPhoneNumbers.json",
            auth=self.auth,
            data={"PhoneNumber": number, "FriendlyName": "OneAway"},
            timeout=30,
        )
        if response.status_code >= 400:
            raise CommandError(f"Twilio would not sell {number}: HTTP {response.status_code} {_twilio_error(response)}")
        self.stdout.write(f"bought {number}. Set TWILIO_FROM={number} in .env.")
        return number

    def _send(self, to: str, wait: int) -> None:
        number = normalize_phone(to) or ""
        result = send_sms(to, TEST_BODY)
        if not result.sent:
            raise CommandError(f"Test text to {mask(number)} not sent: {result.reason}")
        self.stdout.write(f"sent {result.provider_id} to {mask(number)}; waiting up to {wait} s for delivery")
        deadline = time.monotonic() + wait
        status, code = "queued", None
        while time.monotonic() < deadline:
            message = self._get(f"/Messages/{result.provider_id}.json")
            status, code = message.get("status"), message.get("error_code")
            if status in FINAL:
                break
            time.sleep(2)
        if status == "sent":  # handed to the carrier; some carriers never report delivery
            self.stdout.write(f"sent to {mask(number)}; the carrier has not confirmed delivery yet")
            return
        if status != "delivered":
            raise CommandError(
                f"Test text {status} (Twilio error {code}): https://www.twilio.com/docs/api/errors/{code}"
            )
        self.stdout.write(f"delivered to {mask(number)}")


def _twilio_error(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    return f"(code {body.get('code')}: {str(body.get('message', ''))[:120]})"
