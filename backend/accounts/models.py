"""Identity and the friend graph (PRD §4, §3A)."""

from __future__ import annotations

from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import F, Q


class User(AbstractUser):
    """A Requester or Scout. Keyed by the Supabase Auth subject id; Helpers never get a User."""

    supabase_sub = models.CharField(max_length=64, unique=True, null=True, blank=True)
    display_name = models.CharField(max_length=120, blank=True)
    photo_url = models.URLField(blank=True)
    # Optional, E.164. Only used to text this person their own Scout link; never shown to anyone else.
    phone = models.CharField(max_length=32, blank=True)
    # Scout-level consent (SID-144): may OneAway look up public work info about my contacts?
    enrichment_allowed = models.BooleanField(default=False)
    # Seeded/rehearsal personas (SID-33). `seed_demo --reset` deletes these and everything they own.
    is_test = models.BooleanField(default=False)

    def __str__(self) -> str:
        return self.display_name or self.username


class Friendship(models.Model):
    """Exists only when BOTH people confirm (§3A). Stored with user_a.id < user_b.id."""

    class Status(models.TextChoices):
        PENDING = "PENDING"
        CONFIRMED = "CONFIRMED"
        REMOVED = "REMOVED"

    user_a = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    user_b = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    invited_via = models.CharField(max_length=64, blank=True, help_text="Invite link id that started this.")
    confirmed_by_a = models.BooleanField(default=False)
    confirmed_by_b = models.BooleanField(default=False)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user_a", "user_b"], name="friendship_unique_pair"),
            models.CheckConstraint(condition=Q(user_a__lt=F("user_b")), name="friendship_ordered_pair"),
        ]

    @staticmethod
    def ordered(first: User, second: User) -> tuple[User, User]:
        if first.pk == second.pk:
            raise ValueError("A user can't befriend themselves.")
        return (first, second) if first.pk < second.pk else (second, first)

    def refresh_status(self) -> None:
        """CONFIRMED only when both sides confirmed; never resurrects a REMOVED friendship."""
        if self.status == self.Status.REMOVED:
            return
        both = self.confirmed_by_a and self.confirmed_by_b
        self.status = self.Status.CONFIRMED if both else self.Status.PENDING

    def __str__(self) -> str:
        return f"{self.user_a} ↔ {self.user_b} ({self.status})"


class RoutingConsent(models.Model):
    """What a Scout allows for one Requester (§3A). Both flags default off and are revocable."""

    scout = models.ForeignKey(User, on_delete=models.CASCADE, related_name="consents_given")
    requester = models.ForeignKey(User, on_delete=models.CASCADE, related_name="consents_received")
    routing_allowed = models.BooleanField(default=False, help_text="Let the Requester find people in my contacts.")
    mention_allowed = models.BooleanField(default=False, help_text="Name me in invites.")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["scout", "requester"], name="consent_unique_pair"),
            models.CheckConstraint(condition=~Q(scout=F("requester")), name="consent_not_self"),
        ]

    def __str__(self) -> str:
        return f"{self.scout} → {self.requester} routing={self.routing_allowed} mention={self.mention_allowed}"
