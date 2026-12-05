from django.db import IntegrityError, transaction
from django.test import TestCase

from accounts.models import User
from quests.models import Quest
from rewards.models import LedgerEntry


class LedgerEntryTests(TestCase):
    def setUp(self) -> None:
        requester = User.objects.create(username="rayan")
        self.quest = Quest.objects.create(requester=requester, ask="intro", reward_type="CASH", reward_cents=2000)

    def entry(self, **kwargs) -> LedgerEntry:
        defaults = {
            "quest": self.quest,
            "recipient_role": "HELPER",
            "amount_cents": 1600,
            "currency": "CAD",
            "idempotency_key": f"{self.quest.pk}:HELPER",
        }
        return LedgerEntry.objects.create(**(defaults | kwargs))

    def test_idempotency_key_and_one_row_per_role(self) -> None:
        self.entry()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.entry()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.entry(idempotency_key="other")

    def test_always_simulated(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.entry(simulated=False)

    def test_rows_are_never_deleted(self) -> None:
        with self.assertRaises(RuntimeError):
            self.entry().delete()
