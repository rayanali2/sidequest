import hashlib
import hmac
import json
import os
import subprocess
import sys
import threading
import time
from copy import deepcopy
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock, skipUnless
from urllib.parse import parse_qs

from django.conf import settings
from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from config.settings import stripe_key_problem
from quests import checkin, lifecycle
from quests.models import Event, Quest, Route
from quests.state import transition
from quests.test_helper import QUIET, accept, build_world, pick
from rewards import payments
from rewards import stripe_gateway as gateway
from rewards.models import LedgerEntry, StripeEvent

STRIPE = {
    **QUIET,
    "STRIPE_SECRET_KEY": "sk_test_fake",
    "STRIPE_PUBLISHABLE_KEY": "pk_test_fake",
    "STRIPE_WEBHOOK_SECRET": "whsec_test_fake",
    "STRIPE_DEMO_CARD": "",
    "QUEST_RUN_INLINE": True,
}
PI_STATUSES_OPEN = {"requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"}


class FakeStripe:
    """In-memory stand-in for rewards.stripe_gateway: same functions, same failures, idempotency keys
    honored like Stripe (same key → same stored result, including a stored decline)."""

    NAMES = (
        "create_intent",
        "confirm_intent",
        "retrieve_intent",
        "capture_intent",
        "cancel_intent",
        "create_express_account",
        "create_demo_account",
        "retrieve_account",
        "onboarding_link",
        "create_transfer",
    )

    def __init__(self) -> None:
        self.intents: dict[str, dict] = {}
        self.accounts: dict[str, dict] = {}
        self.transfers: dict[str, dict] = {}
        self.calls: list[tuple[str, str]] = []
        self.results: dict[str, object] = {}
        self.down = False
        self.transfers_down = False
        self.count = 0
        self.lock = threading.RLock()

    def install(self, test) -> None:
        for name in self.NAMES:
            patcher = mock.patch(f"rewards.stripe_gateway.{name}", getattr(self, name))
            patcher.start()
            test.addCleanup(patcher.stop)

    def _keyed(self, name: str, key: str, work):
        with self.lock:
            self.calls.append((name, key))
            if self.down:
                raise gateway.Unavailable("Stripe is unavailable right now.")
            if key in self.results:
                stored = self.results[key]
                if isinstance(stored, Exception):
                    raise stored
                return deepcopy(stored)
            try:
                result = work()
            except gateway.StripeFailure as exc:
                self.results[key] = exc
                raise
            self.results[key] = deepcopy(result)
            return deepcopy(result)

    def _next(self, prefix: str) -> str:
        self.count += 1
        return f"{prefix}_test_{self.count}"

    def create_intent(self, *, amount_cents, currency, quest_id, description, idempotency_key):
        def work():
            intent_id = self._next("pi")
            self.intents[intent_id] = {
                "id": intent_id,
                "object": "payment_intent",
                "livemode": False,
                "status": "requires_payment_method",
                "amount": amount_cents,
                "currency": currency.lower(),
                "capture_method": "manual",
                "client_secret": f"{intent_id}_secret_abc",
                "metadata": {"quest_id": quest_id},
                "latest_charge": None,
                "last_payment_error": None,
                "cancellation_reason": None,
            }
            return self.intents[intent_id]

        return self._keyed("create", idempotency_key, work)

    def confirm_intent(self, intent_id, *, payment_method, idempotency_key):
        def work():
            intent = self.intents[intent_id]
            if intent["status"] not in {"requires_payment_method", "requires_confirmation"}:
                raise gateway.Conflict("unexpected state", code="payment_intent_unexpected_state")
            intent["latest_charge"] = self._next("ch")
            if payment_method == "pm_card_chargeDeclined":
                intent["status"] = "requires_payment_method"
                intent["last_payment_error"] = {"code": "card_declined", "message": "Your card was declined."}
                raise gateway.Declined("Your card was declined.", code="card_declined")
            intent["status"], intent["last_payment_error"] = "requires_capture", None
            return intent

        return self._keyed("confirm", idempotency_key, work)

    def retrieve_intent(self, intent_id):
        with self.lock:
            self.calls.append(("retrieve", intent_id))
            if self.down:
                raise gateway.Unavailable("Stripe is unavailable right now.")
            return deepcopy(self.intents[intent_id])

    def capture_intent(self, intent_id, *, idempotency_key, amount_cents=None):
        def work():
            intent = self.intents[intent_id]
            if intent["status"] != "requires_capture":
                raise gateway.Conflict("unexpected state", code="payment_intent_unexpected_state")
            intent["status"] = "succeeded"
            intent["amount_received"] = amount_cents if amount_cents is not None else intent["amount"]
            return intent

        return self._keyed("capture", idempotency_key, work)

    def cancel_intent(self, intent_id, *, idempotency_key):
        def work():
            intent = self.intents[intent_id]
            if intent["status"] not in PI_STATUSES_OPEN:
                raise gateway.Conflict("unexpected state", code="payment_intent_unexpected_state")
            intent["status"] = "canceled"
            return intent

        return self._keyed("cancel", idempotency_key, work)

    def _account(self, kind: str, ready: bool, metadata: dict, **extra) -> dict:
        account_id = self._next("acct")
        self.accounts[account_id] = {
            "id": account_id,
            "object": "account",
            "type": kind,
            "capabilities": {"transfers": "active" if ready else "inactive"},
            "details_submitted": ready,
            "payouts_enabled": ready,
            "metadata": metadata,
        } | extra
        return self.accounts[account_id]

    def create_express_account(self, *, idempotency_key, metadata):
        return self._keyed("account", idempotency_key, lambda: self._account("express", False, metadata))

    def create_demo_account(self, *, first_name, last_name, idempotency_key, metadata):
        names = {"individual": {"first_name": first_name, "last_name": last_name}}
        return self._keyed("demo_account", idempotency_key, lambda: self._account("custom", True, metadata, **names))

    def retrieve_account(self, account_id):
        with self.lock:
            self.calls.append(("retrieve_account", account_id))
            return deepcopy(self.accounts[account_id])

    def onboarding_link(self, account_id, *, refresh_url, return_url):
        with self.lock:
            self.calls.append(("link", account_id))
            return {"object": "account_link", "url": f"https://connect.stripe.com/setup/e/{account_id}/test"}

    def create_transfer(
        self, *, amount_cents, currency, destination, transfer_group, source_transaction, metadata, idempotency_key
    ):
        def work():
            if self.transfers_down:
                raise gateway.Unavailable("Stripe is unavailable right now.")
            if self.accounts[destination]["capabilities"]["transfers"] != "active":
                raise gateway.Refused("Stripe refused the request.", code="insufficient_capabilities_for_transfer")
            transfer = {
                "id": self._next("tr"),
                "object": "transfer",
                "amount": amount_cents,
                "currency": currency.lower(),
                "destination": destination,
                "transfer_group": transfer_group,
                "source_transaction": source_transaction,
                "metadata": metadata,
            }
            self.transfers[transfer["id"]] = transfer
            return transfer

        if self.transfers_down:  # transient: not stored under the key, like a network failure
            with self.lock:
                self.calls.append(("transfer", idempotency_key))
            raise gateway.Unavailable("Stripe is unavailable right now.")
        return self._keyed("transfer", idempotency_key, work)

    def finish_onboarding(self, account_id) -> None:
        self.accounts[account_id].update(
            capabilities={"transfers": "active"}, details_submitted=True, payouts_enabled=True
        )

    # What happens on the Requester's device or inside Stripe, outside our calls.
    def device_confirms(self, intent_id) -> None:
        self.intents[intent_id].update(
            status="requires_capture", latest_charge=self._next("ch"), last_payment_error=None
        )

    def hold_expires(self, intent_id) -> None:
        self.intents[intent_id].update(status="canceled", cancellation_reason="automatic")

    def pending(self, quest: Quest) -> str:
        """A PaymentIntent for `quest` waiting for the Requester's card."""
        intent = self.create_intent(
            amount_cents=quest.reward_cents,
            currency=quest.currency,
            quest_id=str(quest.pk),
            description="",
            idempotency_key=f"quest:{quest.pk}:pi",
        )
        Quest.objects.filter(pk=quest.pk).update(payment_intent_id=intent["id"], payment_status="REQUIRES_PAYMENT")
        return intent["id"]

    def held(self, quest: Quest) -> str:
        """A bounty already held for `quest` (as if the Requester's card went through before dispatch)."""
        intent_id = self.pending(quest)
        self.device_confirms(intent_id)
        Quest.objects.filter(pk=quest.pk).update(payment_status="AUTHORIZED")
        return intent_id

    def made(self, name: str) -> list[str]:
        return [key for call, key in self.calls if call == name]


