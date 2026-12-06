"""Stripe test-mode payments for cash quests (SID-137, SID-138; the Transfers are in payouts.py).

The bounty is held on the Requester's card (a PaymentIntent with manual capture) before any Scout is
asked, charged only once both people confirm (COMPLETED), and released if the quest is cancelled or
expires. The Requester is never charged for a favor that didn't happen.

- No Stripe key: nothing here runs (`required()` is False) and the simulated ledger is the whole story.
- Payment state lives on the Quest (`payment_status`, `payment_intent_id`), apart from quest state.
  Nothing here moves a quest: the state machine stays the only writer of `Quest.status`.
- Every Stripe call carries an idempotency key `quest:{id}:{step}`. `apply_intent` writes one event
  per change and never moves backwards, so the synchronous response, a webhook and a retry can all
  report the same PaymentIntent, in any order.
- Capture and release run after the commit, in the background. If Stripe is down, the `timeouts`
  worker retries them every STRIPE_RETRY_S seconds (`retry_due`).
"""

from __future__ import annotations

import logging
import re
import threading
from datetime import timedelta

from django.conf import settings
from django.db import close_old_connections, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.errors import PaymentDeclined, PaymentRequired, PaymentUnavailable
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.models import Event, Quest
from rewards import payouts
from rewards import stripe_gateway as gateway
from rewards.ledger import paren, test_label
from rewards.models import LedgerEntry
from rewards.split import money_text

logger = logging.getLogger(__name__)

PS, QS = Quest.PaymentStatus, Quest.Status
# Payment state only moves forward. Equal ranks may replace each other (a declined card, then a retry).
_RANK = {PS.NONE: 0, PS.REQUIRES_PAYMENT: 1, PS.FAILED: 1, PS.AUTHORIZED: 2, PS.CAPTURED: 3, PS.RELEASED: 3}
_FROM_STRIPE = {
    "requires_payment_method": PS.REQUIRES_PAYMENT,
    "requires_confirmation": PS.REQUIRES_PAYMENT,
    "requires_action": PS.REQUIRES_PAYMENT,
    "processing": PS.REQUIRES_PAYMENT,
    "requires_capture": PS.AUTHORIZED,
    "succeeded": PS.CAPTURED,
    "canceled": PS.RELEASED,
}
_PAYMENT_FIELDS = ["payment_intent_id", "payment_status", "payment_charge_id", "payment_error", "payment_retry_at"]
_TEST_CARD = re.compile(r"^pm_card_[A-Za-z0-9_]+$")
_PRE_AUTH = (PS.REQUIRES_PAYMENT, PS.FAILED)
_TO_SEND = (LedgerEntry.Status.ALLOCATED, LedgerEntry.Status.FAILED)


def required(quest: Quest) -> bool:
    """Does this quest need a card hold before dispatch? Only cash quests, only with a Stripe key."""
    return gateway.enabled() and quest.reward_type == Quest.RewardType.CASH and quest.reward_cents > 0


def _status_for(intent: dict) -> str:
    status = _FROM_STRIPE.get(intent.get("status", ""), PS.REQUIRES_PAYMENT)
    if status == PS.REQUIRES_PAYMENT and intent.get("last_payment_error"):
        return PS.FAILED
    return status


def _decline_reason(intent: dict) -> str:
    message = (intent.get("last_payment_error") or {}).get("message") or "The card was declined."
    return sanitize_text(" ".join(message.split()))[:200]


def _charge_id(intent: dict) -> str:
    charge = intent.get("latest_charge") or ""
    return charge.get("id", "") if isinstance(charge, dict) else charge


def _later() -> timezone.datetime:
    return timezone.now() + timedelta(seconds=settings.STRIPE_RETRY_S)


