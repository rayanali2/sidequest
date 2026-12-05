"""Who receives the shares, and the Transfers that pay them (SID-139..141). Stripe test mode only.

Once the Requester's hold is captured (payments.py) and the split is written (ledger.py), each share
goes out as one Transfer from the platform to the recipient's connected account, tied to the charge
(`source_transaction`), so test funds never have to be "available" first.

- A recipient with no ready account: the share waits as UNCLAIMED, labeled honestly, and is paid as
  soon as their account is ready. Scouts connect from /api/me/payouts; Helpers from the claim on their
  own link once the quest is done (accepting and doing the favor never need Stripe).
- STRIPE_DEMO_PAYOUTS (stage only): a pre-verified test account is made on the spot instead.
- Each Transfer is keyed `quest:{id}:transfer:{role}` and made under the ledger row's lock, so retries,
  webhooks and a second worker never pay twice. Amounts come from the ledger (the split function).
- Stripe's fees are absorbed by the platform in test mode: the Helper and Scout get the full split.
- When an AI stand-in handled a step, the share still goes to that person (the open SID-93 decision).
"""

from __future__ import annotations

import logging
import time

from django.conf import settings
from django.db import IntegrityError, transaction

from contacts import identity
from contacts.models import Contact, Suppression
from core.errors import InvalidTransition, PaymentUnavailable
from core.messaging import send_email
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Event, Invite, Quest, Route
from rewards import stripe_gateway as gateway
from rewards.ledger import dot, labels_on, paren, test_label
from rewards.models import LedgerEntry, PayoutAccount
from rewards.split import money_text

logger = logging.getLogger(__name__)

LS = LedgerEntry.Status
PAYABLE = (LS.ALLOCATED, LS.FAILED, LS.UNCLAIMED)


# --- Whose account ----------------------------------------------------------------------------------


def person_key_user(user) -> str:
    return identity.primary_hash(user.email, None) or f"user:{user.pk}"


def person_key_contact(contact: Contact) -> str:
    return contact.contact_hash or f"contact:{contact.pk}"


def _row_key(row: LedgerEntry) -> str | None:
    if row.recipient_role == LedgerEntry.Role.SCOUT and row.recipient_user is not None:
        return person_key_user(row.recipient_user)
    if row.recipient_role == LedgerEntry.Role.HELPER and row.recipient_contact is not None:
        return person_key_contact(row.recipient_contact)
    return None


def account_for_user(user) -> PayoutAccount | None:
    return PayoutAccount.objects.filter(person_hash=person_key_user(user)).first()


def _row_name(row: LedgerEntry) -> str:
    person = row.recipient_user if row.recipient_role == LedgerEntry.Role.SCOUT else row.recipient_contact
    name = (getattr(person, "display_name", "") or "").split()
    return name[0] if name else ("the Scout" if row.recipient_role == LedgerEntry.Role.SCOUT else "the Helper")


def _readiness(data: dict) -> dict:
    capabilities = data.get("capabilities") or {}
    return {
        "transfers_ready": capabilities.get("transfers") == "active",
        "details_submitted": bool(data.get("details_submitted")),
        "payouts_enabled": bool(data.get("payouts_enabled")),
    }


# --- Connecting an account --------------------------------------------------------------------------


def account_view(account: PayoutAccount | None, *, onboarding_url: str | None = None) -> dict:
    status = "NONE" if account is None else ("READY" if account.transfers_ready else "PENDING")
    return {"status": status, "onboarding_url": onboarding_url, "test_mode": True, "label": test_label()}


def onboard(*, user=None, contact: Contact | None = None) -> dict:
    """The person's Express account (made once, reused across roles) and a fresh onboarding link."""
    if not gateway.enabled():
        raise PaymentUnavailable("Stripe isn't set up here, so there's nothing to connect yet.")
    key = person_key_user(user) if user is not None else person_key_contact(contact)
    account = PayoutAccount.objects.filter(person_hash=key).first()
    if account is None:
        try:
            data = gateway.create_express_account(
                idempotency_key=f"payout:{key}:express",
                metadata={"app": "oneaway", "first_role": "scout" if user is not None else "helper"},
            )
        except gateway.StripeFailure as exc:
            raise PaymentUnavailable() from exc
        try:
            account, _ = PayoutAccount.objects.get_or_create(
                person_hash=key,
                defaults={"stripe_account_id": data["id"], "user": user, "contact": contact, **_readiness(data)},
            )
        except IntegrityError:  # a second tap won the race; same Stripe account either way
            account = PayoutAccount.objects.get(person_hash=key)
    if account.transfers_ready:
        return account_view(account)
    back = settings.STRIPE_CONNECT_RETURN_URL
    try:
        link = gateway.onboarding_link(
            account.stripe_account_id, refresh_url=f"{back}?state=refresh", return_url=f"{back}?state=done"
        )
    except gateway.StripeFailure as exc:
        raise PaymentUnavailable() from exc
    return account_view(account, onboarding_url=link["url"])