def sign(payload: bytes, secret: str = "whsec_test_fake", at: int | None = None) -> str:
    at = at or int(time.time())
    digest = hmac.new(secret.encode(), f"{at}.".encode() + payload, hashlib.sha256).hexdigest()
    return f"t={at},v1={digest}"


def complete(t, token: str) -> None:
    """Accept, check in with the PIN, both confirm (after-commit work runs)."""
    accept(token)
    pin = checkin.issue_code(Quest.objects.get(pk=t.quest.pk))["pin"]
    checkin.checkin_with_pin(token, pin)
    checkin.confirm(t.quest.pk, role="REQUESTER", done=True, actor="Rayan")
    with t.captureOnCommitCallbacks(execute=True):
        checkin.helper_confirm(token, done=True)


class FakeStripeApi(BaseHTTPRequestHandler):
    """A local stand-in for api.stripe.com: canned answers per (method, path), every request recorded."""

    routes: dict[tuple[str, str], tuple[int, dict]] = {}
    seen: list[dict] = []

    def _answer(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        form = parse_qs(self.rfile.read(length).decode()) if length else {}
        path = self.path.split("?")[0]
        type(self).seen.append({"path": path, "headers": {k.lower(): v for k, v in self.headers.items()}, "form": form})
        missing = {"error": {"type": "invalid_request_error", "code": "resource_missing", "message": "No such object"}}
        status, payload = type(self).routes.get((self.command, path), (404, missing))
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = _answer

    def log_message(self, *args) -> None:
        pass


@override_settings(STRIPE_SECRET_KEY="sk_test_fake", STRIPE_TIMEOUT_S=5)
class GatewayHttpTests(TestCase):
    """The real Stripe SDK over HTTP: request shape, idempotency key, pinned API version, error mapping."""

    INTENT = {
        "id": "pi_123",
        "object": "payment_intent",
        "livemode": False,
        "status": "requires_payment_method",
        "client_secret": "pi_123_secret_x",
        "amount": 2000,
        "currency": "cad",
        "metadata": {"quest_id": "q1"},
    }

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeStripeApi)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self) -> None:
        FakeStripeApi.routes, FakeStripeApi.seen = {}, []
        self.enterContext(override_settings(STRIPE_API_BASE=f"http://127.0.0.1:{self.server.server_port}"))

    def test_stage_payout_account_sends_what_stripe_needs_to_enable_transfers(self) -> None:
        account = {"id": "acct_1", "object": "account", "livemode": False, "capabilities": {"transfers": "active"}}
        FakeStripeApi.routes[("POST", "/v1/accounts")] = (200, account)
        gateway.create_demo_account(first_name="Test", last_name="Helper", idempotency_key="k", metadata={})
        form = {key: values[0] for key, values in FakeStripeApi.seen[0]["form"].items()}
        # Missing either of these, the sandbox leaves the account `transfers: inactive` and refuses every
        # Transfer with insufficient_capabilities_for_transfer.
        self.assertTrue(form["business_profile[product_description]"])
        self.assertEqual(form["individual[relationship][title]"], "Owner")
        self.assertEqual((form["type"], form["capabilities[transfers][requested]"]), ("custom", "true"))

    def test_hold_request_is_manual_capture_keyed_and_version_pinned(self) -> None:
        FakeStripeApi.routes[("POST", "/v1/payment_intents")] = (200, self.INTENT)
        intent = gateway.create_intent(
            amount_cents=2000, currency="CAD", quest_id="q1", description="d", idempotency_key="quest:q1:pi"
        )
        self.assertEqual((intent["id"], intent["client_secret"]), ("pi_123", "pi_123_secret_x"))
        sent = FakeStripeApi.seen[0]
        self.assertEqual(sent["headers"]["idempotency-key"], "quest:q1:pi")
        self.assertEqual(sent["headers"]["stripe-version"], settings.STRIPE_API_VERSION)
        self.assertEqual(sent["headers"]["authorization"], "Bearer sk_test_fake")
        form = {key: values[0] for key, values in sent["form"].items()}
        self.assertEqual(
            {k: form[k] for k in ("amount", "currency", "capture_method", "allowed_payment_method_types[0]")},
            {
                "amount": "2000",
                "currency": "cad",
                "capture_method": "manual",
                "allowed_payment_method_types[0]": "card",
            },
        )
        self.assertEqual((form["metadata[quest_id]"], form["transfer_group"]), ("q1", "quest_q1"))

    def test_connect_requests_carry_the_transfer_ties_and_capabilities(self) -> None:
        FakeStripeApi.routes |= {
            ("POST", "/v1/accounts"): (200, {"id": "acct_1", "object": "account", "capabilities": {}}),
            ("POST", "/v1/transfers"): (200, {"id": "tr_1", "object": "transfer", "amount": 1600}),
        }
        gateway.create_express_account(idempotency_key="payout:abc:express", metadata={"app": "oneaway"})
        gateway.create_transfer(
            amount_cents=1600,
            currency="CAD",
            destination="acct_1",
            transfer_group="quest_q1",
            source_transaction="ch_1",
            metadata={"role": "HELPER"},
            idempotency_key="quest:q1:transfer:HELPER",
        )
        account, transfer = ({k: v[0] for k, v in seen["form"].items()} for seen in FakeStripeApi.seen)
        self.assertEqual(
            (account["type"], account["country"], account["capabilities[transfers][requested]"]),
            ("express", "CA", "true"),
        )
        self.assertEqual(
            {k: transfer[k] for k in ("amount", "currency", "destination", "source_transaction", "transfer_group")},
            {
                "amount": "1600",
                "currency": "cad",
                "destination": "acct_1",
                "source_transaction": "ch_1",
                "transfer_group": "quest_q1",
            },
        )
        self.assertEqual(FakeStripeApi.seen[1]["headers"]["idempotency-key"], "quest:q1:transfer:HELPER")

    def test_failures_map_to_declined_conflict_and_unavailable(self) -> None:
        declined = {"type": "card_error", "code": "card_declined", "message": "Your card was declined."}
        wrong_state = {"type": "invalid_request_error", "code": "payment_intent_unexpected_state", "message": "x"}
        FakeStripeApi.routes |= {
            ("POST", "/v1/payment_intents/pi_123/confirm"): (402, {"error": declined}),
            ("POST", "/v1/payment_intents/pi_123/capture"): (400, {"error": wrong_state}),
            ("POST", "/v1/payment_intents/pi_123/cancel"): (401, {"error": {"type": "invalid_request_error"}}),
            ("GET", "/v1/payment_intents/pi_123"): (200, self.INTENT | {"livemode": True}),
        }
        with self.assertRaises(gateway.Declined) as caught:
            gateway.confirm_intent("pi_123", payment_method="pm_card_chargeDeclined", idempotency_key="k1")
        self.assertEqual(
            (caught.exception.message, caught.exception.code), ("Your card was declined.", "card_declined")
        )
        with self.assertRaises(gateway.Conflict):
            gateway.capture_intent("pi_123", idempotency_key="k2")
        with self.assertLogs("rewards.stripe_gateway", "WARNING"), self.assertRaises(gateway.Refused):
            gateway.cancel_intent("pi_123", idempotency_key="k3")  # bad key: never crash, retry later
        with self.assertRaises(gateway.Unavailable):
            gateway.retrieve_intent("pi_123")  # a live-mode object is refused


