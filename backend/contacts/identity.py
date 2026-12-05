"""Normalization and hashing of contact identifiers.

`contact_hash` lets the do-not-contact list work across Scouts: if a Helper opts out via one
Scout, no other Scout's route may invite them either. Hashes are HMACs with a server-side
secret so they aren't trivially reversible.
"""

from __future__ import annotations

import hashlib
import hmac

import phonenumbers
from django.conf import settings


def normalize_email(email: str | None) -> str | None:
    if not email:
        return None
    email = email.strip().lower()
    return email if "@" in email else None


def normalize_phone(phone: str | None, region: str | None = None) -> str | None:
    """E.164, e.g. '(416) 555-0100' -> '+14165550100'. Returns None if it isn't a valid number."""
    if not phone or not phone.strip():
        return None
    try:
        parsed = phonenumbers.parse(phone, region or settings.DEFAULT_PHONE_REGION)
    except phonenumbers.NumberParseException:
        return None
    if not phonenumbers.is_valid_number(parsed):
        return None
    return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


def normalize_name(name: str | None) -> str:
    return " ".join((name or "").lower().split())


def identifier_hash(kind: str, value: str) -> str:
    key = settings.CONTACT_HASH_SECRET.encode()
    return hmac.new(key, f"{kind}:{value}".encode(), hashlib.sha256).hexdigest()


def identifier_hashes(email: str | None, phone: str | None) -> list[str]:
    """Hashes of every identifier we know for a person (email first). Empty if none."""
    hashes = []
    if normalized := normalize_email(email):
        hashes.append(identifier_hash("email", normalized))
    if normalized := normalize_phone(phone):
        hashes.append(identifier_hash("phone", normalized))
    return hashes


def primary_hash(email: str | None, phone: str | None) -> str | None:
    hashes = identifier_hashes(email, phone)
    return hashes[0] if hashes else None
