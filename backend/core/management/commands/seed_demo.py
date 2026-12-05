"""Seed labeled demo personas (SID-33).

    python manage.py seed_demo          # create or update (idempotent)
    python manage.py seed_demo --reset  # delete all test personas first, then seed

Every seeded row is test data: users have is_test=True, contacts carry the "test-data" tag and
use placeholder example.com details. The cast follows the demo on main: Rayan asks, Rythm Panchal is
the Scout, Runbo Li (CEO of Magic Hour) is the Helper. Facts about real people stay minimal.
"""

from __future__ import annotations

from django.core.management.base import BaseCommand
from django.db import transaction

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact

TEST_TAG = "test-data"

PEOPLE = {
    "demo_rayan": {"display_name": "Rayan", "email": "rayan.demo@example.com"},
    "demo_rythm": {"display_name": "Rythm Panchal", "email": "rythm.demo@example.com", "enrichment_allowed": True},
    "demo_jimmy": {"display_name": "Jimmy", "email": "jimmy.demo@example.com"},
}

# Rythm's address book: the Helper plus four friends by first name only, so ranking has something to
# choose between. Nothing is invented about them: no surnames, titles, companies or contact details.
RYTHM_CONTACTS = [
    {
        "display_name": "Runbo Li",
        "title": "CEO",
        "company": "Magic Hour",
        "email": "runbo.demo@example.com",  # placeholder address: the Helper link needs somewhere to go
        "tags": ["founder", "ceo"],
    },
    {"display_name": "Nitya"},
    {"display_name": "Jack"},
    {"display_name": "Jay"},
    {"display_name": "Sammy"},
]


class Command(BaseCommand):
    help = "Create (or reset) labeled demo personas, a confirmed friendship with consent, and sample contacts."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Delete all is_test users (and their data) first.")

    @transaction.atomic
    def handle(self, *args, reset: bool = False, **options):
        if reset:
            deleted, _ = User.objects.filter(is_test=True).delete()
            self.stdout.write(f"Reset: deleted {deleted} test rows.")

        users = {}
        for username, fields in PEOPLE.items():
            user, _ = User.objects.update_or_create(username=username, defaults={**fields, "is_test": True})
            user.set_unusable_password()
            user.save(update_fields=["password"])
            users[username] = user

        rayan, rythm, jimmy = users["demo_rayan"], users["demo_rythm"], users["demo_jimmy"]
        for one, other in ((rayan, rythm), (rayan, jimmy)):
            a, b = Friendship.ordered(one, other)
            friendship, _ = Friendship.objects.get_or_create(user_a=a, user_b=b, defaults={"invited_via": "seed"})
            friendship.confirmed_by_a = friendship.confirmed_by_b = True
            friendship.refresh_status()
            friendship.save()

        RoutingConsent.objects.update_or_create(
            scout=rythm, requester=rayan, defaults={"routing_allowed": True, "mention_allowed": True}
        )
        # Jimmy is a confirmed friend who has NOT allowed routing: shows consent filtering works.
        RoutingConsent.objects.update_or_create(
            scout=jimmy, requester=rayan, defaults={"routing_allowed": False, "mention_allowed": False}
        )

        for row in RYTHM_CONTACTS:
            fields = {k: v for k, v in row.items() if k != "display_name"}
            fields["tags"] = sorted(set(fields.get("tags", [])) | {TEST_TAG})
            fields["provenance"] = {key: "MANUAL" for key in fields if key != "tags"}
            Contact.objects.update_or_create(
                owner=rythm, display_name=row["display_name"], defaults={"source": Contact.Source.MANUAL, **fields}
            )

        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(users)} test users, 2 confirmed friendships, "
                f"{Contact.objects.filter(owner=rythm).count()} contacts for {rythm.display_name}."
            )
        )
