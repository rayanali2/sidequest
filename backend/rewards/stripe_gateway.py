"""The only module that talks to Stripe (SID-136). Test mode only: settings refuse to boot with a live
key, and every object Stripe hands back is checked for `livemode`.

Callers get plain dicts and three kinds of failure, so nothing else imports `stripe`:
- `Declined`: the card said no (show the reason, nothing to retry).
- `Conflict`: Stripe says the object is already in another state (e.g. capture after a cancel);
  read it back and go by what Stripe has.
- `Unavailable`: network, rate limit or Stripe outage, so the outcome is unknown; retry later with
  the same idempotency key.
- `Refused` (a kind of `Unavailable`): Stripe answered no (4xx, e.g. a bad key or an account that
  can't receive yet). Nothing was created, so a later try may use a new key.
"""

from __future__ import annotations

import functools
import logging
import time

import stripe
from django.conf import settings

logger = logging.getLogger(__name__)


class StripeFailure(Exception):
    def __init__(self, message: str, *, code: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.code = code


class Declined(StripeFailure):
    pass


class Conflict(StripeFailure):
    pass


class Unavailable(StripeFailure):
    pass


class Refused(Unavailable):
    pass


class BadSignature(Exception):
    pass


def enabled() -> bool:
    """True when a Stripe test key is configured (settings already refused anything else)."""
    return bool(settings.STRIPE_SECRET_KEY)


@functools.lru_cache(maxsize=4)
def _client(key: str, version: str, timeout: float, api_base: str) -> stripe.StripeClient:
    # The SDK's synchronous HTTP client: the callers are plain Django views and worker threads.
    return stripe.StripeClient(
        key,
        stripe_version=version,
        max_network_retries=2,
        http_client=stripe.RequestsClient(timeout=timeout),
        base_addresses={"api": api_base} if api_base else None,
    )


def client() -> stripe.StripeClient:
    if not enabled():
        raise Unavailable("Stripe isn't configured.")
    return _client(
        settings.STRIPE_SECRET_KEY, settings.STRIPE_API_VERSION, settings.STRIPE_TIMEOUT_S, settings.STRIPE_API_BASE
    )


def _plain(obj) -> dict:
    data = obj.to_dict() if hasattr(obj, "to_dict") else dict(obj)
    if data.get("livemode"):
        raise Unavailable("Stripe returned a live-mode object; refusing it.")
    return data


def _call(fn, *args, **kwargs) -> dict:
    try:
        return _plain(fn(*args, **kwargs))
    except stripe.CardError as exc:
        raise Declined(exc.user_message or "The card was declined.", code=exc.code or "card_declined") from exc
    except stripe.InvalidRequestError as exc:
        if exc.code in {"payment_intent_unexpected_state", "resource_missing"}:
            raise Conflict(exc.user_message or str(exc), code=exc.code) from exc
        logger.warning("Stripe refused a request: %s", exc.code or type(exc).__name__)
        raise Refused("Stripe refused the request.", code=exc.code or "invalid_request") from exc
    except (stripe.AuthenticationError, stripe.PermissionError) as exc:
        logger.warning("Stripe refused the key: %s", type(exc).__name__)
        raise Refused("Stripe refused the request.", code=type(exc).__name__) from exc
    except stripe.StripeError as exc:  # network, rate limit, 5xx, idempotency key reused or in use
        logger.warning("Stripe call failed: %s", type(exc).__name__)
        raise Unavailable("Stripe is unavailable right now.", code=type(exc).__name__) from exc


def _opts(idempotency_key: str) -> dict:
    return {"idempotency_key": idempotency_key}


def create_intent(*, amount_cents: int, currency: str, quest_id: str, description: str, idempotency_key: str) -> dict:
    """A card PaymentIntent with manual capture: the bounty is held, not charged (SID-137)."""
    params = {
        "amount": amount_cents,
        "currency": currency.lower(),
        "capture_method": "manual",
        # Cards only. The pinned API version refuses the older `payment_method_types` on create
        # ("no longer supported"); this is its replacement, checked against the Stripe sandbox.
        "allowed_payment_method_types": ["card"],
        "transfer_group": f"quest_{quest_id}",
        "description": description,
        "metadata": {"quest_id": quest_id, "app": "oneaway"},
    }
    return _call(client().v1.payment_intents.create, params, _opts(idempotency_key))


def confirm_intent(intent_id: str, *, payment_method: str, idempotency_key: str) -> dict:
    return _call(
        client().v1.payment_intents.confirm, intent_id, {"payment_method": payment_method}, _opts(idempotency_key)
    )


def retrieve_intent(intent_id: str) -> dict:
    return _call(client().v1.payment_intents.retrieve, intent_id)


def capture_intent(intent_id: str, *, idempotency_key: str, amount_cents: int | None = None) -> dict:
    """Charge the hold. With `amount_cents` below the held amount, Stripe charges that much and
    releases the rest."""
    params = {"amount_to_capture": amount_cents} if amount_cents is not None else None
    return _call(client().v1.payment_intents.capture, intent_id, params, _opts(idempotency_key))


def cancel_intent(intent_id: str, *, idempotency_key: str) -> dict:
    return _call(client().v1.payment_intents.cancel, intent_id, None, _opts(idempotency_key))


def construct_event(payload: bytes, signature: str | None) -> dict:
    """Verify a webhook delivery with STRIPE_WEBHOOK_SECRET and return the event as a dict."""
    if not settings.STRIPE_WEBHOOK_SECRET:
        raise BadSignature("STRIPE_WEBHOOK_SECRET isn't set.")
    try:
        event = stripe.Webhook.construct_event(payload, signature or "", settings.STRIPE_WEBHOOK_SECRET)
    except (ValueError, stripe.SignatureVerificationError) as exc:
        raise BadSignature("Bad Stripe signature.") from exc
    return event.to_dict()


# --- Connect: accounts that receive the shares, and the Transfers (SID-139..141) ---------------------


def create_express_account(*, idempotency_key: str, metadata: dict) -> dict:
    """An Express account that can receive Transfers. Stripe's hosted onboarding collects the rest."""
    params = {
        "type": "express",
        "country": "CA",
        "capabilities": {"transfers": {"requested": True}},
        "metadata": metadata,
    }
    return _call(client().v1.accounts.create, params, _opts(idempotency_key))


def create_demo_account(*, first_name: str, last_name: str, idempotency_key: str, metadata: dict) -> dict:
    """Stage only (STRIPE_DEMO_PAYOUTS): a Custom test account filled with Stripe's documented test
    identity data, so it can receive Transfers at once. Test mode only, like everything here."""
    params = {
        "type": "custom",
        "country": "CA",
        "business_type": "individual",
        "capabilities": {"transfers": {"requested": True}},
        "individual": {
            "first_name": first_name,
            "last_name": last_name,
            "email": "payouts@example.com",
            "phone": "000 000 0000",
            "dob": {"day": 1, "month": 1, "year": 1901},
            "id_number": "000000000",
            "relationship": {"title": "Owner"},
            "address": {
                "line1": "address_full_match",
                "city": "Toronto",
                "state": "ON",
                "postal_code": "M5V 2T6",
                "country": "CA",
            },
        },
        # Without the description and the relationship title the account stays `transfers: inactive` and
        # every Transfer is refused (insufficient_capabilities_for_transfer). Seen in the Stripe sandbox.
        "business_profile": {
            "url": "https://accountonboarding.com",
            "mcc": "5734",
            "product_description": "Helps people with small local tasks through OneAway (test data).",
        },
        "external_account": {
            "object": "bank_account",
            "country": "CA",
            "currency": "cad",
            "routing_number": "11000-000",
            "account_number": "000123456789",
        },
        "tos_acceptance": {"date": int(time.time()), "ip": "127.0.0.1"},
        "metadata": metadata,
    }
    return _call(client().v1.accounts.create, params, _opts(idempotency_key))


def retrieve_account(account_id: str) -> dict:
    return _call(client().v1.accounts.retrieve, account_id)


def onboarding_link(account_id: str, *, refresh_url: str, return_url: str) -> dict:
    params = {"account": account_id, "refresh_url": refresh_url, "return_url": return_url, "type": "account_onboarding"}
    return _call(client().v1.account_links.create, params)


def create_transfer(
    *,
    amount_cents: int,
    currency: str,
    destination: str,
    transfer_group: str,
    source_transaction: str,
    metadata: dict,
    idempotency_key: str,
) -> dict:
    """Separate charges and transfers: one Transfer per share, tied to the Requester's charge."""
    params = {
        "amount": amount_cents,
        "currency": currency.lower(),
        "destination": destination,
        "transfer_group": transfer_group,
        "metadata": metadata,
    }
    if source_transaction:
        params["source_transaction"] = source_transaction  # funds needn't be available yet
    return _call(client().v1.transfers.create, params, _opts(idempotency_key))


# --- Read-only, for `manage.py stripe_check` ------------------------------------------------------------


def list_transfers(transfer_group: str) -> list[dict]:
    page = client().v1.transfers.list({"transfer_group": transfer_group, "limit": 20})
    return [_plain(item) for item in page.data]


def list_events(since: int) -> list[dict]:
    """Events created at or after `since` (unix seconds), newest first, up to 100."""
    page = client().v1.events.list({"created": {"gte": since}, "limit": 100})
    return [_plain(item) for item in page.data]
