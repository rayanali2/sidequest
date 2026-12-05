"""The bounty on a Stripe test-mode PaymentIntent, and the $16 / $4 Transfers (SID-137, SID-141).

Money flow (test mode, never real money): the Requester's bounty is authorized when a cash quest is
created (`capture_method=manual`, confirmed server-side with a Stripe test payment method so the one-button
run needs no card UI), captured when the quest COMPLETES, and cancelled when it is cancelled or expires.
After capture the ledger rows become Transfers (separate charges and transfers) to the Helper's and
the Scout's connected accounts.

Nothing here may break the quest: no key, a Stripe error or Connect being off is logged, recorded and
the quest carries on with the ledger alone. Every Stripe call carries an idempotency key.
"""

from __future__ import annotations

import logging

from django.conf import settings
from django.db import transaction

from core.errors import InvalidTransition  # noqa: F401  (kept for callers that catch ledger refusals)
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Event, Quest, Route
from rewards import stripe_api
from rewards.models import LedgerEntry

logger = logging.getLogger(__name__)

PS = Quest.PaymentStatus


def _event(quest: Quest, type_: str, summary: str, data: dict | None = None) -> None:
    record_event(
        quest=quest,
        type=type_,
        actor="system",
        actor_kind=Event.ActorKind.SYSTEM,
        summary=summary,
        data={"simulated": True, "stripe_mode": "test"} | (data or {}),
    )


def _fail(quest: Quest, exc: Exception, step: str) -> None:
    logger.warning("Stripe %s failed for quest %s: %s", step, quest.pk, exc)
    Quest.objects.filter(pk=quest.pk).update(payment_status=PS.FAILED)
    quest.payment_status = PS.FAILED
    _event(
        quest,
        EventType.PAYMENT_FAILED,
        "The test payment didn't go through; the quest carries on with the ledger only.",
        {"step": step, "code": getattr(exc, "code", "") or type(exc).__name__},
    )


def _wants_payment(quest: Quest) -> bool:
    return quest.reward_type == Quest.RewardType.CASH and quest.reward_cents > 0 and stripe_api.enabled()


def authorize(quest: Quest) -> None:
    """Right after a cash quest is created. A second call (double-tap) reuses the same PaymentIntent."""
    if not _wants_payment(quest) or quest.payment_intent_id:
        return
    data = {
        "amount": quest.reward_cents,
        "currency": quest.currency.lower(),
        "capture_method": "manual",
        "transfer_group": str(quest.pk),
        "metadata[quest_id]": str(quest.pk),
        "automatic_payment_methods[enabled]": "true",
        "automatic_payment_methods[allow_redirects]": "never",
    }
    method = settings.STRIPE_TEST_PAYMENT_METHOD
    if method:
        data |= {"payment_method": method, "confirm": "true"}
    try:
        intent = stripe_api.request("POST", "/payment_intents", data, idempotency_key=f"quest:{quest.pk}:pi")
    except stripe_api.StripeError as exc:
        _fail(quest, exc, "create")
        return
    authorized = intent.get("status") == "requires_capture"
    quest.payment_intent_id = intent["id"]
    quest.payment_status = PS.AUTHORIZED if authorized else PS.REQUIRES_PAYMENT
    Quest.objects.filter(pk=quest.pk).update(
        payment_intent_id=quest.payment_intent_id, payment_status=quest.payment_status
    )
    if authorized:
        _event(
            quest,
            EventType.PAYMENT_AUTHORIZED,
            "The bounty is on hold (Stripe test mode).",
            {"payment_intent": intent["id"]},
        )
    else:
        # The client confirms with the PaymentIntent's secret (Payment Element). Never stored or logged.
        quest.client_secret = intent.get("client_secret")


def capture(quest: Quest) -> bool:
    """On COMPLETED. True when the money is captured (so Transfers may follow)."""
    quest.refresh_from_db(fields=["payment_intent_id", "payment_status"])
    if quest.payment_status == PS.CAPTURED:
        return True
    if not quest.payment_intent_id or quest.payment_status != PS.AUTHORIZED:
        return False
    try:
        stripe_api.request(
            "POST", f"/payment_intents/{quest.payment_intent_id}/capture", idempotency_key=f"quest:{quest.pk}:capture"
        )
    except stripe_api.StripeError as exc:
        _fail(quest, exc, "capture")
        return False
    Quest.objects.filter(pk=quest.pk).update(payment_status=PS.CAPTURED)
    quest.payment_status = PS.CAPTURED
    _event(
        quest,
        EventType.PAYMENT_CAPTURED,
        "The bounty was paid (Stripe test mode).",
        {"payment_intent": quest.payment_intent_id},
    )
    return True


def release(quest_id) -> None:
    """After a quest is cancelled or expires: cancel the hold so the Requester is never charged."""
    quest = Quest.objects.get(pk=quest_id)
    if not quest.payment_intent_id or quest.payment_status not in (PS.AUTHORIZED, PS.REQUIRES_PAYMENT):
        return
    try:
        stripe_api.request(
            "POST", f"/payment_intents/{quest.payment_intent_id}/cancel", idempotency_key=f"quest:{quest.pk}:cancel"
        )
    except stripe_api.StripeError as exc:
        _fail(quest, exc, "cancel")
        return
    Quest.objects.filter(pk=quest.pk).update(payment_status=PS.RELEASED)
    _event(
        quest,
        EventType.PAYMENT_RELEASED,
        "The hold was released: nothing was charged.",
        {"payment_intent": quest.payment_intent_id},
    )


