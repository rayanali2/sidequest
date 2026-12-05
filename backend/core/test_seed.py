from django.core.management import call_command
from django.test import TestCase

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact


class SeedDemoTests(TestCase):
    def seed(self, *args) -> None:
        call_command("seed_demo", *args, stdout=open("/dev/null", "w"))

    def test_seed_is_idempotent_and_labeled(self) -> None:
        self.seed()
        self.seed()
        self.assertEqual(User.objects.filter(is_test=True).count(), 3)
        self.assertEqual(Friendship.objects.filter(status=Friendship.Status.CONFIRMED).count(), 2)
        rythm = User.objects.get(username="demo_rythm")
        contacts = Contact.objects.filter(owner=rythm)
        self.assertEqual(contacts.count(), 5)
        self.assertTrue(all("test-data" in c.tags for c in contacts))
        self.assertTrue(all(c.email.endswith("@example.com") for c in contacts if c.email))
        self.assertEqual(
            sorted(c.display_name for c in contacts), ["Jack", "Jay", "Nitya", "Runbo Li", "Sammy"]
        )  # the demo cast, first names only for the rest
        self.assertFalse(Contact.objects.filter(display_name__icontains="Priya").exists())
        runbo = contacts.get(display_name="Runbo Li")
        self.assertEqual((runbo.title, runbo.company), ("CEO", "Magic Hour"))
        for other in contacts.exclude(pk=runbo.pk):  # nothing invented about them
            self.assertEqual((other.title, other.company, other.email, other.phone), ("", "", "", ""))
        self.assertTrue(RoutingConsent.objects.get(scout=rythm).routing_allowed)
        self.assertFalse(RoutingConsent.objects.get(scout__username="demo_jimmy").routing_allowed)

    def test_reset_wipes_only_test_data(self) -> None:
        real = User.objects.create(username="real-person")
        self.seed()
        self.seed("--reset")
        self.assertTrue(User.objects.filter(pk=real.pk).exists())
        self.assertEqual(User.objects.filter(is_test=True).count(), 3)