def needs_work(quest: Quest) -> bool:
    """Stripe work the quest's state still calls for: charge a completed quest, release an ended one."""
    if not quest.payment_intent_id:
        return False
    if quest.status == QS.COMPLETED:
        if quest.payment_status == PS.CAPTURED:  # shares still to send (not those waiting on a person)
            return LedgerEntry.objects.filter(quest=quest, status__in=_TO_SEND).exists()
        return quest.payment_status == PS.AUTHORIZED
    if quest.status in (QS.CANCELLED, QS.EXPIRED):
        return quest.payment_status in (*_PRE_AUTH, PS.AUTHORIZED)
    return False


# --- Recording what Stripe says ---------------------------------------------------------------------


def apply_intent(quest_id, intent: dict, *, source: str) -> Quest:
    """Record the state of the quest's PaymentIntent. Idempotent and order-independent."""
    if intent.get("livemode"):
        raise gateway.Unavailable("Live-mode PaymentIntent refused.")
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest_id)
        if not intent.get("id") or intent.get("id") != quest.payment_intent_id:
            return quest  # an intent this quest no longer uses
        old, new, charge = quest.payment_status, _status_for(intent), _charge_id(intent)
        same = new == old and (new != PS.FAILED or charge == quest.payment_charge_id)
        if same or _RANK[new] < _RANK[old]:
            return quest
        quest.payment_status = new
        quest.payment_charge_id = charge or quest.payment_charge_id
        quest.payment_error = _decline_reason(intent) if new == PS.FAILED else ""
        if new in (PS.CAPTURED, PS.RELEASED):
            quest.payment_retry_at = None
        quest.save(update_fields=[*_PAYMENT_FIELDS, "updated_at"])
        _record(quest, old, new, intent, source)
        return quest


def _record(quest: Quest, old: str, new: str, intent: dict, source: str) -> None:
    money = money_text(quest.reward_cents, quest.currency)
    if new == PS.AUTHORIZED:
        kind, summary = (
            EventType.PAYMENT_AUTHORIZED,
            (
                f"{money} held on the Requester's card{paren('Stripe test mode')}. "
                "It's charged only when the favor is done."
            ),
        )
    elif new == PS.FAILED:
        kind, summary = EventType.PAYMENT_FAILED, f"Card declined{paren('Stripe test mode')}: {quest.payment_error}"
    elif new == PS.CAPTURED:
        charged = _charged_cents(quest, intent)
        if charged < quest.reward_cents:
            summary = (
                f"Charged {money_text(charged, quest.currency)} of the {money} held{paren('Stripe test mode')}: "
                "both people confirmed. The rest was released: an AI stand-in's step earns no share."
            )
        else:
            summary = f"Charged {money}{paren('Stripe test mode')}: both people confirmed."
        kind = EventType.PAYMENT_CAPTURED
    elif new == PS.RELEASED:
        if old == PS.AUTHORIZED:
            if quest.status in (QS.CANCELLED, QS.EXPIRED):
                why = f"the quest {_ending(quest)}"
            elif source == "unearned":
                why = "no share was earned"
            else:
                why = "the hold expired"
            summary = f"Card hold of {money} released{paren('Stripe test mode')}: {why}. Nothing was charged."
        else:
            summary = f"Payment request closed{paren('Stripe test mode')}. Nothing was charged."
        kind = EventType.PAYMENT_RELEASED
    else:
        return  # REQUIRES_PAYMENT: nothing happened yet worth a line on the timeline
    record_event(
        quest=quest,
        type=kind,
        actor="stripe",
        actor_kind=Event.ActorKind.SYSTEM,
        summary=summary,
        data={
            "intent": quest.payment_intent_id,
            "status": new,
            "amount_cents": _charged_cents(quest, intent) if new == PS.CAPTURED else quest.reward_cents,
            "currency": quest.currency,
            "test_mode": True,
            "source": source,
            "cancellation_reason": intent.get("cancellation_reason") if new == PS.RELEASED else None,
        },
    )


