"""Outbound email (Resend) and SMS (Twilio) with graceful degradation (SID-74, SID-116, SID-117).

Without keys nothing is sent: the message is logged and the caller still has the copy link, which is
always the fallback. `deliver` sends one message per person: a text when their number can receive
one, else an email. Never log message bodies with contact details at INFO.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

RESEND_URL = "https://api.resend.com/emails"


@dataclass(frozen=True)
class SendResult:
    sent: bool
    channel: str
    provider_id: str = ""
    reason: str = ""


def send_email(
    to: str, subject: str, text: str, html: str | None = None, *, idempotency_key: str | None = None
) -> SendResult:
    """`idempotency_key`: Resend drops a repeat of the same send (e.g. a retried request), so one invite is
    never emailed twice."""
    if not to:
        return SendResult(False, "EMAIL", reason="no_address")
    if not (settings.RESEND_API_KEY and settings.RESEND_FROM):
        logger.info("Email not sent (Resend not configured): %s", subject)
        return SendResult(False, "EMAIL", reason="not_configured")
    try:
        headers = {"Authorization": f"Bearer {settings.RESEND_API_KEY}"}
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        response = httpx.post(
            RESEND_URL,
            headers=headers,
            json={"from": settings.RESEND_FROM, "to": [to], "subject": subject, "text": text, "html": html or None},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        logger.warning("Resend request failed: %s", type(exc).__name__)
        return SendResult(False, "EMAIL", reason="network_error")
    if response.status_code >= 400:
        logger.warning("Resend rejected the email: HTTP %s%s", response.status_code, _resend_error(response))
        return SendResult(False, "EMAIL", reason=f"http_{response.status_code}")
    return SendResult(True, "EMAIL", provider_id=str(response.json().get("id", "")))


def _resend_error(response: httpx.Response) -> str:
    """Resend's own name for the refusal (`validation_error`, `invalid_from_address`, ...), for the log.
    Never its message, which can repeat the recipient's address."""
    try:
        name = str(response.json().get("name") or "")
    except ValueError:
        return ""
    return f" ({name})" if re.fullmatch(r"[a-z_]{1,48}", name) else ""


TWILIO_UNVERIFIED = 21608  # trial account, number not verified in the Twilio console


def _twilio_auth() -> tuple[str, str] | None:
    """An API key (SK…, secret) if both halves are set, else the account SID and auth token."""
    if settings.TWILIO_API_KEY_SID and settings.TWILIO_API_KEY_SECRET:
        return settings.TWILIO_API_KEY_SID, settings.TWILIO_API_KEY_SECRET
    if settings.TWILIO_AUTH_TOKEN:
        return settings.TWILIO_ACCOUNT_SID, settings.TWILIO_AUTH_TOKEN
    return None


def _twilio_configured() -> bool:
    return bool(settings.TWILIO_ACCOUNT_SID and settings.TWILIO_FROM and _twilio_auth())


def sms_allowed(number: str) -> bool:
    """Twilio is set up and this number can receive from it (see TWILIO_VERIFIED_NUMBERS)."""
    if not (number and _twilio_configured()):
        return False
    return "*" in settings.TWILIO_VERIFIED_NUMBERS or number in settings.TWILIO_VERIFIED_NUMBERS


def send_sms(to: str, body: str) -> SendResult:
    """Twilio (SID-117). The number is normalized to E.164; an unverified one is refused before any
    network call, so the caller falls back to email at once."""
    from contacts.identity import normalize_phone

    number = normalize_phone(to)
    if not number:
        return SendResult(False, "SMS", reason="no_number" if not (to or "").strip() else "bad_number")
    if not _twilio_configured():
        logger.info("SMS not sent (Twilio not configured).")
        return SendResult(False, "SMS", reason="not_configured")
    if not sms_allowed(number):
        return SendResult(False, "SMS", reason="unverified")
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_ACCOUNT_SID}/Messages.json"
    try:
        response = httpx.post(
            url,
            auth=_twilio_auth(),
            data={"From": settings.TWILIO_FROM, "To": number, "Body": body},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        logger.warning("Twilio request failed: %s", type(exc).__name__)
        return SendResult(False, "SMS", reason="network_error")
    if response.status_code >= 400:
        try:
            code = response.json().get("code")
        except ValueError:
            code = None
        logger.warning("Twilio rejected the SMS: HTTP %s (code %s)", response.status_code, code)
        reason = "unverified" if code == TWILIO_UNVERIFIED else f"http_{response.status_code}"
        return SendResult(False, "SMS", reason=reason)
    return SendResult(True, "SMS", provider_id=str(response.json().get("sid", "")))


def deliver(
    *, phone: str, sms_text: str, email_to: str, subject: str, text: str, html: str | None, idempotency_key: str
) -> tuple[SendResult, list[dict]]:
    """One message to one person: a text if their number can receive one (it's seen sooner), otherwise
    or on failure an email. Returns (the result that counts, every attempt as {channel, reason})."""
    from contacts.identity import normalize_phone

    attempts: list[dict] = []
    result = SendResult(False, "LINK", reason="no_channel")
    if sms_allowed(normalize_phone(phone) or ""):
        result = send_sms(phone, sms_text)
        attempts.append({"channel": "SMS", "reason": result.reason or None})
        if result.sent:
            return result, attempts
    if email_to:
        result = send_email(email_to, subject, text, html, idempotency_key=idempotency_key)
        attempts.append({"channel": "EMAIL", "reason": result.reason or None})
    return result, attempts
