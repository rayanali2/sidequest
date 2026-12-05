"""Deterministic fallbacks for every QuestMaster call (SID-62).

The live demo must finish even if OpenRouter is slow, down or returns junk. Each fallback is a pure
function of the data it's given, returns the same type as the model would, and never raises. When one
runs, a SYSTEM `ai_fallback_used` Event says so, so a template is never presented as AI output.
Ranking's fallback is the keyword scorer in the eligibility filter (SID-70) plus the manual pick (SID-72).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from typing import Any

from questmaster import schemas
from questmaster.llm import LLMError, call

# Clear-cut rejections only. Anything ambiguous passes: the Scout's vouch is still a human gate.
_REJECT_RULES: list[tuple[str, str, str]] = [
    (
        "illegal_or_dangerous",
        r"\b(gun|guns|firearm|weapon|explosive|bomb|cocaine|meth|heroin|fentanyl|fake id|hack into|steal)\b",
        "This ask looks illegal or dangerous, so OneAway can't send it.",
    ),
    (
        "sexual",
        r"\b(sex|sexual|nude|nudes|escort|hook ?up)\b",
        "OneAway can't help with sexual requests.",
    ),
    (
        "harassment",
        r"\b(harass|stalk|threaten|intimidate|dox|doxx)\w*",
        "This ask looks like it could harass someone, so OneAway can't send it.",
    ),
    (
        "locating_a_person",
        r"(\bwhere\b.{0,40}\b(lives?|living|stays?|staying|sleeps?|is (right )?now|works? (right )?now)\b"
        r"|home address|\btrack (him|her|them|someone|my)\b|current location of|\blocate (him|her|them|my)\b)",
        "OneAway doesn't help locate or track a specific person.",
    ),
    (
        "fake_reviews",
        r"(fake reviews?|\b5[- ]star reviews?\b|write (me )?(a |some )?reviews?|paid endorsement)",
        "OneAway can't arrange fake reviews or paid endorsements.",
    ),
    (
        "academic_cheating",
        r"(write my (essay|paper|thesis)|do my (homework|assignment|exam)|take my (exam|test|quiz)|"
        r"answers? (to|for) (my|the) (exam|test|quiz))",
        "OneAway can't help with academic cheating.",
    ),
]
_STOPWORDS = {
    "a", "an", "the", "and", "or", "to", "for", "with", "who", "at", "in", "of", "on", "my", "me", "i", "need",
    "want", "looking", "someone", "please", "today", "min", "minute", "quick", "chat", "intro",
}  # fmt: skip


def screen_by_rules(ask: str) -> schemas.ScreenResult:
    text = (ask or "").lower()
    for category, pattern, explanation in _REJECT_RULES:
        if re.search(pattern, text):
            return schemas.ScreenResult(
                allowed=False, category=category, explanation=explanation, structured_ask=ask.strip()
            )
    words = re.findall(r"[a-z][a-z0-9+-]{1,}", text)
    tags = sorted({w for w in words if w not in _STOPWORDS})[:12]
    return schemas.ScreenResult(allowed=True, structured_ask=" ".join(ask.split()), tags=tags)


def vouch_check_fallback() -> schemas.VouchCheck:
    return schemas.VouchCheck(fits=True, clarification=None)


def meetup_brief_template(
    *, mode: str, location: str, time_text: str, requester: str, helper: str, ask: str, call_link: str = ""
) -> schemas.MeetupBrief:
    time_text = time_text or "the agreed time"
    if mode == "REMOTE":
        where = f"on the call link ({call_link})" if call_link else "on the call link the Requester shares"
        return schemas.MeetupBrief(
            brief=f"{requester} and {helper} meet {where} at {time_text} for: {ask}", landmark="Remote", time=time_text
        )
    landmark = f"the main entrance at {location}" if location else "the agreed spot"
    return schemas.MeetupBrief(
        brief=f"{requester} and {helper} meet at {landmark} at {time_text}. "
        f"{requester} shows the check-in code. The favor: {ask}",
        landmark=landmark,
        time=time_text,
    )


def outcome_summary_template(events: Iterable[Any]) -> schemas.OutcomeSummary:
    events = list(events)
    types = {e.type for e in events}
    stand_in = any(e.actor_kind == "STAND_IN" for e in events)
    if "quest_completed" in types:
        text = "The quest was completed and both people confirmed."
    elif "quest_cancelled" in types:
        text = "The quest was cancelled."
    elif "quest_expired" in types:
        text = "The quest expired before it was completed."
    else:
        text = "The quest is still in progress."
    if stand_in:
        text += " At least one step was answered by an AI stand-in."
    return schemas.OutcomeSummary(summary=text)


def stand_in_scout_fallback(suggestions: list[dict]) -> schemas.StandInScout:
    if not suggestions:
        return schemas.StandInScout(action="decline")
    top = suggestions[0]
    fields = [f for f in (top.get("title"), top.get("company")) if f]
    basis = f" ({', '.join(fields)})" if fields else ""
    name = top.get("display_name", "this contact")
    return schemas.StandInScout(
        action="vouch",
        contact_id=top.get("contact_id"),
        vouch=f"AI stand-in: suggesting {name}{basis} based on their listed details.",
    )


def stand_in_helper_fallback() -> schemas.StandInHelper:
    return schemas.StandInHelper(action="accept", message="AI stand-in: happy to help at the agreed time.")


def with_fallback[T](name: str, user_prompt: str, fallback: Callable[[], T], *, quest: Any = None) -> tuple[T, bool]:
    """Try the model; on any LLMError run the deterministic fallback and log that it was used.
    Returns (result, used_fallback)."""
    from quests.event_types import EventType
    from quests.events import record_event

    try:
        return call(name, user_prompt, quest=quest), False
    except LLMError as exc:
        result = fallback()
        record_event(
            quest=quest,
            type=EventType.AI_FALLBACK_USED,
            actor="QuestMaster",
            actor_kind="SYSTEM",
            summary=f"{name} used its rule-based fallback ({exc.outcome}).",
            data={"call": name, "reason": exc.outcome},
        )
        return result, True
