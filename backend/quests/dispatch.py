"""Send the quest to a Scout, and move on within a bound (SID-74, SID-75, SID-72 manual pick)."""

from __future__ import annotations

from django.conf import settings
from django.db import transaction

from accounts.models import User
from core.errors import InvalidTransition
from core.messaging import send_email
from quests import deadlines
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Event, Invite, Quest, Route
from quests.state import transition, transition_route
from quests.tokens import invite_url, mint_invite


def _scout_email(quest: Quest, scout: User, link: str) -> tuple[str, str]:
    requester = quest.requester.display_name or "A friend"
    subject = f"{requester} needs a quick favor through you"
    text = (
        f"{requester} is looking for: {quest.ask}\n\n"
        "OneAway found people in your contacts who might fit. Open your link to pick one, add a one-line vouch, "
        f"and forward it:\n{link}\n\nNot a fit? You can decline from the same page."
    )
    return subject, text


def open_route(
    quest: Quest,
    scout: User,
    position: int,
    suggestions: list[dict],
    *,
    actor: str,
    actor_kind: str,
    reason: str = "",
) -> tuple[Route, str]:
    """Create the route for one Scout, mint their link, email it, and record the steps.
    Returns (route, scout_link). The link is always returned so it can be copied."""
    with transaction.atomic():
        route = Route.objects.create(quest=quest, scout=scout, position=position, suggested_contacts=suggestions)
        deadlines.start(route, deadlines.Step.SCOUT)
        _, raw = mint_invite(route, Invite.Role.SCOUT)
        link = invite_url(Invite.Role.SCOUT, raw)
        if quest.status == Quest.Status.CREATED or quest.status == Quest.Status.VOUCHED:
            transition(quest.pk, Quest.Status.SCOUTING, actor="system", actor_kind=Event.ActorKind.SYSTEM)
        record_event(
            quest=quest,
            type=EventType.SCOUT_PICKED,
            actor=actor,
            actor_kind=actor_kind,
            reference=str(route.pk),
            summary=f"{scout.display_name or 'A friend'} picked as Scout.",
            data={
                "position": position,
                "suggested": len(suggestions),
                "scout": {"id": scout.pk, "display_name": scout.display_name, "photo_url": scout.photo_url or None},
                "reason": reason or None,
                "ranked": _ranked_scouts(quest),
            },
        )
    subject, text = _scout_email(quest, scout, link)
    result = send_email(scout.email, subject, text)
    record_event(
        quest=quest,
        type=EventType.DISPATCHED,
        actor="system",
        actor_kind=Event.ActorKind.SYSTEM,
        reference=str(route.pk),
        summary=f"Sent to {scout.display_name or 'the Scout'} by {'email' if result.sent else 'link'}.",
        data={"channel": "EMAIL" if result.sent else "LINK", "email_reason": result.reason},
    )
    return route, link


def _ranked_scouts(quest: Quest, limit: int = 3) -> list[dict]:
    """The top of the Scout ranking for the reveal: each friend's name and the short reason only."""
    entries = (quest.scout_ranking or {}).get("scouts", [])[:limit]
    names = dict(User.objects.filter(pk__in=[e["scout_id"] for e in entries]).values_list("pk", "display_name"))
    return [
        {"id": e["scout_id"], "display_name": names.get(e["scout_id"], ""), "reason": e.get("reason", "")}
        for e in entries
    ]


def start_scouting(
    quest: Quest, ranking: dict, *, actor: str = "QuestMaster", actor_kind: str = "AI"
) -> tuple[Route, str] | None:
    """Store the Scout order and dispatch to the top Scout. None (and an honest no-fit) if nobody fits."""
    order = [s["scout_id"] for s in ranking.get("scouts", [])]
    quest.scout_ranking = {"order": order, "scouts": ranking.get("scouts", [])}
    quest.save(update_fields=["scout_ranking", "updated_at"])
    return _dispatch_next(quest, actor=actor, actor_kind=actor_kind)


def _dispatch_next(quest: Quest, *, actor: str, actor_kind: str) -> tuple[Route, str] | None:
    from quests.routing import eligible_scouts

    ranking = (quest.scout_ranking or {}).get("scouts", [])
    tried = set(Route.objects.filter(quest=quest).values_list("scout_id", flat=True))
    if len(tried) < settings.MAX_SCOUTS_PER_QUEST:
        # Checked again at every hop: a friend can turn off routing (or unfriend) while the quest runs.
        still_eligible = {scout.pk for scout in eligible_scouts(quest.requester, quest)}
        for position, entry in enumerate(ranking):
            if entry["scout_id"] in tried or entry["scout_id"] not in still_eligible:
                continue
            scout = User.objects.filter(pk=entry["scout_id"], is_active=True).first()
            if scout is None:
                continue
            return open_route(
                quest,
                scout,
                position,
                entry.get("helpers", []),
                actor=actor,
                actor_kind=actor_kind,
                reason=entry.get("reason", ""),
            )
    _no_fit(quest)
    return None


def _no_fit(quest: Quest) -> None:
    record_event(
        quest=quest,
        type=EventType.NO_FIT,
        actor="QuestMaster",
        actor_kind=Event.ActorKind.SYSTEM,
        summary="No one in your network fits this yet.",
    )
    if not Quest.objects.get(pk=quest.pk).is_final:
        transition(
            quest.pk,
            Quest.Status.EXPIRED,
            actor="system",
            actor_kind=Event.ActorKind.SYSTEM,
            reason="No Scout left to try.",
        )


def move_to_next_scout(quest: Quest, *, reason: str, declined: bool = False) -> tuple[Route, str] | None:
    """Close the active route (DECLINED if the Scout said no, else ESCALATED) and try the next Scout."""
    active = Route.objects.filter(quest=quest, status__in=Route.ACTIVE_STATUSES).first()
    if active:
        target = Route.Status.DECLINED if declined else Route.Status.ESCALATED
        transition_route(active.pk, target, actor="system", actor_kind=Event.ActorKind.SYSTEM, reason=reason)
    quest.refresh_from_db()
    if quest.is_final:
        return None
    return _dispatch_next(quest, actor="QuestMaster", actor_kind=Event.ActorKind.SYSTEM)


def manual_pick(quest: Quest, scout: User, requester: User) -> tuple[Route, str]:
    """The Requester (or demo operator) picks the Scout by hand (SID-72)."""
    from quests.routing import candidate_pool, eligible_scouts, fallback_ranking

    if quest.is_final or Route.objects.filter(quest=quest, status__in=Route.ACTIVE_STATUSES).exists():
        raise InvalidTransition("This quest already has a Scout working on it.")
    if scout.pk not in {s.pk for s in eligible_scouts(requester, quest)}:
        raise InvalidTransition("That friend can't be a Scout for this quest.")
    if quest.status == Quest.Status.CREATED:
        from rewards.payments import require_authorized

        require_authorized(quest)  # nobody is asked before a cash bounty is held (Stripe test mode)
    ranking = fallback_ranking(quest, candidate_pool(quest))
    picked = [s for s in ranking["scouts"] if s["scout_id"] == scout.pk] or [
        {"scout_id": scout.pk, "reason": "Picked by the Requester.", "helpers": []}
    ]
    others = [s for s in ranking["scouts"] if s["scout_id"] != scout.pk]
    result = start_scouting(
        quest, {"scouts": picked + others}, actor=requester.display_name or "Requester", actor_kind="HUMAN"
    )
    if result is None:  # only if the Scout limit was already reached
        raise InvalidTransition("This quest has already tried as many Scouts as it can.")
    return result
