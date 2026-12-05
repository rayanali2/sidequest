"""The receipt (SID-101) and its outcome summary (SID-102): what actually happened, for the last screen.

Built only from the record (routes, the completion, ledger rows, events), so it can't say more than
happened. It follows what the Requester may know: the Helper's name from the moment the Scout vouches,
the vouch's words once that Helper accepted, and never anyone's email, phone or profile URL. Every step an AI stand-in
handled is marked, and money is always labeled Stripe test mode or simulated.

The summary is one model call when the quest completes, given only first names and the facts below.
If it names anything not in those facts, or the model is unavailable, a plain template is used.
"""

from __future__ import annotations

import json
import logging
import re
import threading

from django.conf import settings
from django.db import close_old_connections

from questmaster import llm
from questmaster.fallbacks import with_fallback
from questmaster.grounding import grounded_in
from questmaster.schemas import OutcomeSummary
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.models import Completion, Event, Quest, Route
from rewards.ledger import dot, labels_on, paren, rail
from rewards.models import LedgerEntry
from rewards.split import money_text, split_reward

logger = logging.getLogger(__name__)

QS, RS = Quest.Status, Route.Status
STAND_IN = Route.Actor.STAND_IN
CHOICE_LABELS = {
    Route.HelperChoice.SUGGESTED: "Suggested by QuestMaster, picked by the Scout",
    Route.HelperChoice.SCOUT_CHOSEN: "Chosen by the Scout from their contacts",
    Route.HelperChoice.NEW_PERSON: "Someone the Scout added",
}
_EVERYDAY = {
    "AI", "I", "A", "An", "The", "This", "That", "It", "They", "He", "She", "Both", "Each", "One", "No", "After",
    "Then", "At", "In", "On", "For", "With", "When", "Once", "Reward", "Split", "Money", "Stripe", "Helper", "Scout",
    "Requester", "OneAway", "QuestMaster", "PIN", "QR", "CAD", "USD",
}  # fmt: skip


def _first(name: str | None, fallback: str) -> str:
    parts = (name or "").split()
    return parts[0] if parts else fallback


def _final_route(quest: Quest) -> Route | None:
    """The route that carried the quest: the accepted one, else the latest tried."""
    routes = Route.objects.filter(quest=quest).select_related("scout", "helper_contact")
    return routes.filter(status=RS.ACCEPTED).first() or routes.order_by("-position", "-created_at").first()


def _role(row: LedgerEntry) -> str:
    return "Helper" if row.recipient_role == LedgerEntry.Role.HELPER else "Scout"


def _reward(quest: Quest) -> dict:
    from rewards.payouts import share_view

    base = {
        "type": quest.reward_type,
        "simulated": True,
        "total_cents": quest.reward_cents,
        "currency": quest.currency,
        "allocated": False,
        "shares": [],
    }
    if quest.reward_type == Quest.RewardType.PERK and quest.perk:
        return base | {"label": quest.perk, "message": f"Thank-you: {quest.perk}. No cash to split."}
    if quest.reward_type != Quest.RewardType.CASH or not quest.reward_cents:
        return base | {"type": Quest.RewardType.FREE, "label": "Free", "message": "Free quest: no cash reward."}
    total = money_text(quest.reward_cents, quest.currency)
    base["label"] = f"{total}{dot(rail())}"
    rows = list(LedgerEntry.objects.filter(quest=quest).order_by("recipient_role"))
    live = [row for row in rows if row.status != LedgerEntry.Status.VOID]
    if quest.status == QS.COMPLETED and live:
        withheld = LedgerEntry.Status.WITHHELD
        given = [f"{money_text(row.amount_cents, row.currency)} {_role(row)}" for row in live if row.status != withheld]
        message = f"{' / '.join(given)}{paren(rail())}." if given else "No reward given."
        for row in live:
            if row.status == withheld:  # an AI stand-in answered for them: not given, and not charged
                message += (
                    f" The {_role(row)}'s {money_text(row.amount_cents, row.currency)} isn't given or charged: "
                    "an AI stand-in answered for them."
                )
        return base | {"allocated": True, "shares": [share_view(row) for row in live], "message": message}
    if quest.status == QS.COMPLETED:
        return base | {"message": "No reward was allocated for this quest."}
    if quest.is_final:
        ending = "was cancelled" if quest.status == QS.CANCELLED else "expired"
        return base | {"message": f"No reward went out: the quest {ending}."}
    split = split_reward(quest.reward_cents, quest.currency, quest.helper_share_pct)
    return base | {
        "message": (
            f"Released only when both people confirm: {money_text(split.helper_cents, split.currency)} to the Helper, "
            f"{money_text(split.scout_cents, split.currency)} to the Scout{paren(rail())}."
        )
    }


