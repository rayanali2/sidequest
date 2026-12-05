"""Run one cash quest end to end against the Stripe sandbox and check what Stripe recorded (SID-143).

    make stripe-check                 # uses STRIPE_SECRET_KEY from .env (a sk_test_ key; live keys are refused)
    make stripe-check WEBHOOKS=1      # also wait until every Stripe event for it reached /webhooks/stripe

It creates three test people (is_test, neutral names, example.com addresses), holds the bounty on a Stripe
test card, runs the quest to COMPLETED with nobody's email or SMS sent and no model called, pays both
shares into pre-verified test accounts, then reads Stripe back: one charge for the bounty and two
Transfers that add up to it. Run it against a scratch database (DATABASE_URL) if you'd rather not keep
the test people.
"""

from __future__ import annotations

import time
import uuid

from django.core.management.base import BaseCommand, CommandError
from django.test import override_settings

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact
from quests import checkin, helper, scout
from quests.dispatch import start_scouting
from quests.models import Quest
from quests.routing import fallback_ranking
from rewards import payments
from rewards import stripe_gateway as gateway
from rewards.models import LedgerEntry, StripeEvent

OFFLINE = {
    # Nothing but Stripe: no email, no SMS, no model, no search.
    "RESEND_API_KEY": "",
    "TWILIO_ACCOUNT_SID": "",
    "TWILIO_AUTH_TOKEN": "",
    "TWILIO_API_KEY_SID": "",
    "TWILIO_API_KEY_SECRET": "",
    "OPENROUTER_API_KEY": "",
    "QUESTMASTER_FIXTURES": False,
    "EXA_API_KEY": "",
    "BRAVE_SEARCH_API_KEY": "",
    # Both shares go to pre-verified test accounts made on the spot, and the work runs in this process.
    "STRIPE_DEMO_PAYOUTS": True,
    "STRIPE_DEMO_CARD": "",
    "QUEST_RUN_INLINE": True,
    "STAND_IN_DEMO": False,
}


