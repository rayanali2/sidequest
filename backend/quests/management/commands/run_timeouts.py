"""`python manage.py run_timeouts`: fire due step timeouts (SID-95) and retry unfinished Stripe test-mode
captures/releases (SID-138). One per deployment; `--once` for tests and cron. Runs as the `timeouts`
service in docker compose."""

import logging
import time

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import DatabaseError, close_old_connections

from quests.timeouts import run_due
from rewards.payments import retry_due

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Fire due Scout/Helper/check-in timeouts and Stripe retries every TIMEOUT_TICK_S seconds."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--once", action="store_true", help="Fire what's due now and exit")

    def handle(self, *args, once: bool = False, **options) -> None:
        self.stdout.write(
            f"Timeouts: Scout {settings.TIMEOUT_SCOUT_S}s, Helper {settings.TIMEOUT_HELPER_S}s, "
            f"check-in {settings.TIMEOUT_CHECKIN_S}s. AI stand-ins for new quests: "
            f"{'on (demo)' if settings.STAND_IN_DEMO else 'off'}."
        )
        while True:
            try:
                fired = run_due()
                retried = retry_due()
            except DatabaseError:  # e.g. Postgres restarting: keep the clock alive and retry
                logger.exception("Timeout tick failed")
                fired = retried = 0
            if fired:
                self.stdout.write(f"Fired {fired} timeout(s).")
            if retried:
                self.stdout.write(f"Retried Stripe work for {retried} quest(s).")
            if once:
                return
            close_old_connections()  # long-running loop: drop dead or stale connections between ticks
            if not fired:
                time.sleep(settings.TIMEOUT_TICK_S)