def _evidence(quest: Quest) -> dict:
    completion = Completion.objects.filter(quest=quest).first()
    said = (completion.evidence if completion else None) or {}
    checked_in = Event.objects.filter(quest=quest, type=EventType.QUEST_CHECKED_IN).order_by("-id").first()
    return {
        "checked_in_at": completion.checked_in_at if completion else None,
        "checkin_method": (checked_in.data or {}).get("method") if checked_in else None,
        "requester_confirmed_at": completion.requester_confirmed_at if completion else None,
        "helper_confirmed_at": completion.helper_confirmed_at if completion else None,
        "requester_note": (said.get("requester") or {}).get("note"),
        "helper_note": (said.get("helper") or {}).get("note"),
    }


def _outcome(quest: Quest) -> dict:
    ended = None
    if quest.is_final:
        ended = Event.objects.filter(quest=quest, type=f"quest_{quest.status.lower()}").order_by("-id").first()
    seconds = int((ended.timestamp - quest.created_at).total_seconds()) if ended else None
    labels = {QS.COMPLETED: "Completed", QS.CANCELLED: "Cancelled", QS.EXPIRED: "Expired"}
    return {
        "status": quest.status,
        "label": labels.get(quest.status, "In progress"),
        "ended_at": ended.timestamp if ended else None,
        "seconds_to_end": seconds,
    }


def build(quest: Quest) -> dict:
    """The receipt for anyone allowed to watch the quest. Safe to show on a projector."""
    from quests.helper import helper_step_by

    route = _final_route(quest)
    reference = str(route.pk) if route else "-"
    # Where this route's Helper stands: asked (the Scout vouched), accepted, or back with the Scout
    # (route_pending: they passed or timed out, so nobody is shown).
    last = (
        Event.objects.filter(
            quest=quest,
            reference=reference,
            type__in=(EventType.ROUTE_VOUCHED, EventType.ROUTE_ACCEPTED, EventType.ROUTE_PENDING),
        )
        .order_by("-id")
        .first()
    )
    asked = last if last is not None and last.type != EventType.ROUTE_PENDING else None
    accepted = asked is not None and asked.type == EventType.ROUTE_ACCEPTED
    took_over = set(
        Event.objects.filter(quest=quest, type=EventType.TAKEOVER, reference=reference)
        .values_list("data__step", flat=True)
        .distinct()
    )
    scout = helper = vouch = None
    if route is not None:
        scout = {
            "display_name": route.scout.display_name or "A friend",
            # No vouch yet: nobody has answered for the Scout, person or stand-in.
            "by_stand_in": bool(route.helper_contact_id) and route.actor == STAND_IN,
            "stand_in_answered_first": "SCOUT" in took_over,
        }
    if asked is not None and route.helper_contact is not None:
        # The Requester sees who was asked from the vouch on (name, title, company; never contact
        # details). The vouch's words follow once that person says yes.
        seen = (asked.data or {}).get("helper") or {}  # exactly what the Requester saw on the timeline
        helper = {
            "display_name": seen.get("display_name") or route.helper_contact.display_name,
            "title": seen.get("title") or None,
            "company": seen.get("company") or None,
            "accepted": accepted,
            "by_stand_in": helper_step_by(route) == "STAND_IN",
            "stand_in_answered_first": "HELPER" in took_over,
            "choice": route.helper_choice or None,
            "choice_label": CHOICE_LABELS.get(route.helper_choice),
        }
        if accepted and route.vouch:
            vouch = {"text": route.vouch, "by_stand_in": route.actor == STAND_IN}
    tried = Route.objects.filter(quest=quest).count()
    reroutes = max(tried - 1, 0)
    stored = Completion.objects.filter(quest=quest).values_list("outcome_summary", flat=True).first()
    receipt = {
        "quest_id": quest.pk,
        "ask": (quest.structured or {}).get("structured_ask") or quest.ask,
        "mode": quest.mode,
        "outcome": _outcome(quest),
        "path": {
            "requester": {"display_name": quest.requester.display_name or "The Requester"},
            "scout": scout,
            "helper": helper,
            "reroutes": reroutes,
            "note": f"After {reroutes} reroute{'s' if reroutes != 1 else ''}." if reroutes else None,
        },
        "vouch": vouch,
        "evidence": _evidence(quest),
        "reward": _reward(quest),
        "stand_in_used": bool(scout and scout["by_stand_in"]) or bool(helper and helper["by_stand_in"]),
        "summary": None,
    }
    receipt["summary"] = stored or {"text": template_summary(receipt), "source": "template"}
    return receipt


# --- The summary (SID-102) ------------------------------------------------------------------------------


