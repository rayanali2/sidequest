"""The two emails that carry the loop (SID-116), each with a plain-text and a simple HTML version.

- Scout email: the ask, when and where, the Scout's share (always labeled Stripe test mode), the link
  and when it stops working.
- Helper invite: who referred them (the Scout by name only with mention_allowed, which is also what keeps
  it a referral under CASL; flagged for counsel), the Scout's vouch, the ask, when and where, the Helper's
  share, the link, and how to never be contacted again.

Everything user-written is escaped in the HTML. No email or phone of anyone else ever goes in.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from django.utils import timezone
from django.utils.html import escape

from accounts.models import User
from quests.models import Quest, Route
from rewards.ledger import paren


@dataclass(frozen=True)
class Email:
    subject: str
    text: str
    html: str


def _first(name: str | None, fallback: str) -> str:
    parts = (name or "").split()
    return parts[0] if parts else fallback


def _when_where(quest: Quest) -> str:
    from quests.helper import time_text

    when = time_text(quest)
    where = "on a video call" if quest.mode == Quest.Mode.REMOTE else (quest.location or "")
    return " · ".join(part for part in (when, where, f"about {quest.duration_minutes} minutes") if part)


def _share(quest: Quest, role: str) -> str:
    from quests.scout import reward_view

    reward = reward_view(quest, role)
    if reward["type"] == "CASH":
        return (
            f"Your share: ${reward['share_cents'] / 100:,.2f} {reward['currency']}"
            f"{paren('Stripe test mode, not real money')}"
        )
    if reward["type"] == "PERK":
        return f"Thank-you: {reward['perk']}"
    return ""


def _until(expires_at: datetime) -> str:
    return f"This link works until {timezone.localtime(expires_at).strftime('%b %d, %I:%M %p').replace(' 0', ' ')}."


def _html(lines: list[str], *, button: tuple[str, str], footer: list[str]) -> str:
    label, url = button
    body = "".join(f"<p style='margin:0 0 12px'>{escape(line)}</p>" for line in lines if line)
    action = (
        f"<p style='margin:20px 0'><a href='{escape(url)}' style='background:#111;color:#fff;padding:12px 18px;"
        f"border-radius:8px;text-decoration:none;display:inline-block'>{escape(label)}</a></p>"
        f"<p style='margin:0 0 16px;font-size:13px;color:#555'>Or open: {escape(url)}</p>"
    )
    small = "".join(f"<p style='margin:0 0 8px;font-size:13px;color:#555'>{escape(line)}</p>" for line in footer)
    style = "font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;color:#111"
    return f"<div style='{style}'>{body}{action}{small}</div>"


def scout_email(quest: Quest, scout: User, link: str, expires_at: datetime) -> Email:
    requester = quest.requester.display_name or "A friend"
    ask = (quest.structured or {}).get("structured_ask") or quest.ask
    lines = [
        f"Hi {_first(scout.display_name, 'there')},",
        f"{requester} is looking for: {ask}",
        _when_where(quest),
        "OneAway found people in your contacts who might fit. Pick one, add a one-line vouch, and forward it.",
        _share(quest, "SCOUT"),
    ]
    footer = [_until(expires_at), "Not a fit? You can decline from the same page."]
    text = "\n\n".join(line for line in lines if line) + f"\n\n{link}\n\n" + "\n".join(footer)
    return Email(
        subject=f"{_first(requester, 'A friend')} needs a quick favor. Can you help?",
        text=text,
        html=_html(lines, button=("Open your Scout link", link), footer=footer),
    )


def helper_invite(route: Route, link: str, expires_at: datetime, *, stand_in: bool = False) -> Email:
    from quests.scout import referrer_label, stand_in_for

    quest = route.quest
    requester = quest.requester.display_name or "Someone"
    helper = route.helper_contact
    ask = (quest.structured or {}).get("structured_ask") or quest.ask
    referrer = referrer_label(route)
    lines = [
        f"Sent by an AI stand-in for {stand_in_for(route)}." if stand_in else "",
        f"Hi {_first(helper.display_name, 'there')}, {referrer} thought you'd be a great fit "
        f"for {requester}'s request.",
        f'"{route.vouch}"' if route.vouch else "",
        f"The ask: {ask}",
        _when_where(quest),
        _share(quest, "HELPER"),
        "See the details and accept or decline. No account needed.",
    ]
    footer = [
        _until(expires_at),
        "Don't want messages like this? Open the link and tap \"Don't contact me again\". We'll never ask again.",
    ]
    text = "\n\n".join(line for line in lines if line) + f"\n\n{link}\n\n" + "\n".join(footer)
    return Email(
        subject=f"{referrer[0].upper()}{referrer[1:]} referred you for {_first(requester, 'a friend')}'s request",
        text=text,
        html=_html(lines, button=("See the request", link), footer=footer),
    )


# --- Texts (SID-117): the same wording rules, short, with the link last so it's never cut -------------------


def _short(text: str, limit: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _sentence(text: str) -> str:
    """End with exactly one stop: "…today." stays as it is, "…today" gets a period, never "…today.."."""
    text = text.rstrip()
    return text if text.endswith((".", "!", "?", "…")) else f"{text}."


def _short_share(quest: Quest, role: str) -> str:
    from quests.scout import reward_view

    reward = reward_view(quest, role)
    if reward["type"] == "CASH":
        return f" ${reward['share_cents'] / 100:,.2f} {reward['currency']} for you{paren('Stripe test mode')}."
    return ""


def scout_sms(quest: Quest, link: str) -> str:
    requester = _first(quest.requester.display_name, "A friend")
    ask = _short((quest.structured or {}).get("structured_ask") or quest.ask, 90)
    return (
        f"{requester} needs a quick favor: {_sentence(ask)}"
        f"{_short_share(quest, 'SCOUT')} Pick someone and vouch: {link}"
    )


def helper_sms(route: Route, link: str, *, stand_in: bool = False) -> str:
    from quests.scout import referrer_label, stand_in_for

    quest = route.quest
    requester = _first(quest.requester.display_name, "a friend")
    referrer = referrer_label(route)
    ask = _short((quest.structured or {}).get("structured_ask") or quest.ask, 90)
    prefix = f"AI stand-in for {stand_in_for(route)}: " if stand_in else ""
    return (
        f"{prefix}{referrer[0].upper()}{referrer[1:]} referred you for {requester}'s request: {_sentence(ask)}"
        f"{_short_share(quest, 'HELPER')} Details, accept or opt out: {link}"
    )