class KeyGuardTests(TestCase):
    def test_only_test_keys_pass(self) -> None:
        self.assertIsNone(stripe_key_problem("", ""))
        self.assertIsNone(stripe_key_problem("sk_test_abc", "pk_test_abc"))
        self.assertIsNone(stripe_key_problem("rk_test_abc", ""))
        self.assertIn("test key", stripe_key_problem("sk_live_abc", ""))
        self.assertIn("test key", stripe_key_problem("sk_test_abc", "pk_live_abc"))
        self.assertNotIn("sk_live_abc", stripe_key_problem("sk_live_abc", ""))

    def test_backend_refuses_to_boot_with_a_live_key(self) -> None:
        env = os.environ | {"DJANGO_SETTINGS_MODULE": "config.settings", "STRIPE_SECRET_KEY": "sk_live_not_a_real_key"}
        result = subprocess.run(
            [sys.executable, "-c", "import django; django.setup()"],
            cwd=settings.BASE_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Live keys are refused", result.stderr)
        self.assertNotIn("sk_live_not_a_real_key", result.stderr)


@override_settings(**STRIPE)
class HoldBeforeDispatchTests(TestCase):
    """SID-137: a cash quest asks nobody until its bounty is held on a card."""

    def setUp(self) -> None:
        self.stripe = FakeStripe()
        self.stripe.install(self)
        build_world(self)  # Adarsh and Jimmy are eligible Scouts for Rayan
        self.quest = Quest.objects.create(
            requester=self.rayan,
            ask="10-minute call with a seed investor",
            location="Stan HQ",
            reward_type="CASH",
            reward_cents=2000,
            structured={"tags": ["founder"], "qualifications": []},
        )
        self.client.force_login(self.rayan)

    def run_quest(self):
        return self.client.post(f"/api/quests/{self.quest.pk}/run")

    def payment(self, **body):
        return self.client.post(f"/api/quests/{self.quest.pk}/payment", body, content_type="application/json")

    def test_run_without_a_card_is_refused_and_nobody_is_asked(self) -> None:
        response = self.run_quest()
        self.assertEqual(response.status_code, 402)
        error = response.json()["error"]
        self.assertEqual(error["code"], "PAYMENT_REQUIRED")
        self.assertIn("$20.00 CAD", error["message"])
        self.quest.refresh_from_db()
        self.assertEqual((self.quest.status, self.quest.run_started_at), ("CREATED", None))
        self.assertFalse(Route.objects.filter(quest=self.quest).exists())
        manual = self.client.post(
            f"/api/quests/{self.quest.pk}/scout", {"scout_id": self.adarsh.pk}, content_type="application/json"
        )
        self.assertEqual(manual.status_code, 402)

    def test_card_on_the_device_then_run(self) -> None:
        first = self.payment().json()
        self.assertEqual((first["required"], first["status"], first["test_mode"]), (True, "REQUIRES_PAYMENT", True))
        self.assertTrue(first["client_secret"].startswith(first["intent_id"]))
        self.assertEqual(first["publishable_key"], "pk_test_fake")
        self.assertEqual(self.payment().json()["intent_id"], first["intent_id"])  # double tap: one intent
        self.assertEqual(self.stripe.made("create"), [f"quest:{self.quest.pk}:pi"])
        self.assertEqual(self.stripe.intents[first["intent_id"]]["capture_method"], "manual")

        self.stripe.device_confirms(first["intent_id"])  # PaymentSheet / Payment Element
        after = self.client.get(f"/api/quests/{self.quest.pk}/payment").json()
        self.assertEqual((after["status"], after["client_secret"]), ("AUTHORIZED", None))
        self.assertEqual(self.run_quest().status_code, 202)
        self.assertEqual(self.run_quest().status_code, 200)
        self.assertEqual(Route.objects.filter(quest=self.quest).count(), 1)
        held = Event.objects.get(quest=self.quest, type="payment_authorized")
        self.assertIn("held on the Requester's card (Stripe test mode)", held.summary)
        self.assertEqual(held.actor_kind, "SYSTEM")
        quest = self.client.get(f"/api/quests/{self.quest.pk}").json()
        self.assertEqual(quest["payment"]["status"], "AUTHORIZED")
        self.assertNotIn("client_secret", quest["payment"])

    def test_declined_card_blocks_dispatch_until_another_card_works(self) -> None:
        declined = self.payment(test_card="pm_card_chargeDeclined").json()
        self.assertEqual((declined["status"], declined["error"]), ("FAILED", "Your card was declined."))
        self.assertIsNotNone(declined["client_secret"])  # the device can still try another card
        response = self.run_quest()
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (402, "PAYMENT_DECLINED"))
        self.assertFalse(Route.objects.filter(quest=self.quest).exists())
        self.assertEqual(Event.objects.filter(type="payment_failed").count(), 1)

        works = self.payment(test_card="pm_card_visa").json()
        self.assertEqual((works["status"], works["error"]), ("AUTHORIZED", None))
        self.assertEqual(self.run_quest().status_code, 202)

    def test_test_cards_only(self) -> None:
        response = self.payment(test_card="pm_1Nreal")
        self.assertEqual(response.status_code, 400)

    @override_settings(STRIPE_DEMO_CARD="pm_card_bypassPending")
    def test_stage_demo_card_keeps_one_button(self) -> None:
        self.assertEqual(self.run_quest().status_code, 202)
        self.quest.refresh_from_db()
        self.assertEqual((self.quest.payment_status, self.quest.status), ("AUTHORIZED", "SCOUTING"))
        self.assertEqual(self.stripe.made("confirm"), [f"quest:{self.quest.pk}:confirm:pm_card_bypassPending"])

    def test_free_quest_never_touches_stripe(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(reward_type="FREE", reward_cents=0)
        self.assertEqual(self.run_quest().status_code, 202)
        payment = self.client.get(f"/api/quests/{self.quest.pk}/payment").json()
        self.assertEqual((payment["required"], payment["status"]), (False, "NONE"))
        self.assertEqual(self.stripe.calls, [])

    def test_cancelling_before_the_card_closes_the_payment_request(self) -> None:
        intent_id = self.payment().json()["intent_id"]
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.post(f"/api/quests/{self.quest.pk}/cancel").status_code, 200)
        self.assertEqual(self.stripe.intents[intent_id]["status"], "canceled")  # a late card can't hold money
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.payment_status, "RELEASED")
        released = Event.objects.get(quest=self.quest, type="payment_released")
        self.assertEqual(released.summary, "Payment request closed (Stripe test mode). Nothing was charged.")