def _story_facts(receipt: dict) -> dict:
    """What the model may use: first names and facts only. Never contact details."""
    path, outcome = receipt["path"], receipt["outcome"]
    scout, helper = path["scout"], path["helper"]
    stand_ins = []
    for role, person in (("Scout", scout), ("Helper", helper)):
        if person and person["by_stand_in"]:
            stand_ins.append(f"An AI stand-in answered for the {role}, {_first(person['display_name'], role)}.")
        elif person and person["stand_in_answered_first"]:
            stand_ins.append(f"An AI stand-in answered for the {role} first; then they answered themselves.")
    seconds = outcome["seconds_to_end"]
    return {
        "requester": _first(path["requester"]["display_name"], "The Requester"),
        "scout": _first(scout["display_name"], "The Scout") if scout else None,
        "helper": _first(helper["display_name"], "The Helper") if helper else None,
        "ask": receipt["ask"],
        "outcome": outcome["label"],
        "minutes": max(round(seconds / 60), 1) if seconds is not None else None,
        "reroutes": path["reroutes"],
        "vouch": receipt["vouch"]["text"] if receipt["vouch"] else None,
        "checked_in_by": receipt["evidence"]["checkin_method"],
        "reward": receipt["reward"]["message"],
        "stand_ins": stand_ins,
    }


def template_summary(receipt: dict) -> str:
    facts = _story_facts(receipt)
    requester, scout, helper = facts["requester"], facts["scout"], facts["helper"]
    status = receipt["outcome"]["status"]
    if status == QS.COMPLETED and scout and helper:
        took = f" in {facts['minutes']} min" if facts["minutes"] else ""
        text = f"{requester} asked, {scout} vouched for {helper}, and both confirmed it happened{took}."
    elif status == QS.CANCELLED:
        text = f"{requester} cancelled this quest."
    elif status == QS.EXPIRED:
        text = "This quest expired before it was completed."
    elif helper and receipt["path"]["helper"]["accepted"]:
        text = f"{requester} asked, {scout} vouched for {helper}, and {helper} said yes. Not finished yet."
    elif helper:
        text = f"{requester} asked and {scout} vouched for {helper}. Waiting for {helper}'s answer."
    elif scout:
        text = f"{requester} asked; {scout} is finding the right person."
    else:
        text = f"{requester} asked; finding the right friend to ask."
    return sanitize_text(" ".join([text, facts["reward"], *facts["stand_ins"]]))


def _says_stand_in(text: str) -> bool:
    return "stand-in" in text.lower()


_TEST_WORDS = re.compile(r"test mode|test money|not real money|simulated", re.IGNORECASE)


def _labels_kept(text: str) -> bool:
    """With the test-mode labels off, a summary that still says "test mode" gets the template instead."""
    return labels_on() or not _TEST_WORDS.search(text)


def summarize(quest_id) -> dict | None:
    """Write the completed quest's summary once. Returns {text, source}, or None if not completed."""
    quest = Quest.objects.select_related("requester").get(pk=quest_id)
    if quest.status != QS.COMPLETED:
        return None
    completion, _ = Completion.objects.get_or_create(quest=quest)
    if completion.outcome_summary:
        return completion.outcome_summary
    receipt = build(quest)
    facts = _story_facts(receipt)
    template = template_summary(receipt)
    reply, used_fallback = with_fallback(
        "outcome_summary",
        "Summarize this quest:\n" + llm.data_block(facts),
        lambda: OutcomeSummary(summary=template),
        quest=quest,
    )
    text = sanitize_text(" ".join(reply.summary.split()))[:400]
    honest = (not facts["stand_ins"] or _says_stand_in(text)) and _labels_kept(text)
    if not used_fallback and not (
        text
        and honest
        and grounded_in(text, json.dumps(facts, ensure_ascii=False), everyday=_EVERYDAY, skip_first=True)
    ):
        text, used_fallback = template, True  # named something not in the facts, or hid a stand-in
        record_event(
            quest=quest,
            type=EventType.AI_FALLBACK_USED,
            actor="QuestMaster",
            actor_kind=Event.ActorKind.SYSTEM,
            summary="outcome_summary used its template (the model's summary didn't match the record).",
            data={"call": "outcome_summary", "reason": "ungrounded"},
        )
    summary = {"text": text, "source": "template" if used_fallback else "ai"}
    if not Completion.objects.filter(pk=completion.pk, outcome_summary__isnull=True).update(outcome_summary=summary):
        return Completion.objects.get(pk=completion.pk).outcome_summary  # another worker wrote it first
    record_event(
        quest=quest,
        type=EventType.OUTCOME_SUMMARY,
        actor="QuestMaster",
        actor_kind=Event.ActorKind.SYSTEM if used_fallback else Event.ActorKind.AI,
        summary=text,
        data={"source": summary["source"]},
    )
    return summary


def kick_summary(quest_id) -> None:
    """Right after completion. A real model call runs off the request thread; a template is instant."""
    if llm.is_live() and not settings.QUEST_RUN_INLINE:
        threading.Thread(target=_background, args=(quest_id,), daemon=True, name=f"summary-{quest_id}").start()
        return
    _safely(quest_id)


def _safely(quest_id) -> None:
    try:
        summarize(quest_id)
    except Exception:  # the receipt still shows the template; never fail the confirm over a summary
        logger.exception("Outcome summary failed for quest %s", quest_id)


def _background(quest_id) -> None:
    try:
        _safely(quest_id)
    finally:
        close_old_connections()
