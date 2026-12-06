"""Reset dedicated, normally authenticated demo accounts on the server."""

import os

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact
from core.management.commands.seed_demo import ADARSH_CONTACTS, TEST_TAG
from quests.models import Quest


class Command(BaseCommand):
    help = "Reset the dedicated live demo accounts identified by server environment subjects."

    @transaction.atomic
    def handle(self, *args, **options):
        subjects = [os.environ.get("DEMO_REQUESTER_SUB", ""), os.environ.get("DEMO_SCOUT_SUB", "")]
        if not all(subjects) or subjects[0] == subjects[1]:
            raise CommandError("Set distinct DEMO_REQUESTER_SUB and DEMO_SCOUT_SUB in the server environment.")
        people = []
        for sub in subjects:
            user = User.objects.filter(supabase_sub=sub, is_active=True).first()
            if not user:
                raise CommandError("Both dedicated accounts must sign in once before reset.")
            if not user.is_test and (user.quests.exists() or Contact.objects.filter(owner=user).exists()):
                raise CommandError("Refusing to repurpose an account with existing quests or contacts.")
            people.append(user)
        requester, scout = people
        quests = Quest.objects.filter(requester=requester, is_test=True)
        if quests.filter(
            payment_status__in=[Quest.PaymentStatus.AUTHORIZED, Quest.PaymentStatus.REQUIRES_PAYMENT]
        ).exists():
            raise CommandError("A demo reward hold is still open; resolve it before reset.")
        quests.delete()
        for user, name in ((requester, "Rayan"), (scout, "Adarsh")):
            user.is_test = True
            user.display_name = name
            user.save(update_fields=["is_test", "display_name"])
        link_demo_scout(requester, scout)
        self.stdout.write(self.style.SUCCESS("Live demo reset."))


def link_demo_scout(requester: User, scout: User, *, helper_email: str = "") -> None:
    """Confirmed friends, the Scout lets the Requester's quests come to them, and the Scout's seeded contacts
    (Runbo Li among them). `helper_email` replaces Runbo's placeholder address, so "Send it for me" reaches a real
    inbox. Shared by reset_live_demo and setup_judge_demo."""
    a, b = Friendship.ordered(requester, scout)
    friendship, _ = Friendship.objects.get_or_create(user_a=a, user_b=b, defaults={"invited_via": "seed"})
    friendship.confirmed_by_a = friendship.confirmed_by_b = True
    friendship.status = Friendship.Status.CONFIRMED
    friendship.save()
    RoutingConsent.objects.update_or_create(
        scout=scout, requester=requester, defaults={"routing_allowed": True, "mention_allowed": True}
    )
    for row in ADARSH_CONTACTS:
        fields = {k: v for k, v in row.items() if k != "display_name"}
        if row["display_name"] == "Runbo Li":
            fields["company"] = "Magic Hour"
            if helper_email:
                fields["email"] = helper_email
        fields["tags"] = sorted(set(fields.get("tags", [])) | {TEST_TAG})
        fields["provenance"] = {key: "MANUAL" for key in fields if key != "tags"}
        Contact.objects.update_or_create(
            owner=scout, display_name=row["display_name"], defaults={"source": Contact.Source.MANUAL, **fields}
        )
