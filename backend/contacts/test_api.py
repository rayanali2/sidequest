from django.test import TestCase

from accounts.models import User
from contacts.models import Contact, Suppression
from quests.models import Event, Quest, Route


class DeleteContactsTests(TestCase):
    def setUp(self) -> None:
        self.scout = User.objects.create(username="adarsh")
        self.other = User.objects.create(username="other")
        self.client.force_login(self.scout)
        self.google = Contact.objects.create(owner=self.scout, source="GOOGLE", display_name="G", email="g@example.com")
        self.linkedin = Contact.objects.create(owner=self.scout, source="LINKEDIN", display_name="L")
        self.theirs = Contact.objects.create(owner=self.other, source="GOOGLE", display_name="T")

    def test_delete_by_source_only_touches_my_rows(self) -> None:
        result = self.client.delete("/api/contacts?source=GOOGLE").json()
        self.assertEqual(result, {"deleted": 1, "escalated_routes": 0})
        self.assertEqual(set(Contact.objects.values_list("display_name", flat=True)), {"L", "T"})

    def test_delete_all_keeps_suppression(self) -> None:
        Suppression.suppress("g@example.com", None)
        self.client.delete("/api/contacts")
        self.assertFalse(Contact.objects.filter(owner=self.scout).exists())
        self.assertEqual(Suppression.objects.count(), 1)

    def test_active_route_using_deleted_contact_is_escalated(self) -> None:
        quest = Quest.objects.create(requester=self.other, ask="intro", status=Quest.Status.VOUCHED)
        route = Route.objects.create(
            quest=quest, scout=self.scout, helper_contact=self.google, status=Route.Status.FORWARDED
        )
        result = self.client.delete("/api/contacts").json()
        self.assertEqual(result["escalated_routes"], 1)
        route.refresh_from_db()
        self.assertEqual(route.status, Route.Status.ESCALATED)
        self.assertTrue(Event.objects.filter(quest=quest, type="route_escalated").exists())

    def test_bad_source_is_validation_error(self) -> None:
        response = self.client.delete("/api/contacts?source=INSTAGRAM")
        self.assertEqual(response.status_code, 400)
        self.assertIn("source", response.json()["error"]["fields"])
