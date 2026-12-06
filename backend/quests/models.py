"""Quests, routes, signed links, check-in and the append-only event log (PRD §4).

State changes go through quests/state.py (SID-44); nothing else should write Quest.status.
"""

from __future__ import annotations

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class Quest(models.Model):
    class Status(models.TextChoices):
        CREATED = "CREATED"
        SCOUTING = "SCOUTING"
        VOUCHED = "VOUCHED"
        ACCEPTED = "ACCEPTED"
        CHECKED_IN = "CHECKED_IN"
        COMPLETED = "COMPLETED"
        CANCELLED = "CANCELLED"
        EXPIRED = "EXPIRED"

    class Mode(models.TextChoices):
        IRL = "IRL"
        REMOTE = "REMOTE"

    class RewardType(models.TextChoices):
        CASH = "CASH"
        FREE = "FREE"
        PERK = "PERK"

    class PaymentStatus(models.TextChoices):
        """Stripe test-mode payment state, separate from quest state (SID-137/138)."""

        NONE = "NONE"
        REQUIRES_PAYMENT = "REQUIRES_PAYMENT"
        AUTHORIZED = "AUTHORIZED"
        CAPTURED = "CAPTURED"
        RELEASED = "RELEASED"
        FAILED = "FAILED"

    FINAL_STATUSES = (Status.COMPLETED, Status.CANCELLED, Status.EXPIRED)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    requester = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="quests")
    ask = models.TextField()
    criteria = models.TextField(blank=True, help_text="Helper qualifications")
    success_condition = models.TextField(blank=True)
    mode = models.CharField(max_length=8, choices=Mode.choices, default=Mode.IRL)
    location = models.CharField(max_length=200, blank=True)
    call_link = models.URLField(blank=True, help_text="REMOTE quests")
    window_start = models.DateTimeField(null=True, blank=True)
    window_end = models.DateTimeField(null=True, blank=True)
    duration_minutes = models.PositiveSmallIntegerField(default=5)
    reward_type = models.CharField(max_length=8, choices=RewardType.choices, default=RewardType.FREE)
    perk = models.CharField(max_length=200, blank=True)
    reward_cents = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=3, default="CAD")
    helper_share_pct = models.PositiveSmallIntegerField(default=80)
    expiry = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.CREATED, db_index=True)
    stand_in_enabled = models.BooleanField(default=False)
    is_test = models.BooleanField(default=False, help_text="Seeded/rehearsal data; excluded from /metrics by default")
    run_started_at = models.DateTimeField(null=True, blank=True, help_text="Set once by the one-button run (guard)")
    structured = models.JSONField(null=True, blank=True, help_text="QuestMaster structuring/screening output")
    scout_ranking = models.JSONField(null=True, blank=True, help_text="Ordered Scout ids from ranking")
    payment_intent_id = models.CharField(max_length=64, blank=True)
    payment_status = models.CharField(max_length=20, choices=PaymentStatus.choices, default=PaymentStatus.NONE)
    payment_charge_id = models.CharField(max_length=64, blank=True, help_text="Ties the reward Transfers to the charge")
    payment_error = models.CharField(max_length=200, blank=True, help_text="Last decline reason, for the Requester")
    payment_retry_at = models.DateTimeField(
        null=True, blank=True, help_text="When the worker should retry an unfinished capture/release"
    )
    idempotency_key = models.CharField(max_length=64, null=True, blank=True, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(condition=Q(helper_share_pct__lte=100), name="quest_share_pct_max_100"),
            models.CheckConstraint(
                condition=Q(reward_type="CASH") | Q(reward_cents=0), name="quest_only_cash_has_amount"
            ),
        ]

    @property
    def is_final(self) -> bool:
        return self.status in self.FINAL_STATUSES

    def __str__(self) -> str:
        return f"{self.ask[:40]} ({self.status})"


class Route(models.Model):
    """One attempt through one Scout. A quest can try several Scouts (§3C)."""

    class Status(models.TextChoices):
        PENDING = "PENDING"
        VOUCHED = "VOUCHED"
        FORWARDED = "FORWARDED"
        ACCEPTED = "ACCEPTED"
        DECLINED = "DECLINED"
        ESCALATED = "ESCALATED"
        EXPIRED = "EXPIRED"

    class Actor(models.TextChoices):
        HUMAN = "HUMAN"
        STAND_IN = "STAND_IN"

    class HelperChoice(models.TextChoices):
        SUGGESTED = "SUGGESTED"
        SCOUT_CHOSEN = "SCOUT_CHOSEN"
        NEW_PERSON = "NEW_PERSON"

    ACTIVE_STATUSES = (Status.PENDING, Status.VOUCHED, Status.FORWARDED, Status.ACCEPTED)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    quest = models.ForeignKey(Quest, on_delete=models.CASCADE, related_name="routes")
    scout = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="scout_routes")
    position = models.PositiveSmallIntegerField(default=0, help_text="0 = top-ranked Scout")
    suggested_contacts = models.JSONField(default=list, blank=True)
    helper_contact = models.ForeignKey(
        "contacts.Contact", on_delete=models.SET_NULL, null=True, blank=True, related_name="helper_routes"
    )
    helper_choice = models.CharField(max_length=16, choices=HelperChoice.choices, blank=True)
    vouch = models.CharField(max_length=280, blank=True)
    vouch_check = models.JSONField(null=True, blank=True)
    # Helpers who declined (or were replaced) on this route, so the Scout isn't offered them again.
    declined_helpers = models.JSONField(default=list, blank=True)
    # Why the Scout declined (CANT_HELP / NO_FIT). Kept off the Requester's timeline; feeds ranking history.
    decline_reason = models.CharField(max_length=16, blank=True)
    # The Helper's "I meet the qualifications and I'm free then" ticks, stored with the accept.
    helper_confirmation = models.JSONField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING)
    actor = models.CharField(max_length=8, choices=Actor.choices, default=Actor.HUMAN)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["quest", "position", "created_at"]
        constraints = [
            # Only one active route per quest at a time (SID-45).
            models.UniqueConstraint(
                fields=["quest"],
                condition=Q(status__in=["PENDING", "VOUCHED", "FORWARDED", "ACCEPTED"]),
                name="route_one_active_per_quest",
            ),
        ]

    def __str__(self) -> str:
        return f"Route {self.position} via {self.scout} ({self.status})"