@override_settings(**QUIET, QUEST_RUN_INLINE=True)
class NoStripeKeyTests(TestCase):
    def test_cash_quest_runs_on_the_simulated_ledger(self) -> None:
        build_world(self)
        quest = Quest.objects.create(requester=self.rayan, ask="Intro", reward_type="CASH", reward_cents=2000)
        self.client.force_login(self.rayan)
        self.assertEqual(self.client.post(f"/api/quests/{quest.pk}/run").status_code, 202)
        payment = self.client.get(f"/api/quests/{quest.pk}").json()["payment"]
        self.assertEqual(payment["required"], False)
        self.assertEqual(payment["message"], "Simulated reward: no card needed.")


@override_settings(**STRIPE)
class CaptureAndReleaseTests(TestCase):
    """SID-138: charged only on COMPLETED, exactly once; released on cancel or expiry."""

    def setUp(self) -> None:
        self.stripe = FakeStripe()
        self.stripe.install(self)
        build_world(self)
        self.intent_id = self.stripe.held(self.quest)
        self.token = pick(self, self.runbo)

    def test_completion_charges_once(self) -> None:
        complete(self, self.token)
        self.quest.refresh_from_db()
        self.assertEqual((self.quest.status, self.quest.payment_status), ("COMPLETED", "CAPTURED"))
        self.assertIsNone(self.quest.payment_retry_at)
        self.assertEqual(self.stripe.made("capture"), [f"quest:{self.quest.pk}:capture"])
        captured = Event.objects.get(quest=self.quest, type="payment_captured")
        self.assertEqual(captured.summary, "Charged $20.00 CAD (Stripe test mode): both people confirmed.")
        shares = LedgerEntry.objects.filter(quest=self.quest)
        self.assertEqual({row.status for row in shares}, {"UNCLAIMED"})  # no payout accounts yet (test_payouts)
        self.assertEqual(shares.count(), 2)
        payments.sync(self.quest.pk)
        payments.kick(self.quest.pk)
        self.assertEqual(len(self.stripe.made("capture")), 1)
        self.assertEqual(Event.objects.filter(type="payment_captured").count(), 1)

    def test_nothing_is_charged_before_completion(self) -> None:
        accept(self.token)
        payments.sync(self.quest.pk)
        self.assertEqual(self.stripe.made("capture"), [])
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "AUTHORIZED")

    def test_cancel_releases_the_hold(self) -> None:
        accept(self.token)
        with self.captureOnCommitCallbacks(execute=True):
            lifecycle.cancel(Quest.objects.get(pk=self.quest.pk), actor="Rayan")
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.payment_status, "RELEASED")
        self.assertEqual(self.stripe.made("cancel"), [f"quest:{self.quest.pk}:cancel"])
        self.assertEqual(self.stripe.made("capture"), [])
        released = Event.objects.get(quest=self.quest, type="payment_released")
        self.assertEqual(
            released.summary,
            "Card hold of $20.00 CAD released (Stripe test mode): the quest was cancelled. Nothing was charged.",
        )

    def test_expiry_releases_the_hold(self) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            transition(self.quest.pk, "EXPIRED", actor="system", actor_kind="SYSTEM", reason="Nobody fit.")
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "RELEASED")
        self.assertIn("the quest expired", Event.objects.get(type="payment_released").summary)

    def test_stripe_down_at_completion_is_retried_with_the_same_key(self) -> None:
        self.stripe.down = True
        with self.assertLogs("rewards.payments", "WARNING"):
            complete(self, self.token)
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual((quest.status, quest.payment_status), ("COMPLETED", "AUTHORIZED"))
        self.assertGreater(quest.payment_retry_at, timezone.now())
        self.assertEqual(payments.retry_due(), 0)  # not due yet

        self.stripe.down = False
        Quest.objects.filter(pk=quest.pk).update(payment_retry_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(payments.retry_due(), 1)
        quest.refresh_from_db()
        self.assertEqual((quest.payment_status, quest.payment_retry_at), ("CAPTURED", None))
        self.assertEqual(set(self.stripe.made("capture")), {f"quest:{quest.pk}:capture"})
        self.assertEqual(Event.objects.filter(type="payment_captured").count(), 1)
        self.assertEqual(payments.retry_due(), 0)

    def test_an_expired_hold_is_never_captured(self) -> None:
        self.stripe.hold_expires(self.intent_id)
        payments.refresh(Quest.objects.get(pk=self.quest.pk))
        self.assertIn("the hold expired", Event.objects.get(type="payment_released").summary)
        complete(self, self.token)
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual((quest.status, quest.payment_status, quest.payment_retry_at), ("COMPLETED", "RELEASED", None))
        self.assertEqual(self.stripe.made("capture"), [])

    def test_state_never_goes_backwards(self) -> None:
        stale = deepcopy(self.stripe.intents[self.intent_id])  # requires_capture
        complete(self, self.token)
        payments.apply_intent(self.quest.pk, stale, source="webhook")
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "CAPTURED")

    def test_live_mode_objects_are_refused(self) -> None:
        live = deepcopy(self.stripe.intents[self.intent_id]) | {"livemode": True, "status": "succeeded"}
        with self.assertRaises(gateway.Unavailable):
            payments.apply_intent(self.quest.pk, live, source="webhook")
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "AUTHORIZED")