def refresh(account: PayoutAccount | None) -> PayoutAccount | None:
    """Read readiness back from Stripe: the fallback when account.updated hasn't arrived."""
    if account is None or account.transfers_ready or not gateway.enabled():
        return account
    try:
        return apply_account(gateway.retrieve_account(account.stripe_account_id)) or account
    except gateway.StripeFailure:
        return account


def apply_account(data: dict) -> PayoutAccount | None:
    """account.updated or a read-back: store readiness; once ready, pay whatever waited for it."""
    with transaction.atomic():
        account = PayoutAccount.objects.select_for_update().filter(stripe_account_id=data.get("id") or "-").first()
        if account is None:
            return None
        was_ready = account.transfers_ready
        for field, value in _readiness(data).items():
            setattr(account, field, value)
        account.save(update_fields=["transfers_ready", "details_submitted", "payouts_enabled", "updated_at"])
        if account.transfers_ready and not was_ready:
            transaction.on_commit(lambda: pay_waiting(account.person_hash))
    return account


def pay_waiting(person_hash: str) -> int:
    """Kick the Transfers for every share that waited on this person. Returns how many quests."""
    from rewards.payments import kick

    waiting = LedgerEntry.objects.filter(status__in=(LS.UNCLAIMED, LS.FAILED)).select_related(
        "recipient_user", "recipient_contact"
    )
    quests = {row.quest_id for row in waiting if _row_key(row) == person_hash}
    for quest_id in quests:
        kick(quest_id)
    return len(quests)


def status_for_user(user) -> dict:
    """GET /api/me/payouts: the Scout's account, read back from Stripe while it's still pending."""
    account = refresh(account_for_user(user))
    if account is not None and account.transfers_ready:
        pay_waiting(account.person_hash)
    return account_view(account)


# --- The Helper's claim (SID-140) -----------------------------------------------------------------------


def share_view(row: LedgerEntry | None) -> dict | None:
    if row is None:
        return None
    labels = {
        LS.PENDING: "pending",
        LS.ALLOCATED: "on its way" if gateway.enabled() or not labels_on() else "simulated",
        LS.UNCLAIMED: "unclaimed",
        LS.TRANSFERRED: "sent",
        LS.FAILED: "retrying",
        LS.REVERSED: "reversed",
        LS.WITHHELD: "not given, an AI stand-in answered",
        LS.VOID: "not paid",
    }
    role = "Helper" if row.recipient_role == LedgerEntry.Role.HELPER else "Scout"
    state = labels[row.status]
    return {
        "role": row.recipient_role,
        "amount_cents": row.amount_cents,
        "currency": row.currency,
        "simulated": True,  # Stripe test mode at most: never real money
        "status": row.status,
        "transfer_id": row.stripe_transfer_id or None,
        # Without Stripe the share is only a ledger line: "simulated" says it all.
        "label": f"{role} share: {money_text(row.amount_cents, row.currency)} · {state}"
        + (dot("Stripe test mode") if gateway.enabled() else ""),
    }


def _claim_view(row: LedgerEntry, account: PayoutAccount | None, *, onboarding_url: str | None = None) -> dict:
    ready = account is not None and account.transfers_ready
    return {
        "share": share_view(row),
        "account": account_view(account, onboarding_url=onboarding_url),
        "can_claim": gateway.enabled() and row.status in PAYABLE and not ready,
    }


def claim_card(quest: Quest, route: Route) -> dict | None:
    """On the Helper's card once the quest is done: their share and whether to offer "Claim". No Stripe call."""
    row = LedgerEntry.objects.filter(quest=quest, recipient_role=LedgerEntry.Role.HELPER).first()
    if row is None or route.helper_contact is None:
        return None
    return _claim_view(row, PayoutAccount.objects.filter(person_hash=person_key_contact(route.helper_contact)).first())