def _charged_cents(quest: Quest, intent: dict) -> int:
    received = intent.get("amount_received")
    return received if isinstance(received, int) and 0 < received <= quest.reward_cents else quest.reward_cents


def _ending(quest: Quest) -> str:
    return "was cancelled" if quest.status == QS.CANCELLED else "expired"


# --- Before dispatch: hold the bounty -----------------------------------------------------------------


def _now_or_503(fn, *args, **kwargs) -> dict:
    """A Stripe call made while the Requester waits: Stripe being down is a 503, not a crash."""
    try:
        return fn(*args, **kwargs)
    except gateway.Unavailable as exc:
        raise PaymentUnavailable() from exc


def prepare(quest: Quest, *, test_card: str | None = None) -> tuple[Quest, dict | None]:
    """Make sure the quest has a PaymentIntent for its bounty, and confirm it server-side with a Stripe
    test PaymentMethod if `test_card` is given (e.g. pm_card_visa). Returns (quest, latest intent)."""
    if not required(quest):
        return quest, None
    if test_card and not _TEST_CARD.match(test_card):
        raise ValidationError({"test_card": ["Use a Stripe test PaymentMethod such as pm_card_visa."]})
    intent = None
    with transaction.atomic():
        quest = Quest.objects.select_for_update().get(pk=quest.pk)
        if quest.payment_status in (PS.AUTHORIZED, PS.CAPTURED) or quest.is_final:
            return quest, None
        fresh = not quest.payment_intent_id or quest.payment_status == PS.RELEASED  # none yet, or it expired
        if fresh and quest.status != QS.CREATED:
            return quest, None  # dispatched before Stripe was configured: nothing to hold now
        if fresh:
            key = f"quest:{quest.pk}:pi" + (f":after:{quest.payment_intent_id}" if quest.payment_intent_id else "")
            intent = _now_or_503(
                gateway.create_intent,
                amount_cents=quest.reward_cents,
                currency=quest.currency,
                quest_id=str(quest.pk),
                description=f"OneAway quest {quest.pk} (Stripe test mode)",
                idempotency_key=key,
            )
            quest.payment_intent_id = intent["id"]
            quest.payment_status, quest.payment_charge_id, quest.payment_error = PS.REQUIRES_PAYMENT, "", ""
            quest.save(update_fields=[*_PAYMENT_FIELDS, "updated_at"])
    if test_card:
        try:
            intent = gateway.confirm_intent(
                quest.payment_intent_id,
                payment_method=test_card,
                idempotency_key=f"quest:{quest.pk}:confirm:{test_card}",
            )
        except (gateway.Declined, gateway.Conflict):
            intent = _now_or_503(gateway.retrieve_intent, quest.payment_intent_id)  # read the decline back
        except gateway.Unavailable as exc:
            raise PaymentUnavailable() from exc
        quest = apply_intent(quest.pk, intent, source="confirm")
    return quest, intent


def refresh(quest: Quest) -> tuple[Quest, dict | None]:
    """Read the PaymentIntent back from Stripe: the fallback when a webhook hasn't arrived (or never will)."""
    if not (gateway.enabled() and quest.payment_intent_id) or quest.payment_status in (PS.CAPTURED, PS.RELEASED):
        return quest, None
    intent = _now_or_503(gateway.retrieve_intent, quest.payment_intent_id)
    return apply_intent(quest.pk, intent, source="poll"), intent


def require_authorized(quest: Quest) -> None:
    """Dispatch gate (SID-137): a cash quest asks nobody until its bounty is held on a card."""
    if not required(quest):
        return
    quest.refresh_from_db(fields=_PAYMENT_FIELDS)
    if quest.payment_status == PS.AUTHORIZED:
        return
    if quest.payment_intent_id:
        quest, _ = refresh(quest)
    if quest.payment_status in (PS.NONE, PS.REQUIRES_PAYMENT, PS.RELEASED) and settings.STRIPE_DEMO_CARD:
        quest, _ = prepare(quest, test_card=settings.STRIPE_DEMO_CARD)  # stage: one button, no card form
    if quest.payment_status == PS.AUTHORIZED:
        return
    if quest.payment_status == PS.FAILED:
        raise PaymentDeclined(f"{quest.payment_error} Nobody was asked. Try another card.")
    money = money_text(quest.reward_cents, quest.currency)
    raise PaymentRequired(
        f"Put a card down for the {money} bounty first{paren('Stripe test mode')}. "
        "It's charged only when the favor is done."
    )