class Command(BaseCommand):
    help = "Run one cash quest against the Stripe sandbox and check the charge and both Transfers."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--cents", type=int, default=2000, help="The bounty, in cents (CAD)")
        parser.add_argument(
            "--card", default="pm_card_bypassPending", help="A Stripe test PaymentMethod (funds available at once)"
        )
        parser.add_argument(
            "--webhooks", type=int, default=0, metavar="SECONDS",
            help="Wait this long for every Stripe event about the quest to be handled by /webhooks/stripe",
        )  # fmt: skip

    def handle(self, *args, cents: int, card: str, webhooks: int, **options) -> None:
        if not gateway.enabled():
            raise CommandError("STRIPE_SECRET_KEY isn't set (a sk_test_ key).")
        started = int(time.time()) - 5
        run = uuid.uuid4().hex[:6]
        with override_settings(**OFFLINE):
            quest = self._run(run, cents, card)
        quest.refresh_from_db()
        problems = self._verify(quest, cents)
        if webhooks:
            problems += self._webhooks(quest, started, webhooks)
        if problems:
            raise CommandError("Stripe check FAILED:\n  - " + "\n  - ".join(problems))
        self.stdout.write(self.style.SUCCESS(f"Stripe check passed (quest {quest.pk})."))

    def _run(self, run: str, cents: int, card: str) -> Quest:
        def person(role: str) -> User:
            return User.objects.create(
                username=f"stripe-check-{role}-{run}",
                display_name=f"Check {role.title()}",
                email=f"stripe-check-{role}-{run}@example.com",
                is_test=True,
            )

        requester, scout_user = person("requester"), person("scout")
        a, b = Friendship.ordered(requester, scout_user)
        Friendship.objects.create(user_a=a, user_b=b, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")
        RoutingConsent.objects.create(scout=scout_user, requester=requester, routing_allowed=True)
        helper_contact = Contact.objects.create(
            owner=scout_user,
            source=Contact.Source.MANUAL,
            display_name="Check Helper",
            title="CEO",
            email=f"stripe-check-helper-{run}@example.com",
            tags=["founder"],
        )
        quest = Quest.objects.create(
            requester=requester,
            ask="Stripe sandbox check: a 5-minute chat with a founder",
            location="Toronto",
            reward_type=Quest.RewardType.CASH,
            reward_cents=cents,
            currency="CAD",
            is_test=True,
            structured={"tags": ["founder", "ceo"], "qualifications": []},
        )
        self._step("Hold the bounty on a test card")
        quest, _ = payments.prepare(quest, test_card=card)
        if quest.payment_status != Quest.PaymentStatus.AUTHORIZED:
            raise CommandError(f"The hold didn't go through: {quest.payment_status} {quest.payment_error}")
        payments.require_authorized(quest)
        self._step("Scout picks, vouches, shares")
        dispatched = start_scouting(quest, fallback_ranking(quest))
        if dispatched is None:
            raise CommandError("Nobody was picked as Scout.")
        route, _ = dispatched
        token = scout.vouch(route, contact_id=helper_contact.pk, new_person=None, text="A founder, and kind.")
        token = token["helper_link"].rsplit("/", 1)[-1]
        scout.forward(route, channel="COPY")
        self._step("Helper says yes, checks in; both confirm")
        helper.accept_helper(token, qualified=True, available=True)
        checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=quest.pk))["pin"])
        checkin.confirm(quest.pk, role="REQUESTER", done=True, actor="Check Requester")
        checkin.helper_confirm(token, done=True)
        return Quest.objects.get(pk=quest.pk)

    def _verify(self, quest: Quest, cents: int) -> list[str]:
        problems: list[str] = []
        intent = gateway.retrieve_intent(quest.payment_intent_id)
        transfers = gateway.list_transfers(f"quest_{quest.pk}")
        rows = list(LedgerEntry.objects.filter(quest=quest).order_by("recipient_role"))
        sent = sum(t["amount"] for t in transfers)
        self._step("What Stripe recorded")
        self.stdout.write(f"  quest {quest.status}, payment {quest.payment_status}")
        self.stdout.write(
            f"  PaymentIntent {intent['id']}: {intent['status']}, received {intent.get('amount_received')} "
            f"{intent['currency']} of {intent['amount']}"
        )
        for t in transfers:
            self.stdout.write(f"  Transfer {t['id']}: {t['amount']} {t['currency']} to {t['destination']}")
        for row in rows:
            self.stdout.write(
                f"  ledger {row.recipient_role}: {row.amount_cents} {row.status} {row.stripe_transfer_id}"
            )
        self.stdout.write(f"  dashboard: https://dashboard.stripe.com/test/payments/{intent['id']}")

        def need(ok: bool, what: str) -> None:
            if not ok:
                problems.append(what)

        need(quest.status == Quest.Status.COMPLETED, f"quest is {quest.status}, not COMPLETED")
        need(intent["status"] == "succeeded", f"PaymentIntent is {intent['status']}, not succeeded")
        need(intent.get("amount_received") == cents, f"charged {intent.get('amount_received')}, not {cents}")
        need(len(transfers) == 2, f"{len(transfers)} Transfers, not 2")
        need(sent == cents, f"Transfers add up to {sent}, not {cents}")
        need(
            {t["id"] for t in transfers} == {row.stripe_transfer_id for row in rows},
            "the ledger's Transfer ids don't match Stripe's",
        )
        need(all(row.status == LedgerEntry.Status.TRANSFERRED for row in rows), "not every share is TRANSFERRED")
        return problems

    def _webhooks(self, quest: Quest, since: int, seconds: int) -> list[str]:
        """Every Stripe event about this quest's PaymentIntent or Transfers was handled once by our endpoint."""
        self._step(f"Webhooks (waiting up to {seconds} s)")
        ours = {quest.payment_intent_id} | set(
            LedgerEntry.objects.filter(quest=quest)
            .exclude(stripe_transfer_id="")
            .values_list("stripe_transfer_id", flat=True)
        )
        deadline = time.monotonic() + seconds
        while True:
            events = [
                e for e in gateway.list_events(since) if (e.get("data", {}).get("object") or {}).get("id") in ours
            ]
            handled = set(
                StripeEvent.objects.filter(event_id__in=[e["id"] for e in events]).values_list("event_id", flat=True)
            )
            missing = [e for e in events if e["id"] not in handled]
            if events and not missing:
                for e in sorted(events, key=lambda e: e["created"]):
                    self.stdout.write(f"  handled {e['type']}")
                return []
            if time.monotonic() > deadline:
                if not events:
                    return ["Stripe has no events for this quest yet"]
                return [f"not handled by /webhooks/stripe: {', '.join(e['type'] for e in missing)}"]
            time.sleep(2)

    def _step(self, text: str) -> None:
        self.stdout.write(self.style.MIGRATE_HEADING(text))