def claim(quest: Quest, route: Route, *, start: bool) -> dict:
    """The Helper's reward after a completed quest: `start` opens Stripe's onboarding for them;
    otherwise their account is read back and anything waiting is paid."""
    if quest.status != Quest.Status.COMPLETED:
        raise InvalidTransition("The reward can be claimed once the quest is done.")
    row = LedgerEntry.objects.filter(quest=quest, recipient_role=LedgerEntry.Role.HELPER).first()
    if row is None:
        raise InvalidTransition("This quest has no cash reward to claim.")
    contact = route.helper_contact
    account = refresh(PayoutAccount.objects.filter(person_hash=person_key_contact(contact)).first())
    if account is not None and account.transfers_ready:
        if row.status in PAYABLE:
            # Ready but not paid yet (e.g. no webhook). This share is sent here, in the request, so the
            # answer the Helper is looking at says what happened; the rest of their shares follow in the
            # background. A share that fails is marked for the retry worker as usual.
            if quest.payment_status == Quest.PaymentStatus.CAPTURED:
                _pay(quest, row.pk)
            pay_waiting(account.person_hash)
            row.refresh_from_db()
        return _claim_view(row, account)
    if start and row.status in PAYABLE:
        url = onboard(contact=contact)["onboarding_url"]
        account = PayoutAccount.objects.filter(person_hash=person_key_contact(contact)).first()
        return _claim_view(row, account, onboarding_url=url)
    return _claim_view(row, account)


# --- The Transfers (SID-141) ---------------------------------------------------------------------------


def transfer_rows(quest_id) -> None:
    """Pay each share of a captured quest that isn't paid yet. Raises gateway.Unavailable when a Transfer
    should be retried later (the caller schedules the retry)."""
    quest = Quest.objects.get(pk=quest_id)
    if quest.payment_status != Quest.PaymentStatus.CAPTURED:
        return
    retry = False
    for row_id in LedgerEntry.objects.filter(quest=quest, status__in=PAYABLE).values_list("pk", flat=True):
        retry |= _pay(quest, row_id)
    if retry:
        raise gateway.Unavailable("A reward Transfer will be retried.")


def _pay(quest: Quest, row_id) -> bool:
    """One share, under its row lock. Returns True if it should be retried."""
    with transaction.atomic():
        row = LedgerEntry.objects.select_for_update().get(pk=row_id)  # no join: lock this row only
        if row.status not in PAYABLE:
            return False
        account = _payable_account(row)
        if account is None:
            if row.status != LS.UNCLAIMED:
                row.status = LS.UNCLAIMED
                row.save(update_fields=["status", "updated_at"])
                _record_unclaimed(quest, row)
            return False
        try:
            transfer = gateway.create_transfer(
                amount_cents=row.amount_cents,
                currency=row.currency,
                destination=account.stripe_account_id,
                transfer_group=f"quest_{quest.pk}",
                source_transaction=quest.payment_charge_id,
                metadata={"quest_id": str(quest.pk), "role": row.recipient_role, "ledger_id": str(row.pk)},
                idempotency_key=_transfer_key(quest, row),
            )
        except gateway.StripeFailure as exc:
            logger.warning("Transfer for %s on quest %s failed: %s", row.recipient_role, quest.pk, exc.message)
            first_failure = row.status != LS.FAILED
            row.status = LS.FAILED
            if isinstance(exc, (gateway.Refused, gateway.Conflict, gateway.Declined)):
                row.transfer_attempt += 1  # Stripe said no and created nothing: the next try gets a new key
            row.save(update_fields=["status", "transfer_attempt", "updated_at"])
            if first_failure:
                _record(
                    quest,
                    EventType.REWARD_TRANSFER_FAILED,
                    f"{_row_name(row)}'s {money_text(row.amount_cents, row.currency)} didn't go through yet"
                    f"{paren('Stripe test mode')}. Retrying.",
                    row,
                )
            return True
        _mark_transferred(quest, row, transfer["id"])
        return False


def _transfer_key(quest: Quest, row: LedgerEntry) -> str:
    key = f"quest:{quest.pk}:transfer:{row.recipient_role}"
    return f"{key}:{row.transfer_attempt}" if row.transfer_attempt else key


def _payable_account(row: LedgerEntry) -> PayoutAccount | None:
    key = _row_key(row)
    if key is None:
        return None
    account = refresh(PayoutAccount.objects.filter(person_hash=key).first())
    if account is not None and (account.transfers_ready or account.kind == PayoutAccount.Kind.DEMO):
        return account  # a demo account still verifying: try; Stripe says no until it's ready
    if account is None and settings.STRIPE_DEMO_PAYOUTS:
        return _demo_account(row, key)
    return None


