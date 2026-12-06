"""Get the deployed server ready for the judge demo: one Requester signed in to the app, and a judge holding one phone
who plays both the Scout and the Helper (see `make judge-demo`).

    manage.py setup_judge_demo --requester-email you@example.com [--scout-email ...] [--helper-email ...]

- The Requester is an account that has signed in to the app once. It is marked as test data (its quests stay out of
  /metrics) and its earlier demo quests are deleted. An account with real quests or contacts is refused.
- The Scout, Adarsh, is a server-side test person who never signs in: the judge acts through the Scout link the
  laptop shows as a QR. His email (`--scout-email`) receives the Scout link too, as a backup.
- Runbo Li, in Adarsh's contacts, is the Helper. The judge opens his page from the Scout page ("Helper link");
  `--helper-email` lets "Send it for me" reach a real inbox as well.
Run it before the demo and again between runs. Safe to repeat.
"""

from __future__ import annotations

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import User
from contacts.models import Contact
from core.management.commands.reset_live_demo import link_demo_scout
from quests.models import Quest

SCOUT_USERNAME = "judge_demo_adarsh"
SCOUT_PLACEHOLDER_EMAIL = "adarsh.demo@example.com"


def masked(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:2]}…@{domain}" if domain else "…"


class Command(BaseCommand):
    help = "Set up (or reset) the judge demo: the Requester's account, Adarsh as Scout, Runbo as Helper."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--requester-email", required=True, help="The account signed in to the app.")
        parser.add_argument("--scout-email", default="", help="Where Adarsh's Scout email goes (optional).")
        parser.add_argument("--helper-email", default="", help="Where Runbo's Helper email goes (optional).")

    @transaction.atomic
    def handle(self, *args, requester_email: str, scout_email: str = "", helper_email: str = "", **options) -> None:
        requester = User.objects.filter(email__iexact=requester_email.strip(), is_active=True).first()
        if not requester or not requester.supabase_sub:
            raise CommandError(
                f"No signed-in account for {masked(requester_email)}. Sign in to the app once, then rerun."
            )
        if not requester.is_test and (requester.quests.exists() or Contact.objects.filter(owner=requester).exists()):
            raise CommandError("Refusing to use an account that already has real quests or contacts.")

        quests = Quest.objects.filter(requester=requester, is_test=True)
        held = Quest.PaymentStatus.AUTHORIZED, Quest.PaymentStatus.REQUIRES_PAYMENT
        if quests.filter(payment_status__in=held).exists():
            raise CommandError(
                "A demo quest still holds a reward. Cancel it in the app (it releases the hold), then rerun."
            )
        removed = quests.count()
        quests.delete()
        requester.is_test = True
        requester.save(update_fields=["is_test"])

        scout, _ = User.objects.get_or_create(username=SCOUT_USERNAME, defaults={"display_name": "Adarsh"})
        scout.display_name = "Adarsh"
        scout.email = scout_email.strip() or SCOUT_PLACEHOLDER_EMAIL
        scout.is_test = True
        scout.supabase_sub = None
        scout.set_unusable_password()
        scout.save()
        if scout.pk == requester.pk:
            raise CommandError("The Requester and the Scout must be different people.")

        link_demo_scout(requester, scout, helper_email=helper_email.strip())
        self.stdout.write(
            self.style.SUCCESS(
                f"Judge demo ready: {requester.display_name or requester.username} ({masked(requester.email)}) asks; "
                f"Adarsh scouts ({masked(scout.email)}); Runbo Li helps. Removed {removed} earlier demo quest(s)."
            )
        )
