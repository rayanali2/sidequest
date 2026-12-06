from django.db import IntegrityError, transaction
from django.test import TestCase

from accounts.models import User
from quests.models import AppendOnlyError, Event, Quest, Route


class QuestModelTests(TestCase):
    def setUp(self) -> None:
        self.requester = User.objects.create(username="rayan")
        self.scout = User.objects.create(username="adarsh")

    def make_quest(self, **kwargs) -> Quest:
        defaults = {"requester": self.requester, "ask": "5-min intro chat with a founder"}
        return Quest.objects.create(**(defaults | kwargs))

    def test_defaults(self) -> None:
        quest = self.make_quest()
        self.assertEqual(quest.status, Quest.Status.CREATED)
        self.assertEqual(quest.helper_share_pct, 80)
        self.assertEqual(quest.payment_status, Quest.PaymentStatus.NONE)
        self.assertFalse(quest.is_final)

    def test_only_cash_quests_carry_an_amount(self) -> None:
        self.make_quest(reward_type=Quest.RewardType.CASH, reward_cents=2000)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_quest(reward_type=Quest.RewardType.FREE, reward_cents=500)

    def test_share_pct_capped(self) -> None:
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_quest(helper_share_pct=101)

    def test_one_active_route_per_quest(self) -> None:
        quest = self.make_quest()
        Route.objects.create(quest=quest, scout=self.scout)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Route.objects.create(quest=quest, scout=self.scout, position=1)
        Route.objects.filter(quest=quest).update(status=Route.Status.DECLINED)
        Route.objects.create(quest=quest, scout=self.scout, position=1)  # allowed after decline


class EventTests(TestCase):
    def test_events_are_append_only(self) -> None:
        event = Event.objects.create(actor_kind=Event.ActorKind.SYSTEM, type="test")
        event.summary = "edited"
        with self.assertRaises(AppendOnlyError):
            event.save()
        with self.assertRaises(AppendOnlyError):
            event.delete()

    def test_ids_increase_for_last_event_id(self) -> None:
        first = Event.objects.create(actor_kind="SYSTEM", type="a")
        second = Event.objects.create(actor_kind="SYSTEM", type="b")
        self.assertGreater(second.pk, first.pk)
