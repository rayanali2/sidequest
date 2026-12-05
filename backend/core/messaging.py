"""Outbound email (Resend) and SMS (Twilio) with graceful degradation (SID-74, SID-116, SID-117).

Without keys nothing is sent: the message is logged and the caller still has the copy link, which is
always the fallback. Never log message bodies with contact details at INFO.
"""

from __future__ import annotations

import logging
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
        logger.warning("Resend rejected the email: HTTP %s", response.status_code)
        return SendResult(False, "EMAIL", reason=f"http_{response.status_code}")
    return SendResult(True, "EMAIL", provider_id=str(response.json().get("id", "")))


def send_sms(to: str, body: str) -> SendResult:
    """Twilio (P1). Trial accounts only deliver to verified numbers."""
    if not to:
        return SendResult(False, "SMS", reason="no_number")
    if not (settings.TWILIO_ACCOUNT_SID and settings.TWILIO_AUTH_TOKEN and settings.TWILIO_FROM):
        logger.info("SMS not sent (Twilio not configured).")
        return SendResult(False, "SMS", reason="not_configured")
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_ACCOUNT_SID}/Messages.json"
    try:
        response = httpx.post(
            url,
            auth=(settings.TWILIO_ACCOUNT_SID, settings.TWILIO_AUTH_TOKEN),
            data={"From": settings.TWILIO_FROM, "To": to, "Body": body},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        logger.warning("Twilio request failed: %s", type(exc).__name__)
        return SendResult(False, "SMS", reason="network_error")
    if response.status_code >= 400:
        logger.warning("Twilio rejected the SMS: HTTP %s", response.status_code)
        return SendResult(False, "SMS", reason=f"http_{response.status_code}")
    return SendResult(True, "SMS", provider_id=str(response.json().get("sid", "")))