@override_settings(**STRIPE)
class WebhookTests(TestCase):
    """SID-142: signed, live-mode refused, each event once, payment state only."""

    def setUp(self) -> None:
        self.stripe = FakeStripe()
        self.stripe.install(self)
        build_world(self)
        self.intent_id = self.stripe.pending(self.quest)
        self.number = 0

    def deliver(self, kind: str, intent: dict, *, event_id: str | None = None, livemode: bool = False, secret=None):
        self.number += 1
        body = json.dumps(
            {
                "id": event_id or f"evt_test_{self.number}",
                "object": "event",
                "type": kind,
                "livemode": livemode,
                "data": {"object": intent},
            }
        ).encode()
        return self.client.post(
            "/webhooks/stripe",
            body,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sign(body, secret or "whsec_test_fake"),
        )

    def intent(self, **changes) -> dict:
        return deepcopy(self.stripe.intents[self.intent_id]) | changes

    def test_authorized_once_even_when_delivered_twice(self) -> None:
        self.stripe.device_confirms(self.intent_id)
        first = self.deliver("payment_intent.amount_capturable_updated", self.intent(), event_id="evt_same")
        again = self.deliver("payment_intent.amount_capturable_updated", self.intent(), event_id="evt_same")
        self.assertEqual((first.status_code, first.json()), (200, {"received": True}))
        self.assertEqual(again.json(), {"received": True, "duplicate": True})
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "AUTHORIZED")
        self.assertEqual(Event.objects.filter(type="payment_authorized").count(), 1)
        self.assertEqual(StripeEvent.objects.count(), 1)

    def test_out_of_order_events_settle_on_the_furthest_state(self) -> None:
        self.deliver("payment_intent.succeeded", self.intent(status="succeeded"))
        self.deliver("payment_intent.amount_capturable_updated", self.intent(status="requires_capture"))
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual(quest.payment_status, "CAPTURED")
        self.assertEqual(quest.status, "SCOUTING")  # the webhook never moves the quest

    def test_bad_signature_live_mode_and_unconfigured_are_refused(self) -> None:
        self.assertEqual(self.deliver("payment_intent.succeeded", self.intent(), secret="whsec_wrong").status_code, 400)
        with self.assertLogs("rewards.webhooks", "ERROR"):
            live = self.deliver("payment_intent.succeeded", self.intent(), livemode=True)
        self.assertEqual(live.status_code, 400)
        with override_settings(STRIPE_WEBHOOK_SECRET=""):
            self.assertEqual(self.deliver("payment_intent.succeeded", self.intent()).status_code, 404)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "REQUIRES_PAYMENT")
        self.assertFalse(StripeEvent.objects.exists())

    def test_an_intent_not_saved_yet_is_retried_and_strangers_ignored(self) -> None:
        fresh = Quest.objects.create(requester=self.rayan, ask="Another", reward_type="CASH", reward_cents=500)
        early = {"id": "pi_test_early", "status": "requires_capture", "metadata": {"quest_id": str(fresh.pk)}}
        response = self.deliver("payment_intent.amount_capturable_updated", early, event_id="evt_early")
        self.assertEqual(response.status_code, 503)
        self.assertFalse(StripeEvent.objects.filter(event_id="evt_early").exists())  # handled when resent
        stranger = {"id": "pi_someone_else", "status": "succeeded", "metadata": {}}
        self.assertEqual(self.deliver("payment_intent.succeeded", stranger).status_code, 200)
        self.assertEqual(self.deliver("charge.refunded", {"id": "ch_x"}).status_code, 200)

    def test_a_hold_arriving_after_cancel_is_released(self) -> None:
        self.stripe.down = True  # the cancel can't reach Stripe...
        with self.assertLogs("rewards.payments", "WARNING"), self.captureOnCommitCallbacks(execute=True):
            lifecycle.cancel(Quest.objects.get(pk=self.quest.pk), actor="Rayan")
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "REQUIRES_PAYMENT")
        self.stripe.down = False
        self.stripe.device_confirms(self.intent_id)  # ...and the card goes through on the device meanwhile
        with self.captureOnCommitCallbacks(execute=True):
            self.deliver("payment_intent.amount_capturable_updated", self.intent())
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).payment_status, "RELEASED")
        self.assertEqual(self.stripe.intents[self.intent_id]["status"], "canceled")
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "CANCELLED")


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
@override_settings(**STRIPE)
class PaymentRaceTests(TransactionTestCase):
    def test_double_tap_creates_one_intent(self) -> None:
        stripe = FakeStripe()
        stripe.install(self)
        build_world(self)
        quest = Quest.objects.create(requester=self.rayan, ask="Intro", reward_type="CASH", reward_cents=2000)
        barrier = threading.Barrier(2)
        errors: list[str] = []

        def tap() -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                payments.prepare(Quest.objects.get(pk=quest.pk), test_card="pm_card_visa")
            except Exception as exc:  # noqa: BLE001 - surfaced below
                errors.append(repr(exc))
            finally:
                thread_connection.close()

        threads = [threading.Thread(target=tap) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        self.assertEqual(len(stripe.made("create")), 1)
        self.assertEqual(Quest.objects.get(pk=quest.pk).payment_status, "AUTHORIZED")
        self.assertEqual(Event.objects.filter(type="payment_authorized").count(), 1)
