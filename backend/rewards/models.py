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
        FAILED = "FAILED"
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