class Invite(models.Model):
    """A signed, expiring, role-scoped link. Only the token's hash is stored (SID-73)."""

    class Role(models.TextChoices):
        SCOUT = "SCOUT"
        HELPER = "HELPER"
        CLAIM = "CLAIM"  # Helper reward claim after completion (SID-140)

    class Channel(models.TextChoices):
        EMAIL = "EMAIL"
        SMS = "SMS"
        LINK = "LINK"
        SHARE = "SHARE"

    route = models.ForeignKey(Route, on_delete=models.CASCADE, related_name="invites")
    role = models.CharField(max_length=8, choices=Role.choices)
    channel = models.CharField(max_length=8, choices=Channel.choices, default=Channel.LINK)
    token_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    redeemed_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True, help_text="Filled, declined, replaced or cancelled")
    # HELPER invites: who this link was sent to. The route's helper can change later (the Helper passed
    # and the Scout picked someone else), so opt-out and "who won" read this, not route.helper_contact.
    contact = models.ForeignKey(
        "contacts.Contact", on_delete=models.SET_NULL, null=True, blank=True, related_name="helper_invites"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"{self.role} invite for {self.route_id}"


class Completion(models.Model):
    """Check-in and both-confirm for one quest (§3F)."""

    quest = models.OneToOneField(Quest, on_delete=models.CASCADE, related_name="completion")
    checkin_token_hash = models.CharField(max_length=64, blank=True)
    pin_hash = models.CharField(max_length=64, blank=True)
    pin_attempts = models.PositiveSmallIntegerField(default=0)
    code_expires_at = models.DateTimeField(null=True, blank=True, help_text="When the current QR/PIN stops working")
    checked_in_at = models.DateTimeField(null=True, blank=True)
    requester_confirmed_at = models.DateTimeField(null=True, blank=True)
    helper_confirmed_at = models.DateTimeField(null=True, blank=True)
    evidence = models.JSONField(default=dict, blank=True)
    brief = models.JSONField(null=True, blank=True, help_text="Meetup brief: {brief, landmark, time, source}")
    outcome_summary = models.JSONField(null=True, blank=True, help_text="Receipt summary: {text, source}")

    def __str__(self) -> str:
        return f"Completion for {self.quest_id}"

    @property
    def requester_confirmed(self) -> bool:
        return self.requester_confirmed_at is not None

    @property
    def helper_confirmed(self) -> bool:
        return self.helper_confirmed_at is not None

    @property
    def both_confirmed(self) -> bool:
        return self.requester_confirmed and self.helper_confirmed


class StepDeadline(models.Model):
    """When a human step times out (SID-95). Stored so a restart never loses a countdown; fired once by
    `manage.py run_timeouts`. Opened and closed by the route/quest state moves in quests.state."""

    class Step(models.TextChoices):
        SCOUT = "SCOUT"
        HELPER = "HELPER"
        CHECKIN = "CHECKIN"
        NO_SHOW = "NO_SHOW"  # check-in still hasn't happened well after the meetup time: the quest expires

    quest = models.ForeignKey(Quest, on_delete=models.CASCADE, related_name="deadlines")
    route = models.ForeignKey(Route, on_delete=models.CASCADE, null=True, blank=True, related_name="deadlines")
    step = models.CharField(max_length=8, choices=Step.choices)
    due_at = models.DateTimeField(db_index=True)
    fired_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=["due_at"],
                name="deadline_open_due",
                condition=Q(fired_at__isnull=True, cancelled_at__isnull=True),
            )
        ]

    def __str__(self) -> str:
        return f"{self.step} due {self.due_at:%H:%M:%S} for {self.quest_id}"


class AppendOnlyError(Exception):
    pass


class Event(models.Model):
    """Append-only audit trail. Feeds the timeline, receipt, stage view and /metrics.

    The auto-increment id doubles as the SSE Last-Event-ID. Summaries are sanitized:
    never phones, emails or contact lists, never model chain-of-thought.
    """

    class ActorKind(models.TextChoices):
        HUMAN = "HUMAN"
        AI = "AI"
        STAND_IN = "STAND_IN"
        SYSTEM = "SYSTEM"

    quest = models.ForeignKey(Quest, on_delete=models.CASCADE, related_name="events", null=True, blank=True)
    timestamp = models.DateTimeField(auto_now_add=True, db_index=True)
    actor = models.CharField(max_length=120, blank=True, help_text="Display name or role, e.g. 'Rayan', 'QuestMaster'")
    actor_kind = models.CharField(max_length=8, choices=ActorKind.choices)
    type = models.CharField(max_length=48, db_index=True)
    reference = models.CharField(max_length=64, blank=True, help_text="e.g. a route or invite id")
    summary = models.CharField(max_length=500, blank=True)
    data = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["quest", "id"])]

    def save(self, *args, **kwargs) -> None:
        if self.pk is not None and not self._state.adding:
            raise AppendOnlyError("Events are append-only.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise AppendOnlyError("Events are append-only.")

    def __str__(self) -> str:
        return f"#{self.pk} {self.type} ({self.actor_kind})"
