"""Contact management for Scouts (SID-55 delete; importers land in SID-56..59)."""

from __future__ import annotations

from django.db import transaction

from accounts.models import User
from contacts.models import Contact
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Route
from quests.state import transition_route


def delete_contacts(owner: User, source: str | None = None) -> dict:
    """Hard-delete a Scout's contacts (all, or one source). Active routes that were using one of the
    deleted contacts as the Helper are escalated so the quest moves on cleanly."""
    contacts = Contact.objects.filter(owner=owner)
    if source:
        contacts = contacts.filter(source=source)
    with transaction.atomic():
        ids = list(contacts.values_list("id", flat=True))
        routes = list(Route.objects.filter(helper_contact_id__in=ids, status__in=Route.ACTIVE_STATUSES))
        for route in routes:
            transition_route(
                route.pk,
                Route.Status.ESCALATED,
                actor="system",
                actor_kind="SYSTEM",
                reason="The Scout removed this contact, so the quest moves on.",
            )
        deleted, _ = Contact.objects.filter(id__in=ids).delete()
        for route in routes:
            record_event(
                quest=route.quest,
                type=EventType.NO_FIT,
                actor_kind="SYSTEM",
                reference=str(route.pk),
                summary="The Scout's chosen contact is no longer available.",
            )
    return {"deleted": deleted, "escalated_routes": len(routes)}
