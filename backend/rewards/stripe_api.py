"""A thin Stripe REST client (test mode only), used by rewards.payments.

No SDK: three calls over httpx keep the dependency list and the lockfile as they are. Only keys that
start with sk_test_ are ever used. With no key, or a live key, `enabled()` is False and the quest runs
on the ledger alone.
"""

from __future__ import annotations

import logging

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

BASE = "https://api.stripe.com/v1"


class StripeError(Exception):
    def __init__(self, message: str, *, code: str = "", status: int = 0, connect: bool = False):
        super().__init__(message)
        self.code, self.status, self.connect = code, status, connect


def enabled() -> bool:
    key = settings.STRIPE_SECRET_KEY
    if not key:
        return False
    if not key.startswith("sk_test_"):
        logger.error("STRIPE_SECRET_KEY is not a test key: Stripe is switched off. Only sk_test_ keys are used.")
        return False
    return True


def request(method: str, path: str, data: dict | None = None, *, idempotency_key: str = "") -> dict:
    """One Stripe call. Raises StripeError for any failure (the caller decides what that means)."""
    if not enabled():
        raise StripeError("Stripe is not configured.", code="not_configured")
    headers = {"Idempotency-Key": idempotency_key} if idempotency_key else {}
    try:
        response = httpx.request(
            method,
            f"{BASE}{path}",
            data=data or None,
            headers=headers,
            auth=(settings.STRIPE_SECRET_KEY, ""),
            timeout=10,
        )
    except httpx.HTTPError as exc:
        raise StripeError(f"Stripe request failed: {type(exc).__name__}", code="network_error") from exc
    body = response.json() if response.content else {}
    if response.status_code >= 400:
        err = body.get("error", {}) if isinstance(body, dict) else {}
        message = err.get("message", "") or f"HTTP {response.status_code}"
        # Stripe's wording when the platform account has not signed up for Connect.
        # Connect off on the platform, or an account that isn't connected to it (seen live: 403 account_invalid):
        # either way no transfer can be made, and the caller records that instead of failing.
        code = err.get("code") or err.get("type") or ""
        lowered = message.lower()
        connect = code == "account_invalid" or "only create new accounts" in lowered or "sign up for connect" in lowered
        raise StripeError(message, code=code, status=response.status_code, connect=connect)
    return body
