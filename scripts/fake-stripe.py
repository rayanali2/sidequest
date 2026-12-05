#!/usr/bin/env python3
"""A small local stand-in for api.stripe.com, for running the card hold, capture, claim and Transfers
with no Stripe account. Development only; nothing here talks to Stripe and no money exists.

    python3 scripts/fake-stripe.py 12111
    STRIPE_API_BASE=http://127.0.0.1:12111 STRIPE_SECRET_KEY=sk_test_fake STRIPE_DEMO_CARD=pm_card_visa make backend

It keeps PaymentIntents, accounts and Transfers in memory and answers the calls the backend makes
(backend/rewards/stripe_gateway.py). Onboarding is hosted here too: the account link points at
/onboard/<account>, which marks the account ready and sends the browser back to the return URL.
A repeated Idempotency-Key gets the first answer again, like Stripe.
"""

import itertools
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

LOCK = threading.Lock()
IDS = itertools.count(1)
INTENTS: dict[str, dict] = {}
ACCOUNTS: dict[str, dict] = {}
RETURNS: dict[str, str] = {}  # account id -> where onboarding sends the browser back
TRANSFERS: list[dict] = []
REPLAYS: dict[str, tuple[int, dict]] = {}


def new_id(prefix: str) -> str:
    return f"{prefix}_fake{next(IDS):06d}"


def error(status: int, code: str, message: str) -> tuple[int, dict]:
    return status, {"error": {"type": "invalid_request_error", "code": code, "message": message}}


def account_view(account: dict) -> dict:
    ready = account["ready"]
    return {
        "id": account["id"],
        "object": "account",
        "type": account["type"],
        "livemode": False,
        "details_submitted": ready,
        "charges_enabled": ready,
        "payouts_enabled": ready,
        "capabilities": {"transfers": "active" if ready else "inactive"},
        "metadata": account["metadata"],
    }


def nested(form: dict[str, str], prefix: str) -> dict:
    return {key[len(prefix) + 1 : -1]: value for key, value in form.items() if key.startswith(prefix + "[")}


def handle(method: str, path: str, form: dict[str, str], origin: str) -> tuple[int, dict]:
    if method == "POST" and path == "/v1/payment_intents":
        if any(key.startswith("payment_method_types") for key in form):
            # What the real API answers on the version the backend pins.
            return error(400, "", "The `payment_method_types` parameter is no longer supported.")
        intent = {
            "id": new_id("pi"),
            "object": "payment_intent",
            "livemode": False,
            "status": "requires_payment_method",
            "amount": int(form["amount"]),
            "amount_capturable": 0,
            "amount_received": 0,
            "currency": form.get("currency", "cad"),
            "capture_method": form.get("capture_method", "automatic"),
            "transfer_group": form.get("transfer_group"),
            "latest_charge": None,
            "last_payment_error": None,
            "cancellation_reason": None,
            "metadata": nested(form, "metadata"),
        }
        intent["client_secret"] = intent["id"] + "_secret_fake"
        INTENTS[intent["id"]] = intent
        return 200, intent

    if found := re.fullmatch(r"/v1/payment_intents/(pi_\w+)(?:/(confirm|capture|cancel))?", path):
        intent = INTENTS.get(found[1])
        if intent is None:
            return error(404, "resource_missing", "No such payment_intent")
        action = found[2]
        if method == "GET" or action is None:
            return 200, intent
        wrong_state = error(400, "payment_intent_unexpected_state", f"This PaymentIntent is {intent['status']}.")
        if action == "confirm":
            if intent["status"] != "requires_payment_method":
                return wrong_state
            if "Declined" in form.get("payment_method", ""):  # pm_card_chargeDeclined and friends
                intent["last_payment_error"] = {"code": "card_declined", "message": "Your card was declined."}
                return 402, {"error": {"type": "card_error", "code": "card_declined", "message": "Your card was declined."}}
            intent.update(status="requires_capture", amount_capturable=intent["amount"], latest_charge=new_id("ch"))
        elif action == "capture":
            if intent["status"] != "requires_capture":
                return wrong_state
            amount = int(form.get("amount_to_capture") or intent["amount"])
            intent.update(status="succeeded", amount_received=amount, amount_capturable=0)
        else:
            if intent["status"] in ("succeeded", "canceled"):
                return wrong_state
            intent.update(status="canceled", amount_capturable=0, cancellation_reason="requested_by_customer")
        return 200, intent

    if method == "POST" and path == "/v1/accounts":
        kind = form.get("type", "express")
        # A Custom account arrives with its test identity filled in (the backend's demo payouts): ready at once.
        account = {"id": new_id("acct"), "type": kind, "ready": kind == "custom", "metadata": nested(form, "metadata")}
        ACCOUNTS[account["id"]] = account
        return 200, account_view(account)

    if found := re.fullmatch(r"/v1/accounts/(acct_\w+)", path):
        account = ACCOUNTS.get(found[1])
        return (200, account_view(account)) if account else error(404, "resource_missing", "No such account")

    if method == "POST" and path == "/v1/account_links":
        account = ACCOUNTS.get(form.get("account", ""))
        if account is None:
            return error(404, "resource_missing", "No such account")
        RETURNS[account["id"]] = form.get("return_url", "")
        return 200, {"object": "account_link", "url": f"{origin}/onboard/{account['id']}"}

    if method == "POST" and path == "/v1/transfers":
        account = ACCOUNTS.get(form.get("destination", ""))
        if account is None:
            return error(404, "resource_missing", "No such destination")
        if not account["ready"]:
            return error(400, "insufficient_capabilities_for_transfer", "The destination can't receive transfers yet.")
        transfer = {
            "id": new_id("tr"),
            "object": "transfer",
            "livemode": False,
            "amount": int(form["amount"]),
            "currency": form.get("currency", "cad"),
            "destination": account["id"],
            "transfer_group": form.get("transfer_group"),
            "source_transaction": form.get("source_transaction"),
            "metadata": nested(form, "metadata"),
        }
        TRANSFERS.append(transfer)
        return 200, transfer

    if method == "GET" and path == "/v1/transfers":
        return 200, {"object": "list", "data": TRANSFERS}

    return error(404, "resource_missing", f"The fake has no {method} {path}")


class Handler(BaseHTTPRequestHandler):
    def _answer(self) -> None:
        path = urlsplit(self.path).path
        length = int(self.headers.get("Content-Length") or 0)
        form = dict(parse_qsl(self.rfile.read(length).decode())) if length else {}

        # The hosted onboarding page, in one step: the account becomes ready and the browser goes back.
        if found := re.fullmatch(r"/onboard/(acct_\w+)", path):
            with LOCK:
                account = ACCOUNTS.get(found[1])
                if account:
                    account["ready"] = True
                back = RETURNS.get(found[1], "")
            self.send_response(303 if back else 404)
            if back:
                self.send_header("Location", back)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        key = self.headers.get("Idempotency-Key")
        with LOCK:
            if key and key in REPLAYS:
                status, payload = REPLAYS[key]
            else:
                status, payload = handle(self.command, path, form, f"http://{self.headers.get('Host')}")
                if key and status < 500:
                    REPLAYS[key] = (status, payload)
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Request-Id", new_id("req"))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = _answer

    def log_message(self, pattern: str, *args) -> None:
        sys.stderr.write("fake-stripe: " + pattern % args + "\n")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 12111
    print(f"fake Stripe on http://127.0.0.1:{port} (development only, nothing reaches Stripe)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
