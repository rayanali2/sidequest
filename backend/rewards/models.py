"""Reward ledger (PRD §3G). Stripe test mode moves the money; this ledger is the source of truth
for the split. Amounts are integer cents with an explicit currency. Rows are never deleted.
"""

from __future__ import annotations

from django.conf import settings
from django.db import models
from django.db.models import Q


class LedgerEntry(models.Model):
    class Role(models.TextChoices):
        HELPER = "HELPER"
        SCOUT = "SCOUT"

    class Status(models.TextChoices):
        PENDING = "PENDING"
        ALLOCATED = "ALLOCATED"
        UNCLAIMED = "UNCLAIMED"  # recipient has no Stripe account yet (SID-140)
        TRANSFERRED = "TRANSFERRED"
        FAILED = "FAILED"  # the Transfer failed; retried with the same idempotency key
        REVERSED = "REVERSED"  # reversed in Stripe after it was sent
        WITHHELD = "WITHHELD"  # an AI stand-in answered for this person, so no share is given or charged
        VOID = "VOID"

    quest = models.ForeignKey("quests.Quest", on_delete=models.CASCADE, related_name="ledger_entries")
    recipient_role = models.CharField(max_length=8, choices=Role.choices)
    recipient_user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="ledger_entries"
    )
    recipient_contact = models.ForeignKey(
        "contacts.Contact", on_delete=models.SET_NULL, null=True, blank=True, related_name="ledger_entries"
    )
    amount_cents = models.PositiveIntegerField()
    currency = models.CharField(max_length=3)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    # Always true this weekend: Stripe test mode / not real money.
    simulated = models.BooleanField(default=True)
    idempotency_key = models.CharField(max_length=80, unique=True)
    stripe_transfer_id = models.CharField(max_length=64, blank=True)
    # Bumped only when Stripe definitely refused a Transfer (nothing was created), so the next try can
    # use a new idempotency key; an unknown outcome is retried with the same key.
    transfer_attempt = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "ledger entries"
        constraints = [
            models.CheckConstraint(condition=Q(simulated=True), name="ledger_always_simulated"),
            models.UniqueConstraint(fields=["quest", "recipient_role"], name="ledger_one_row_per_role"),
        ]

    def delete(self, *args, **kwargs):
        raise RuntimeError("Ledger rows are never deleted; mark them VOID.")

    def __str__(self) -> str:
        return f"{self.recipient_role} {self.amount_cents} {self.currency} ({self.status})"


class StripeEvent(models.Model):
    """Webhook deliveries already handled (SID-142). Stripe may send one event twice or out of order."""

    event_id = models.CharField(max_length=80, unique=True)
    type = models.CharField(max_length=80)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"{self.type} {self.event_id}"


class PayoutAccount(models.Model):
    """A Stripe Connect account (test mode) that receives Scout and Helper shares (SID-139/140).

    Keyed by the person (their identifier hash, as for the do-not-contact list), so someone who is a
    Scout on one quest and a Helper on another has one account. Helpers never get a User: theirs is
    created from the claim link after a completed quest.
    """

    class Kind(models.TextChoices):
        EXPRESS = "EXPRESS"  # hosted onboarding, the real flow
        DEMO = "DEMO"  # pre-verified test account for the stage (STRIPE_DEMO_PAYOUTS)

    person_hash = models.CharField(max_length=80, unique=True)
    stripe_account_id = models.CharField(max_length=64, unique=True)
    kind = models.CharField(max_length=8, choices=Kind.choices, default=Kind.EXPRESS)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="payout_accounts"
    )
    contact = models.ForeignKey(
        "contacts.Contact", on_delete=models.SET_NULL, null=True, blank=True, related_name="payout_accounts"
    )
    transfers_ready = models.BooleanField(default=False, help_text="capabilities.transfers is active")
    details_submitted = models.BooleanField(default=False)
    payouts_enabled = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.stripe_account_id} ({'ready' if self.transfers_ready else 'pending'})"
