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
        adarsh = User.objects.get(username="demo_adarsh")
        contacts = Contact.objects.filter(owner=adarsh)
        self.assertEqual(contacts.count(), 7)
        self.assertEqual(contacts.get(display_name="Runbo Li").company, "Magic Hour")
        self.assertEqual(
            set(Contact.objects.filter(owner__username="demo_jimmy").values_list("display_name", flat=True)),
            {"Jack", "Sammy"},
        )
        self.assertTrue(User.objects.get(username="demo_rayan").photo_url.endswith("/people/rayan.jpg"))
        self.assertTrue(User.objects.get(username="demo_adarsh").photo_url.endswith("/people/adarsh.jpg"))
        self.assertTrue(User.objects.get(username="demo_jimmy").photo_url.endswith("/people/jimmy.jpg"))
        self.assertTrue(all("test-data" in c.tags for c in contacts))
        self.assertTrue(all(c.email.endswith("@example.com") for c in contacts if c.email))
        self.assertTrue(RoutingConsent.objects.get(scout=adarsh).routing_allowed)
        self.assertFalse(RoutingConsent.objects.get(scout__username="demo_jimmy").routing_allowed)

    def test_reset_wipes_only_test_data(self) -> None:
        real = User.objects.create(username="real-person")
        self.seed()
        self.seed("--reset")
        self.assertTrue(User.objects.filter(pk=real.pk).exists())
        self.assertEqual(User.objects.filter(is_test=True).count(), 3)


class SeedRealInboxTests(TestCase):
    def test_a_deployed_demo_points_the_scout_and_helper_at_real_inboxes(self) -> None:
        """The deployed demo sends real email: Adarsh's invites and Runbo's go to inboxes someone reads."""
        call_command(
            "seed_demo",
            "--scout-email",
            "me+scout@gmail.com",
            "--helper-email",
            "me+helper@gmail.com",
            stdout=open("/dev/null", "w"),
        )
        adarsh = User.objects.get(username="demo_adarsh")
        self.assertEqual(adarsh.email, "me+scout@gmail.com")
        self.assertEqual(Contact.objects.get(owner=adarsh, display_name="Runbo Li").email, "me+helper@gmail.com")
        self.assertEqual(User.objects.get(username="demo_rayan").email, "rayan.demo@example.com")
