"""The only module that talks to Stripe (SID-136). Test mode only: settings refuse to boot with a live
key, and every object Stripe hands back is checked for `livemode`.

Callers get plain dicts and three kinds of failure, so nothing else imports `stripe`:
- `Declined`: the card said no (show the reason, nothing to retry).
- `Conflict`: Stripe says the object is already in another state (e.g. capture after a cancel);
  read it back and go by what Stripe has.
- `Unavailable`: network, rate limit, Stripe outage or a key problem; retry later with the same
  idempotency key.
"""

from __future__ import annotations

import functools
import logging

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
        raise Unavailable("Stripe refused the request.", code=exc.code or "invalid_request") from exc
    except stripe.StripeError as exc:  # network, rate limit, 5xx, auth, idempotency misuse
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
        "payment_method_types": ["card"],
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


def capture_intent(intent_id: str, *, idempotency_key: str) -> dict:
    return _call(client().v1.payment_intents.capture, intent_id, None, _opts(idempotency_key))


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
