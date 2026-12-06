from io import StringIO

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact
from quests.models import Quest


class SetupJudgeDemoTests(TestCase):
    """The judge demo: one signed-in Requester, Adarsh as a Scout who never signs in, Runbo as the Helper."""

    def setUp(self):
        self.requester = User.objects.create(username="me", email="Me@Example.com", supabase_sub="sub-me")

    def setup(self, **options) -> str:
        out = StringIO()
        call_command("setup_judge_demo", requester_email="me@example.com", stdout=out, **options)
        return out.getvalue()

    def test_links_the_requester_to_a_scout_who_never_signs_in(self):
        out = self.setup(scout_email="scout@example.org", helper_email="helper@example.org")
        scout = User.objects.get(username="judge_demo_adarsh")
        self.requester.refresh_from_db()
        self.assertTrue(self.requester.is_test)
        self.assertEqual((scout.display_name, scout.email, scout.is_test), ("Adarsh", "scout@example.org", True))
        self.assertIsNone(scout.supabase_sub)
        self.assertFalse(scout.has_usable_password())
        a, b = Friendship.ordered(self.requester, scout)
        self.assertEqual(Friendship.objects.get(user_a=a, user_b=b).status, Friendship.Status.CONFIRMED)
        self.assertTrue(RoutingConsent.objects.get(scout=scout, requester=self.requester).routing_allowed)
        self.assertEqual(Contact.objects.get(owner=scout, display_name="Runbo Li").email, "helper@example.org")
        self.assertIn("Judge demo ready", out)
        self.assertNotIn("scout@example.org", out)  # addresses are masked in the output

    def test_rerun_clears_only_the_requesters_demo_quests(self):
        self.setup()
        mine = Quest.objects.create(requester=self.requester, ask="demo", is_test=True)
        theirs = Quest.objects.create(requester=User.objects.create(username="x", is_test=True), ask="x", is_test=True)
        self.setup()
        self.assertFalse(Quest.objects.filter(pk=mine.pk).exists())
        self.assertTrue(Quest.objects.filter(pk=theirs.pk).exists())
        self.assertEqual(User.objects.filter(username="judge_demo_adarsh").count(), 1)
        self.assertEqual(Contact.objects.filter(display_name="Runbo Li").count(), 1)

    def test_an_open_hold_stops_the_reset(self):
        self.setup()
        Quest.objects.create(
            requester=self.requester, ask="held", is_test=True, payment_status=Quest.PaymentStatus.AUTHORIZED
        )
        with self.assertRaisesMessage(CommandError, "Cancel it in the app"):
            self.setup()

    def test_a_real_account_with_quests_is_refused(self):
        Quest.objects.create(requester=self.requester, ask="real")
        with self.assertRaisesMessage(CommandError, "real quests or contacts"):
            self.setup()
        self.requester.refresh_from_db()
        self.assertFalse(self.requester.is_test)

    def test_an_account_that_never_signed_in_is_refused(self):
        with self.assertRaisesMessage(CommandError, "Sign in to the app once"):
            call_command("setup_judge_demo", requester_email="nobody@example.com", stdout=StringIO())
