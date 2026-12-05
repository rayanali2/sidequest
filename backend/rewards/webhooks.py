"""POST /webhooks/stripe (SID-142): what Stripe reports really happened.

- The signature is checked with STRIPE_WEBHOOK_SECRET and live-mode events are refused.
- Each event id is handled once (StripeEvent). A failed handler rolls that record back, so Stripe's
  retry is handled again.
- Handlers change payment state only (PaymentIntents, connected accounts, Transfers), never quest state.
- A PaymentIntent for one of our quests that isn't saved yet (the webhook beat our own commit)
  answers 503, so Stripe sends it again later. Anything else we don't know is acknowledged and ignored.

Local dev: `stripe listen --forward-to localhost:8000/webhooks/stripe`, then put the printed whsec_...
in STRIPE_WEBHOOK_SECRET. Without webhooks, every screen still reads the PaymentIntent back itself.
"""

from __future__ import annotations

import logging
import uuid

from django.conf import settings
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from core.errors import ErrorCode, error_body
from quests.models import Quest
from rewards import payments, payouts
from rewards import stripe_gateway as gateway
from rewards.models import StripeEvent

logger = logging.getLogger(__name__)

PAYMENT_INTENT_EVENTS = {
    "payment_intent.amount_capturable_updated",
    "payment_intent.payment_failed",
    "payment_intent.processing",
    "payment_intent.requires_action",
    "payment_intent.succeeded",
    "payment_intent.canceled",
}


class Retry(Exception):
    """Not ready for this event yet; Stripe should send it again."""


@csrf_exempt
@require_POST
def stripe_webhook(request) -> JsonResponse:
    if not (gateway.enabled() and settings.STRIPE_WEBHOOK_SECRET):
        return JsonResponse(error_body(ErrorCode.NOT_FOUND, "Stripe webhooks aren't configured."), status=404)
    try:
        event = gateway.construct_event(request.body, request.headers.get("Stripe-Signature"))
    except gateway.BadSignature:
        return JsonResponse(error_body(ErrorCode.PERMISSION_DENIED, "Bad Stripe signature."), status=400)
    if event.get("livemode"):
        logger.error("Refused a live-mode Stripe event %s", event.get("id"))
        return JsonResponse(error_body(ErrorCode.PERMISSION_DENIED, "Live-mode events are refused."), status=400)
    try:
        with transaction.atomic():
            _, created = StripeEvent.objects.get_or_create(
                event_id=str(event.get("id", ""))[:80], defaults={"type": str(event.get("type", ""))[:80]}
            )
            if not created:
                return JsonResponse({"received": True, "duplicate": True})
            handle(event)
    except Retry as exc:
        logger.info("Stripe event %s deferred: %s", event.get("id"), exc)
        return JsonResponse(error_body(ErrorCode.SERVER_ERROR, str(exc)), status=503)
    return JsonResponse({"received": True})


def handle(event: dict) -> None:
    kind = event.get("type", "")
    obj = (event.get("data") or {}).get("object") or {}
    if kind in PAYMENT_INTENT_EVENTS:
        _payment_intent(obj)
    elif kind == "account.updated":
        payouts.apply_account(obj)  # ready now: shares that waited are paid after the commit
    elif kind in ("transfer.created", "transfer.reversed"):
        payouts.apply_transfer(obj, reversed_=kind == "transfer.reversed")
    else:
        logger.info("Stripe event %s (%s) acknowledged, nothing to do", event.get("id"), kind)


def _payment_intent(intent: dict) -> None:
    quest = Quest.objects.filter(payment_intent_id=intent.get("id") or "-").first()
    if quest is None:
        if _ours(intent):
            raise Retry("That PaymentIntent isn't saved yet.")
        return  # not a OneAway PaymentIntent
    quest = payments.apply_intent(quest.pk, intent, source="webhook")
    if quest.is_final:  # e.g. held after a cancel: release it; or held on a completed quest: charge it
        transaction.on_commit(lambda: payments.kick(quest.pk))


def _ours(intent: dict) -> bool:
    """One of our quests is about to save this PaymentIntent (it has none yet)."""
    raw = (intent.get("metadata") or {}).get("quest_id") or ""
    try:
        return Quest.objects.filter(pk=uuid.UUID(raw), payment_intent_id="").exists()
    except ValueError:
        return False
