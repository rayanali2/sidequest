from django.db import IntegrityError, transaction
from django.test import TestCase

from accounts.models import Friendship, RoutingConsent, User


def make_user(name: str) -> User:
    return User.objects.create(username=name, display_name=name.title())


class FriendshipTests(TestCase):
    def setUp(self) -> None:
        self.rayan, self.adarsh = make_user("rayan"), make_user("adarsh")

    def test_ordered_pair_and_uniqueness(self) -> None:
        a, b = Friendship.ordered(self.adarsh, self.rayan)
        self.assertLess(a.pk, b.pk)
        Friendship.objects.create(user_a=a, user_b=b)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Friendship.objects.create(user_a=a, user_b=b)

    def test_unordered_pair_rejected_by_database(self) -> None:
        a, b = Friendship.ordered(self.rayan, self.adarsh)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Friendship.objects.create(user_a=b, user_b=a)

    def test_cannot_befriend_self(self) -> None:
        with self.assertRaises(ValueError):
            Friendship.ordered(self.rayan, self.rayan)

    def test_confirmed_only_when_both_confirm(self) -> None:
        a, b = Friendship.ordered(self.rayan, self.adarsh)
        friendship = Friendship(user_a=a, user_b=b, confirmed_by_a=True)
        friendship.refresh_status()
        self.assertEqual(friendship.status, Friendship.Status.PENDING)
        friendship.confirmed_by_b = True
        friendship.refresh_status()
        self.assertEqual(friendship.status, Friendship.Status.CONFIRMED)

    def test_removed_is_not_resurrected(self) -> None:
        a, b = Friendship.ordered(self.rayan, self.adarsh)
        friendship = Friendship(user_a=a, user_b=b, confirmed_by_a=True, confirmed_by_b=True)
        friendship.status = Friendship.Status.REMOVED
        friendship.refresh_status()
        self.assertEqual(friendship.status, Friendship.Status.REMOVED)


class RoutingConsentTests(TestCase):
    def test_defaults_off_and_unique_and_not_self(self) -> None:
        scout, requester = make_user("scout"), make_user("requester")
        consent = RoutingConsent.objects.create(scout=scout, requester=requester)
        self.assertFalse(consent.routing_allowed)
        self.assertFalse(consent.mention_allowed)
        with self.assertRaises(IntegrityError), transaction.atomic():
            RoutingConsent.objects.create(scout=scout, requester=requester)
        with self.assertRaises(IntegrityError), transaction.atomic():
            RoutingConsent.objects.create(scout=scout, requester=scout)

    def test_enrichment_defaults_off(self) -> None:
        self.assertFalse(make_user("someone").enrichment_allowed)
