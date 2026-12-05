"""A Scout's contacts and the global do-not-contact list (PRD §4, §3A, §3E)."""

from __future__ import annotations

from django.conf import settings
from django.db import models

from contacts import identity


class Contact(models.Model):
    class Source(models.TextChoices):
        GOOGLE = "GOOGLE"
        LINKEDIN = "LINKEDIN"
        CSV = "CSV"
        MANUAL = "MANUAL"
        WEB = "WEB"  # public work info found by enrichment (SID-145); only ever a per-field provenance

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="contacts")
    source = models.CharField(max_length=16, choices=Source.choices)
    display_name = models.CharField(max_length=200)
    # Unknown stays empty: never fill in guesses.
    email = models.EmailField(blank=True)
    # Stripe Connect test-mode account that receives this person's Helper share (SID-141).
    stripe_account_id = models.CharField(max_length=64, blank=True)
    phone = models.CharField(max_length=32, blank=True, help_text="E.164 when known")
    title = models.CharField(max_length=200, blank=True)
    company = models.CharField(max_length=200, blank=True)
    profile_url = models.URLField(blank=True)
    tags = models.JSONField(default=list, blank=True)
    # Which source each field came from, e.g. {"email": "GOOGLE", "title": "LINKEDIN"}.
    provenance = models.JSONField(default=dict, blank=True)
    # HMAC of the primary identifier (email, else phone). Null for LinkedIn-only rows.
    contact_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True)
    # Cached public work profile from enrichment (SID-145): summary, roles, topics, sources, confidence.
    public_profile = models.JSONField(null=True, blank=True)
    enriched_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=["owner", "contact_hash"]),
            models.Index(fields=["owner", "email"]),
        ]

    def identifier_hashes(self) -> list[str]:
        return identity.identifier_hashes(self.email, self.phone)

    def save(self, *args, **kwargs) -> None:
        self.email = identity.normalize_email(self.email) or ""
        self.phone = identity.normalize_phone(self.phone) or self.phone.strip()
        self.contact_hash = identity.primary_hash(self.email, self.phone)
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.display_name


class Suppression(models.Model):
    """'Don't contact me again'. No FK to Contact, so it survives a Scout deleting their contacts."""

    contact_hash = models.CharField(max_length=64, unique=True)
    opted_out_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"suppressed {self.contact_hash[:8]}…"

    @classmethod
    def suppress(cls, email: str | None, phone: str | None) -> int:
        """Suppress every identifier we know for a person. Returns how many hashes were added."""
        added = 0
        for value in identity.identifier_hashes(email, phone):
            _, created = cls.objects.get_or_create(contact_hash=value)
            added += int(created)
        return added

    @classmethod
    def is_suppressed(cls, hashes: list[str]) -> bool:
        return bool(hashes) and cls.objects.filter(contact_hash__in=hashes).exists()