def release_after_commit(quest: Quest) -> None:
    """Called inside the cancel/expire transition: the Stripe call waits for the commit."""
    if quest.payment_intent_id:
        transaction.on_commit(lambda: _safely(release, quest.pk))


def _safely(fn, *args) -> None:
    try:
        fn(*args)
    except Exception:  # money must never break the quest flow
        logger.exception("Stripe step %s failed", fn.__name__)


# --- Transfers (SID-141) ---------------------------------------------------------------------------


def _stood_in(role: str, route: Route) -> bool:
    from quests.helper import helper_step_by

    return (
        route.actor == Route.Actor.STAND_IN if role == LedgerEntry.Role.SCOUT else helper_step_by(route) == "STAND_IN"
    )


def _mark(entry: LedgerEntry, status: str, note: str, transfer_id: str = "") -> None:
    entry.status, entry.note = status, note
    if transfer_id:
        entry.stripe_transfer_id = transfer_id
    entry.save(update_fields=["status", "note", "stripe_transfer_id", "updated_at"])


def pay_out(quest_id) -> None:
    """Turn the ALLOCATED rows of a captured quest into Transfers. Safe to call again: a row that is
    already TRANSFERRED is skipped, and Stripe sees the same idempotency key for the same row."""
    quest = Quest.objects.get(pk=quest_id)
    if quest.payment_status != PS.CAPTURED or not quest.payment_intent_id:
        return  # ledger only: nothing was captured, so there is nothing to transfer
    route = quest.routes.filter(status=Route.Status.ACCEPTED).select_related("scout", "helper_contact").first()
    entries = list(
        LedgerEntry.objects.filter(quest=quest, status__in=[LedgerEntry.Status.ALLOCATED, LedgerEntry.Status.FAILED])
        .select_related("recipient_user", "recipient_contact")
        .order_by("recipient_role")
    )
    if route is None or not entries:
        return
    charge = None
    for entry in entries:
        role = entry.recipient_role
        account = (entry.recipient_user.stripe_account_id if entry.recipient_user else "") or (
            entry.recipient_contact.stripe_account_id if entry.recipient_contact else ""
        )
        if _stood_in(role, route):
            _mark(entry, LedgerEntry.Status.ALLOCATED, "stand_in_not_paid")
            _transferred_event(quest, entry, paid=False, reason="An AI stand-in acted for this role, so it isn't paid.")
            continue
        if not account:
            _mark(entry, LedgerEntry.Status.UNCLAIMED, "no_connected_account")
            _transferred_event(
                quest, entry, paid=False, reason="No connected account yet: the share waits to be claimed."
            )
            continue
        try:
            if charge is None:
                charge = stripe_api.request("GET", f"/payment_intents/{quest.payment_intent_id}")["latest_charge"]
            ready = stripe_api.request("GET", f"/accounts/{account}")
            if (ready.get("capabilities") or {}).get("transfers") != "active":
                _mark(entry, LedgerEntry.Status.UNCLAIMED, "account_not_ready")
                _transferred_event(quest, entry, paid=False, reason="The connected account can't receive money yet.")
                continue
            transfer = stripe_api.request(
                "POST",
                "/transfers",
                {
                    "amount": entry.amount_cents,
                    "currency": entry.currency.lower(),
                    "destination": account,
                    "source_transaction": charge,
                    "transfer_group": str(quest.pk),
                    "metadata[quest_id]": str(quest.pk),
                    "metadata[role]": role,
                },
                idempotency_key=f"quest:{quest.pk}:transfer:{role}",
            )
        except stripe_api.StripeError as exc:
            if exc.connect:
                # Connect isn't enabled on the platform: record it on the ledger and skip, the quest is fine.
                _mark(entry, LedgerEntry.Status.UNCLAIMED, "connect_unavailable")
                _transferred_event(
                    quest, entry, paid=False, reason="Stripe Connect isn't available, so no transfer was made."
                )
            else:
                logger.warning("Transfer failed for quest %s role %s: %s", quest.pk, role, exc)
                _mark(entry, LedgerEntry.Status.FAILED, (exc.code or "stripe_error")[:80])
                _transferred_event(quest, entry, paid=False, reason="The transfer failed; it can be retried.")
            continue
        _mark(entry, LedgerEntry.Status.TRANSFERRED, "", transfer["id"])
        _transferred_event(quest, entry, paid=True, reason="")


def _transferred_event(quest: Quest, entry: LedgerEntry, *, paid: bool, reason: str) -> None:
    who = "Helper" if entry.recipient_role == LedgerEntry.Role.HELPER else "Scout"
    money = f"${entry.amount_cents / 100:,.2f} {entry.currency}"
    _event(
        quest,
        EventType.REWARD_TRANSFERRED,
        f"{money} sent to the {who} (Stripe test mode)." if paid else f"{money} for the {who} not sent. {reason}",
        {
            "role": entry.recipient_role,
            "amount_cents": entry.amount_cents,
            "currency": entry.currency,
            "status": entry.status,
            "paid": paid,
            "note": entry.note or None,
            "transfer": entry.stripe_transfer_id or None,
        },
    )