# --- After the quest ends: charge or release ------------------------------------------------------------


def on_final(quest: Quest) -> None:
    """Inside the transition to COMPLETED / CANCELLED / EXPIRED (quest row locked): charge or release the
    hold after the commit. The retry stamp means the worker picks it up if that first try fails."""
    if not needs_work(quest):
        return
    Quest.objects.filter(pk=quest.pk).update(payment_retry_at=_later())
    transaction.on_commit(lambda: kick(quest.pk))


def kick(quest_id) -> None:
    """Do the quest's Stripe work now, off the request thread (inline in tests)."""
    if not gateway.enabled():
        return
    if settings.QUEST_RUN_INLINE:
        sync(quest_id)
        return
    threading.Thread(target=_background, args=(quest_id,), daemon=True, name=f"payment-{quest_id}").start()


def _background(quest_id) -> None:
    try:
        sync(quest_id)
    except Exception:
        logger.exception("Payment work failed for quest %s", quest_id)
    finally:
        close_old_connections()


def sync(quest_id) -> None:
    """Whatever Stripe work the quest's state calls for. Safe to call any time, any number of times."""
    quest = Quest.objects.get(pk=quest_id)
    try:
        if quest.status == QS.COMPLETED:
            _capture(quest)
            payouts.transfer_rows(quest_id)  # SID-141: one Transfer per share, once captured
        elif quest.status in (QS.CANCELLED, QS.EXPIRED):
            _release(quest)
    except gateway.Unavailable as exc:
        logger.warning("Stripe work for quest %s will be retried: %s", quest_id, exc.message)
        Quest.objects.filter(pk=quest_id).update(payment_retry_at=_later())
        return
    quest.refresh_from_db(fields=_PAYMENT_FIELDS + ["status"])
    if not needs_work(quest) and quest.payment_retry_at is not None:
        Quest.objects.filter(pk=quest_id).update(payment_retry_at=None)


def _capture(quest: Quest) -> None:
    if quest.payment_status in _PRE_AUTH:
        quest, _ = _read_back(quest)  # a missed webhook: Stripe may already hold it
    if quest.payment_status != PS.AUTHORIZED:
        return  # never held, released (the hold expired) or already charged
    from rewards.ledger import payable_cents

    # Only earned shares are charged: a share an AI stand-in answered for isn't given, so it isn't taken.
    owed = payable_cents(quest.pk)
    try:
        if owed <= 0:
            intent = gateway.cancel_intent(quest.payment_intent_id, idempotency_key=f"quest:{quest.pk}:cancel")
        else:
            intent = gateway.capture_intent(
                quest.payment_intent_id,
                idempotency_key=f"quest:{quest.pk}:capture",
                amount_cents=owed if owed < quest.reward_cents else None,
            )
    except (gateway.Conflict, gateway.Declined):
        intent = gateway.retrieve_intent(quest.payment_intent_id)
    apply_intent(quest.pk, intent, source="capture" if owed > 0 else "unearned")


def _release(quest: Quest) -> None:
    if quest.payment_status not in (*_PRE_AUTH, PS.AUTHORIZED):
        return
    try:
        intent = gateway.cancel_intent(quest.payment_intent_id, idempotency_key=f"quest:{quest.pk}:cancel")
    except (gateway.Conflict, gateway.Declined):
        intent = gateway.retrieve_intent(quest.payment_intent_id)
    apply_intent(quest.pk, intent, source="release")