def _demo_account(row: LedgerEntry, key: str) -> PayoutAccount | None:
    person = row.recipient_user if row.recipient_role == LedgerEntry.Role.SCOUT else row.recipient_contact
    first, _, last = (getattr(person, "display_name", "") or "").strip().partition(" ")
    try:
        data = gateway.create_demo_account(
            first_name=first or "Test",
            last_name=last or "Recipient",
            idempotency_key=f"payout:{key}:demo",
            metadata={"app": "oneaway", "demo": "true"},
        )
    except gateway.StripeFailure as exc:  # e.g. Connect not enabled on the platform: the share waits
        logger.warning("Demo payout account not created: %s", exc.message)
        return None
    for _ in range(3):  # Stripe verifies its test identity data in a moment; give it that moment
        if _readiness(data)["transfers_ready"]:
            break
        time.sleep(1)
        try:
            data = gateway.retrieve_account(data["id"])
        except gateway.StripeFailure:
            break
    account, _ = PayoutAccount.objects.get_or_create(
        person_hash=key,
        defaults={
            "stripe_account_id": data["id"],
            "kind": PayoutAccount.Kind.DEMO,
            "user": row.recipient_user,
            "contact": row.recipient_contact,
            **_readiness(data),
        },
    )
    return account


def _mark_transferred(quest: Quest, row: LedgerEntry, transfer_id: str) -> None:
    row.status, row.stripe_transfer_id = LS.TRANSFERRED, transfer_id
    row.save(update_fields=["status", "stripe_transfer_id", "updated_at"])
    _record(
        quest,
        EventType.REWARD_TRANSFERRED,
        f"{money_text(row.amount_cents, row.currency)} sent to {_row_name(row)}{paren('Stripe test mode')}.",
        row,
    )


def _record(quest: Quest, kind: str, summary: str, row: LedgerEntry, **extra) -> None:
    record_event(
        quest=quest,
        type=kind,
        actor="stripe",
        actor_kind=Event.ActorKind.SYSTEM,
        summary=summary,
        data={
            "role": row.recipient_role,
            "amount_cents": row.amount_cents,
            "currency": row.currency,
            "transfer": row.stripe_transfer_id or None,
            "test_mode": True,
        }
        | extra,
    )


def _record_unclaimed(quest: Quest, row: LedgerEntry) -> None:
    money = money_text(row.amount_cents, row.currency)
    how = "from their link" if row.recipient_role == LedgerEntry.Role.HELPER else "in the app"
    _record(
        quest,
        EventType.REWARD_UNCLAIMED,
        f"{_row_name(row)}'s {money} is waiting until they connect Stripe {how}{paren('test mode')}.",
        row,
    )
    if row.recipient_role == LedgerEntry.Role.HELPER:
        transaction.on_commit(lambda: _email_claim_link(quest.pk, row.pk))


def _email_claim_link(quest_id, row_id) -> None:
    """Tell the Helper their share is waiting, with a fresh link to their page. Not if they opted out."""
    from quests.tokens import invite_url, mint_invite

    row = LedgerEntry.objects.select_related("recipient_contact").get(pk=row_id)
    contact = row.recipient_contact
    if contact is None or not contact.email or Suppression.is_suppressed(contact.identifier_hashes()):
        return
    route = (
        Route.objects.filter(quest_id=quest_id, status=Route.Status.ACCEPTED, helper_contact=contact)
        .select_related("quest__requester", "helper_contact")
        .first()
    )
    if route is None:
        return
    _, raw = mint_invite(route, Invite.Role.HELPER)
    requester = (route.quest.requester.display_name or "the Requester").split()[0]
    money = money_text(row.amount_cents, row.currency)
    send_email(
        contact.email,
        f"Your {money} for helping {requester}",
        f"Hi {_row_name(row)}, thanks for helping {requester}! Your {money} share is waiting"
        f"{paren('Stripe test mode, not real money')}. Claim it here:\n{invite_url(Invite.Role.HELPER, raw)}",
    )


# --- Webhooks (SID-142) ---------------------------------------------------------------------------------


def apply_transfer(data: dict, *, reversed_: bool = False) -> None:
    """transfer.created (our own response may have been lost) or transfer.reversed."""
    ledger_id = (data.get("metadata") or {}).get("ledger_id") or ""
    with transaction.atomic():
        row = LedgerEntry.objects.select_for_update().filter(stripe_transfer_id=data.get("id") or "-").first()
        if row is None and ledger_id.isdigit():
            row = LedgerEntry.objects.select_for_update().filter(pk=int(ledger_id)).first()
        if row is None:
            return
        quest = Quest.objects.get(pk=row.quest_id)
        if reversed_:
            if row.status != LS.REVERSED:
                row.status = LS.REVERSED
                row.save(update_fields=["status", "updated_at"])
                _record(
                    quest,
                    EventType.REWARD_VOIDED,
                    f"{_row_name(row)}'s {money_text(row.amount_cents, row.currency)} was reversed in Stripe"
                    f"{paren('test mode')}.",
                    row,
                    reversed=True,
                )
        elif row.status in PAYABLE:
            _mark_transferred(quest, row, data["id"])
