"""Ranking history (SID-103): simple counters, no model. A Scout whose forwards usually end in a completed
favor, or a contact who usually says yes and shows up, ranks a little higher next time.

Counted straight from routes and invites, so there is no second table to drift:
- Only what real people did. A vouch or a yes from an AI stand-in builds nobody's history.
- Never test or seeded quests (`Quest.is_test`).
- Contacts are matched by their identifier hash, so the same person in two Scouts' contacts has one history.

The nudge is `cap * completed / (invited + 1)`, capped below one keyword match, so history can break a
tie but never outweigh fit. No history means no change.
"""

from __future__ import annotations

from dataclasses import dataclass

from django.db.models import Count, Q

from quests.models import Invite, Quest, Route

SCOUT_CAP = 0.4
CONTACT_CAP = 0.5  # together under 1, the smallest keyword weight

_REAL = Q(quest__is_test=False)
_DONE = Q(status=Route.Status.ACCEPTED, quest__status=Quest.Status.COMPLETED)


@dataclass(frozen=True)
class History:
    invited: int = 0
    accepted: int = 0
    completed: int = 0

    def bonus(self, cap: float) -> float:
        return cap * self.completed / (self.invited + 1) if self.invited else 0.0

    def text(self) -> str | None:
        """A reason line with real numbers only, or None when there's nothing to say."""
        if not self.completed:
            return None
        return f"Completed {self.completed} of {self.invited} past quest{'s' if self.invited != 1 else ''}"

    def as_dict(self) -> dict:
        return {"invited": self.invited, "accepted": self.accepted, "completed": self.completed}


def scout_history(scout_ids) -> dict[int, History]:
    """Per Scout: quests they were asked on, ones where their own pick said yes, ones that completed."""
    own = Q(actor=Route.Actor.HUMAN, helper_confirmation__by="HUMAN")  # their vouch, and a person's yes
    rows = (
        Route.objects.filter(_REAL, scout_id__in=list(scout_ids))
        .values("scout_id")
        .annotate(invited=Count("pk"), accepted=Count("pk", filter=own), completed=Count("pk", filter=own & _DONE))
    )
    return {row["scout_id"]: History(row["invited"], row["accepted"], row["completed"]) for row in rows}


def contact_history(hashes) -> dict[str, History]:
    """Per person (identifier hash): quests they were invited to, said yes to themselves, and completed."""
    hashes = [h for h in set(hashes) if h]
    if not hashes:
        return {}
    invited = dict(
        Invite.objects.filter(role=Invite.Role.HELPER, contact__contact_hash__in=hashes, route__quest__is_test=False)
        .values_list("contact__contact_hash")
        .annotate(n=Count("route", distinct=True))
    )
    said_yes = Q(helper_confirmation__by="HUMAN")
    rows = (
        Route.objects.filter(_REAL, helper_contact__contact_hash__in=hashes)
        .values("helper_contact__contact_hash")
        .annotate(accepted=Count("pk", filter=said_yes), completed=Count("pk", filter=said_yes & _DONE))
    )
    done = {row["helper_contact__contact_hash"]: row for row in rows}
    return {
        h: History(
            invited=max(invited.get(h, 0), done.get(h, {}).get("accepted", 0)),
            accepted=done.get(h, {}).get("accepted", 0),
            completed=done.get(h, {}).get("completed", 0),
        )
        for h in hashes
        if h in invited or h in done
    }
