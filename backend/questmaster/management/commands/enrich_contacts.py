"""`python manage.py enrich_contacts`: look up public work info for consenting Scouts' contacts (SID-145).
Run it on demand (e.g. before the demo for Nitya's contacts); imports and turning consent on also start it."""

import json

from django.core.management.base import BaseCommand, CommandError

from accounts.models import User
from questmaster.enrichment import run_batch


class Command(BaseCommand):
    help = "Build cited public work profiles for contacts of Scouts who allowed it."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--scout", type=int, help="Only this Scout's contacts (user id)")
        parser.add_argument("--limit", type=int, default=50, help="Contacts per run (default 50)")

    def handle(self, *args, scout: int | None = None, limit: int = 50, **options) -> None:
        user = None
        if scout is not None:
            user = User.objects.filter(pk=scout).first()
            if user is None:
                raise CommandError(f"No user {scout}.")
        self.stdout.write(json.dumps(run_batch(scout=user, limit=limit)))
