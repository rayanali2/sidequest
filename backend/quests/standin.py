"""AI stand-ins (SID-96): answer for a Scout or Helper who didn't respond in time, demo mode only.

Called only by the timeout handlers, and only for a quest created with stand-ins on (SID-98). A
stand-in goes through the same vouch / accept / decline paths as a person, with actor_kind STAND_IN,
so every rule still holds, every event is labeled "AI stand-in", and a real person's action always
wins: if they acted while the model was writing, the stand-in's answer is dropped (SID-97).

The Scout stand-in doesn't choose: code picks the top suggested Helper still allowed. The model only
words a one-line vouch from that contact's stored fields; a vouch naming anything not in those fields
falls back to a template. The Helper stand-in accepts unless the model says the contact clearly
doesn't meet a stated qualification.
"""

from __future__ import annotations

import re

from rest_framework.exceptions import APIException

from contacts.models import Contact
from questmaster.fallbacks import stand_in_helper_fallback, stand_in_scout_fallback, with_fallback
from questmaster.llm import data_block
from quests import helper, scout
from quests.event_types import EventType
from quests.events import record_event, sanitize_text
from quests.models import Event, Invite, Quest, Route

STAND_IN = Event.ActorKind.STAND_IN
_WORD = re.compile(r"[A-Za-z0-9][\w'&.-]*")
_OK_CAPITALS = {"AI", "I", "He", "She", "They", "Their", "His", "Her", "The", "A", "An", "This", "It", "Happy"}


class StandInsOff(RuntimeError):
    """The service was asked to act on a quest without stand-ins. Never answer for a real person then."""


def _require(quest: Quest) -> None:
    if not quest.stand_in_enabled:
        raise StandInsOff(f"Stand-ins are off for quest {quest.pk}.")


def grounded(text: str, contact: Contact, ask: str) -> bool:
    """Every number and every name-like word in the vouch must come from the contact's stored fields
    or the ask. Cheap and strict on purpose: anything doubtful falls back to the template."""
    source = " ".join([contact.display_name, contact.title, contact.company, " ".join(contact.tags or []), ask])
    source = source.lower()
    for index, word in enumerate(_WORD.findall(text)):
        bare = word.strip(".'").lower()
        if any(ch.isdigit() for ch in word) and bare not in source:
            return False
        if index and word[0].isupper() and word.strip(".") not in _OK_CAPITALS and bare not in source:
            return False
    return True


def act_for_scout(route_id) -> dict:
    route = Route.objects.select_related("quest", "scout", "quest__requester").get(pk=route_id)
    quest = route.quest
    _require(quest)
    if route.status != Route.Status.PENDING or quest.is_final:
        return {"status": "NOOP"}
    scout_first = scout.first_name(route.scout.display_name)
    suggestions = scout._suggestions(route)  # the Scout's own contacts, minus declined/suppressed/invited
    if not suggestions:
        try:
            scout.decline(route, reason="no_fit", actor_kind=STAND_IN)
        except APIException:
            return {"status": "NOOP"}  # the real Scout acted meanwhile
        _record(quest, route, f"AI stand-in for {scout_first}: no one in their contacts fits.", {"action": "decline"})
        return {"status": "DECLINED"}

    top = suggestions[0]
    contact = Contact.objects.get(pk=top["contact_id"])
    ask = (quest.structured or {}).get("structured_ask") or quest.ask
    facts = {
        "ask": ask,
        "contact": {
            "name": contact.display_name,
            "title": contact.title or "unknown",
            "company": contact.company or "unknown",
            "tags": contact.tags or [],
        },
    }  # never email, phone or profile URL

    def template():
        return stand_in_scout_fallback([top])

    reply, used_fallback = with_fallback(
        "stand_in_scout", "Write the one-line vouch for this contact:\n" + data_block(facts), template, quest=quest
    )
    text = reply.vouch if reply.action == "vouch" and reply.vouch else ""
    if not used_fallback and not (text and grounded(text, contact, ask)):
        text, used_fallback = template().vouch, True
    try:
        scout.vouch(route, contact_id=contact.pk, new_person=None, text=text, actor_kind=STAND_IN)
    except APIException:
        return {"status": "NOOP"}  # the real Scout vouched or declined while the model was writing
    _record(
        quest,
        route,
        f"An AI stand-in answered for {scout_first} and vouched for their top suggestion.",
        {"action": "vouch", "source": "template" if used_fallback else "ai"},
    )
    try:
        scout.forward(route, channel="SEND_FOR_ME", stand_in=True)
    except APIException:
        pass  # without email the Helper link waits for the Helper stand-in or a person
    return {"status": "VOUCHED"}


def act_for_helper(route_id) -> dict:
    route = Route.objects.select_related("quest", "helper_contact").get(pk=route_id)
    quest = route.quest
    _require(quest)
    contact = route.helper_contact
    invite = (
        Invite.objects.filter(route=route, role=Invite.Role.HELPER, contact=contact, revoked_at__isnull=True)
        .order_by("-created_at")
        .first()
    )
    if contact is None or invite is None or not helper.is_live(invite, route, quest):
        return {"status": "NOOP"}
    facts = {
        "ask": (quest.structured or {}).get("structured_ask") or quest.ask,
        "qualifications": helper._qualifications(quest),
        "time": helper.time_text(quest) or "the agreed time",
        "helper": {
            "title": contact.title or "unknown",
            "company": contact.company or "unknown",
            "tags": contact.tags or [],
        },
    }
    reply, used_fallback = with_fallback(
        "stand_in_helper", "Answer the invite:\n" + data_block(facts), stand_in_helper_fallback, quest=quest
    )
    if reply.action == "decline":
        result = helper.decline_invite(
            invite.pk, actor_kind=STAND_IN, reason="An AI stand-in answered for the Helper: they can't make it."
        )
    else:
        result = helper.accept_invite(invite.pk, actor_kind=STAND_IN)
    if result.get("status") == "NOOP":
        return result  # a person answered first
    message = sanitize_text(" ".join(reply.message.split()))[:200]
    _record(
        quest,
        route,
        f"AI stand-in for the Helper: {message}",
        {"action": reply.action, "source": "template" if used_fallback else "ai"},
    )
    return result


def _record(quest: Quest, route: Route, summary: str, data: dict) -> None:
    record_event(
        quest=quest,
        type=EventType.STAND_IN_REPLY,
        actor="AI stand-in",
        actor_kind=STAND_IN,
        reference=str(route.pk),
        summary=summary,
        data=data,
    )
