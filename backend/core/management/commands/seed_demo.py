"""Seed labeled demo personas (SID-33).

    python manage.py seed_demo          # create or update (idempotent)
    python manage.py seed_demo --reset  # delete all test personas first, then seed

Every seeded row is test data: users have is_test=True, contacts carry the "test-data" tag and
use example.com / 555 details. The cast follows the demo on main: Rayan asks, Adarsh is
the Scout, Runbo Li (a CEO Adarsh knows) is the Helper. Facts about real people stay minimal.
"""

from __future__ import annotations

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import transaction

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact

TEST_TAG = "test-data"

PEOPLE = {
    "demo_rayan": {"display_name": "Rayan", "email": "rayan.demo@example.com"},
    "demo_adarsh": {"display_name": "Adarsh", "email": "adarsh.demo@example.com", "enrichment_allowed": True},
    "demo_jimmy": {"display_name": "Jimmy", "email": "jimmy.demo@example.com"},
}

# Adarsh's address book: the Helper plus near-misses so ranking has something to choose between.
ADARSH_CONTACTS = [
    {
        "display_name": "Runbo Li",
        "title": "CEO",
        "company": "Magic Hour",
        "email": "runbo.demo@example.com",
        "phone": "+1 416 555 0101",
        "tags": ["founder", "ceo"],
    },
    {
        "display_name": "Avery Chen",
        "title": "Partner",
        "company": "Northlake Ventures (fictional)",
        "email": "avery.demo@example.com",
        "tags": ["vc", "investor", "consumer"],
    },
    {
        "display_name": "Sam Ortiz",
        "title": "Investor Relations Manager",
        "company": "Maple Bank (fictional)",
        "email": "sam.demo@example.com",
        "tags": ["finance"],
    },
    {
        "display_name": "Priya Nair",
        "title": "Product Designer",
        "company": "Lumen Labs (fictional)",
        "email": "priya.demo@example.com",
        "tags": ["design", "prototype-testing"],
    },
    {
        "display_name": "Jordan Blake",
        "title": "Software Engineer",
        "company": "Fieldnote (fictional)",
        "phone": "+1 647 555 0144",
        "tags": ["engineering"],
    },
]


# The photographed network from the web demo. Example addresses cannot contact the real people.
ADARSH_CONTACTS += [
    {"display_name": "Nitya", "title": "Videographer", "email": "nitya.demo@example.com", "tags": ["video"]},
    {"display_name": "Jay", "title": "Angel investor", "email": "jay.demo@example.com", "tags": ["investor"]},
]
JIMMY_CONTACTS = [
    {"display_name": "Jack", "title": "Software engineer", "email": "jack.demo@example.com", "tags": ["engineering"]},
    {"display_name": "Sammy", "title": "Product designer", "email": "sammy.demo@example.com", "tags": ["design"]},
]
RAYAN_CONTACTS = [{"display_name": "Rythm Panchal", "email": "rythm.demo@example.com", "tags": ["friend"]}]


class Command(BaseCommand):
    help = "Create (or reset) labeled demo personas, a confirmed friendship with consent, and sample contacts."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Delete all is_test users (and their data) first.")
        parser.add_argument(
            "--scout-email", default="", help="A real inbox for Adarsh, the Scout (his invites go there)."
        )
        parser.add_argument(
            "--helper-email", default="", help="A real inbox for Runbo, the Helper (his invite goes there)."
        )

    @transaction.atomic
    def handle(self, *args, reset: bool = False, scout_email: str = "", helper_email: str = "", **options):
        if reset:
            deleted, _ = User.objects.filter(is_test=True).delete()
            self.stdout.write(f"Reset: deleted {deleted} test rows.")

        users = {}
        for username, fields in PEOPLE.items():
            photo = {"demo_rayan": "rayan.jpg", "demo_adarsh": "adarsh.jpg", "demo_jimmy": "jimmy.jpg"}.get(username)
            defaults = {**fields, "is_test": True}
            if photo:
                defaults["photo_url"] = f"{settings.PUBLIC_BASE_URL}/people/{photo}"
            user, _ = User.objects.update_or_create(username=username, defaults=defaults)
            user.set_unusable_password()
            user.save(update_fields=["password"])
            users[username] = user

        rayan, adarsh, jimmy = users["demo_rayan"], users["demo_adarsh"], users["demo_jimmy"]
        for one, other in ((rayan, adarsh), (rayan, jimmy)):
            a, b = Friendship.ordered(one, other)
            friendship, _ = Friendship.objects.get_or_create(user_a=a, user_b=b, defaults={"invited_via": "seed"})
            friendship.confirmed_by_a = friendship.confirmed_by_b = True
            friendship.refresh_status()
            friendship.save()

        RoutingConsent.objects.update_or_create(
            scout=adarsh, requester=rayan, defaults={"routing_allowed": True, "mention_allowed": True}
        )
        # Jimmy is a confirmed friend who has NOT allowed routing: shows consent filtering works.
        RoutingConsent.objects.update_or_create(
            scout=jimmy, requester=rayan, defaults={"routing_allowed": False, "mention_allowed": False}
        )

        for owner, contacts in ((adarsh, ADARSH_CONTACTS), (jimmy, JIMMY_CONTACTS), (rayan, RAYAN_CONTACTS)):
            for row in contacts:
                fields = {k: v for k, v in row.items() if k != "display_name"}
                fields["tags"] = sorted(set(fields.get("tags", [])) | {TEST_TAG})
                fields["provenance"] = {key: "MANUAL" for key in fields if key not in ("tags",)}
                Contact.objects.update_or_create(
                    owner=owner, display_name=row["display_name"], defaults={"source": Contact.Source.MANUAL, **fields}
                )

        # A deployed demo sends real email: point the Scout and the Helper at inboxes someone reads.
        if scout_email.strip():
            adarsh.email = scout_email.strip()
            adarsh.save(update_fields=["email"])
        if helper_email.strip():
            runbo = Contact.objects.get(owner=adarsh, display_name="Runbo Li")
            runbo.email = helper_email.strip()
            runbo.save()

        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(users)} test users, 2 confirmed friendships, "
                f"{Contact.objects.filter(owner=adarsh).count()} contacts for {adarsh.display_name}."
            )
        )
