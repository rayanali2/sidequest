"""The one helper every step calls to log what happened (SID-46).

Events feed the live timeline (SSE), the receipt, the stage view and /metrics, so they must be
safe to show: summaries and data are sanitized (no emails, no phone numbers, no contact lists)
and they record evidence, never model chain-of-thought.
"""

from __future__ import annotations

import re
from typing import Any

from django.db import transaction
from django.dispatch import Signal

from quests.event_types import EventType
from quests.models import Event, Quest

# Sent after the surrounding transaction commits, with `event=<Event>`. The SSE stream and
# anything else that reacts to events listen here (they can also just poll by id).
event_recorded = Signal()

REDACTED = "[redacted]"
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
_PHONE_CANDIDATE = re.compile(r"\+?\(?\d[\d\s().-]{6,}\d")
# Keys that must never appear in event data, however they got there.
_BLOCKED_KEYS = {"email", "emails", "phone", "phones", "phone_number", "contacts", "contact_list", "token", "pin"}
MAX_SUMMARY = 500


def _redact_phone(match: re.Match[str]) -> str:
    text = match.group(0)
    digits = sum(ch.isdigit() for ch in text)
    # Phone numbers have 9+ digits; dates like 2026-12-05 (8) and amounts stay readable.
    return REDACTED if digits >= 9 else text


def sanitize_text(text: str) -> str:
    text = _EMAIL.sub(REDACTED, text or "")
    return _PHONE_CANDIDATE.sub(_redact_phone, text)


def sanitize_data(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: sanitize_data(item) for key, item in value.items() if str(key).lower() not in _BLOCKED_KEYS}
    if isinstance(value, list | tuple):
        return [sanitize_data(item) for item in value]
    if isinstance(value, str):
        return sanitize_text(value)
    return value


def record_event(
    *,
    type: str,
    actor_kind: str,
    quest: Quest | None = None,
    actor: str = "",
    reference: str = "",
    summary: str = "",
    data: dict[str, Any] | None = None,
) -> Event:
    """Write one sanitized Event and announce it once the transaction commits."""
    if type not in EventType.values:
        raise ValueError(f"Unknown event type {type!r}; add it to quests.event_types.EventType.")
    event = Event.objects.create(
        quest=quest,
        actor=sanitize_text(actor)[:120],
        actor_kind=actor_kind,
        type=type,
        reference=str(reference)[:64],
        summary=sanitize_text(summary)[:MAX_SUMMARY],
        data=sanitize_data(data or {}),
    )
    transaction.on_commit(lambda: event_recorded.send(sender=Event, event=event))
    return event