def _read_back(quest: Quest) -> tuple[Quest, dict]:
    intent = gateway.retrieve_intent(quest.payment_intent_id)
    return apply_intent(quest.pk, intent, source="poll"), intent


def retry_due(limit: int = 10) -> int:
    """Worker sweep: retry captures/releases whose first try failed. Each quest is claimed (its next
    try pushed back) before the call, so two workers never work on the same quest at once."""
    if not gateway.enabled():
        return 0
    with transaction.atomic():
        due = list(
            Quest.objects.select_for_update(skip_locked=True)
            .filter(payment_retry_at__lte=timezone.now())
            .exclude(payment_intent_id="")
            .order_by("payment_retry_at")
            .values_list("pk", flat=True)[:limit]
        )
        Quest.objects.filter(pk__in=due).update(payment_retry_at=_later())
    for quest_id in due:
        try:
            sync(quest_id)
        except Exception:  # one bad quest must not stop the sweep
            logger.exception("Payment retry failed for quest %s", quest_id)
    return len(due)


# --- What clients see ---------------------------------------------------------------------------------


def _message(quest: Quest, needed: bool) -> str:
    money = money_text(quest.reward_cents, quest.currency)
    if quest.reward_type != Quest.RewardType.CASH or not quest.reward_cents:
        return "No payment needed."
    if not needed and quest.payment_status == PS.NONE:
        return "Simulated reward: no card needed." if test_label() else "No card needed."
    return {
        PS.NONE: f"Put a card down: {money} is held, and charged only when the favor is done.",
        PS.REQUIRES_PAYMENT: f"Put a card down: {money} is held, and charged only when the favor is done.",
        PS.FAILED: f"{quest.payment_error} Try another card.",
        PS.AUTHORIZED: f"{money} held on your card. It's charged only when the favor is done.",
        PS.CAPTURED: f"Charged {money_text(_earned_cents(quest), quest.currency)}.",
        PS.RELEASED: "The hold was released. Nothing was charged.",
    }[quest.payment_status]


def _earned_cents(quest: Quest) -> int:
    """What was charged for a completed quest: every share except the ones withheld."""
    rows = list(quest.ledger_entries.all())
    if not rows:
        return quest.reward_cents
    return sum(
        row.amount_cents for row in rows if row.status not in (LedgerEntry.Status.WITHHELD, LedgerEntry.Status.VOID)
    )


def view(quest: Quest, intent: dict | None = None, *, for_requester: bool = False) -> dict:
    """Payment state for clients. The client secret goes only to the Requester, and only while their
    card is still needed."""
    needed = required(quest)
    wants_card = needed and quest.status == QS.CREATED and quest.payment_status in (PS.NONE, *_PRE_AUTH)
    body = {
        "required": needed,
        "status": quest.payment_status,
        "test_mode": True,
        "amount_cents": quest.reward_cents,
        "currency": quest.currency,
        "intent_id": quest.payment_intent_id or None,
        "error": quest.payment_error or None,
        "message": _message(quest, needed),
        "label": test_label(),
        "shares": [payouts.share_view(row) for row in quest.ledger_entries.order_by("recipient_role")],
    }
    if for_requester:
        body["client_secret"] = (intent or {}).get("client_secret") if wants_card else None
        body["publishable_key"] = settings.STRIPE_PUBLISHABLE_KEY or None
    return body


def requester_view(quest: Quest, *, create: bool, test_card: str | None = None) -> dict:
    """GET/POST /api/quests/{id}/payment. POST creates the hold (and confirms it with a test card);
    both read the PaymentIntent back so a missed webhook never leaves the screen stale."""
    intent = None
    if create:
        quest, intent = prepare(quest, test_card=test_card)
    if intent is None and quest.payment_status in _PRE_AUTH:
        quest, intent = refresh(quest)  # also hands back the client secret the card form needs
    return view(quest, intent, for_requester=True)
