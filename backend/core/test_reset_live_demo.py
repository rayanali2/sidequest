from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from accounts.models import RoutingConsent, User
from accounts.test_auth import SECRET, make_token
from contacts.models import Contact
from quests.models import Quest


class ResetLiveDemoTests(TestCase):
    def setUp(self):
        self.requester = User.objects.create(username="one", supabase_sub="one")
        self.scout = User.objects.create(username="two", supabase_sub="two")
        self.other = User.objects.create(username="other", is_test=True)
        self.env = patch.dict("os.environ", {"DEMO_REQUESTER_SUB": "one", "DEMO_SCOUT_SUB": "two"})
        self.env.start()
        self.addCleanup(self.env.stop)

    def reset(self):
        call_command("reset_live_demo", stdout=StringIO())

    def test_setup_and_scoped_reset(self):
        self.reset()
        self.requester.refresh_from_db()
        self.assertTrue(self.requester.is_test)
        self.assertTrue(RoutingConsent.objects.get(scout=self.scout, requester=self.requester).routing_allowed)
        self.assertTrue(Contact.objects.filter(owner=self.scout, display_name="Runbo Li").exists())
        demo = Quest.objects.create(requester=self.requester, ask="demo", is_test=True)
        other = Quest.objects.create(requester=self.other, ask="other", is_test=True)
        self.reset()
        self.assertFalse(Quest.objects.filter(pk=demo.pk).exists())
        self.assertTrue(Quest.objects.filter(pk=other.pk).exists())
        self.assertEqual(Contact.objects.filter(owner=self.scout, display_name="Runbo Li").count(), 1)

    def test_open_hold_prevents_reset(self):
        self.reset()
        quest = Quest.objects.create(
            requester=self.requester, ask="demo", is_test=True, payment_status=Quest.PaymentStatus.AUTHORIZED
        )
        with self.assertRaises(CommandError):
            self.reset()
        self.assertTrue(Quest.objects.filter(pk=quest.pk).exists())

    def test_existing_account_data_is_not_repurposed(self):
        Quest.objects.create(requester=self.requester, ask="existing")
        with self.assertRaises(CommandError):
            self.reset()
        self.requester.refresh_from_db()
        self.assertFalse(self.requester.is_test)

    @override_settings(
        DEBUG=False, DEV_AUTH_ENABLED=False, SUPABASE_JWT_SECRET=SECRET, SUPABASE_URL="", SUPABASE_JWKS_URL=""
    )
    def test_real_bearer_auth_survives_reset_without_dev_bypass(self):
        self.reset()
        self.assertEqual(self.client.get("/api/me", headers={"X-Dev-User": self.requester.username}).status_code, 401)
        response = self.client.get("/api/me", headers={"Authorization": f"Bearer {make_token(sub='one')}"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["display_name"], "Rayan")
