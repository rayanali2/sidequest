from unittest import mock

from django.test import TestCase, override_settings
from pydantic_ai.models.test import TestModel

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact, Suppression
from core.messaging import SendResult
from questmaster.llm import use_model
from quests.dispatch import start_scouting
from quests.models import Event, Invite, Quest, Route
from quests.routing import fallback_ranking


@override_settings(OPENROUTER_API_KEY="", QUESTMASTER_FIXTURES=False, RESEND_API_KEY="", RESEND_FROM="")
class ScoutFlowTests(TestCase):
    def setUp(self) -> None:
        self.rayan = User.objects.create(username="rayan", display_name="Rayan", email="rayan@example.com")
        self.rythm = User.objects.create(username="rythm", display_name="Rythm", email="rythm@example.com")
        self.jimmy = User.objects.create(username="jimmy", display_name="Jimmy", email="jimmy@example.com")
        for scout in (self.rythm, self.jimmy):
            x, y = Friendship.ordered(self.rayan, scout)
            Friendship.objects.create(user_a=x, user_b=y, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")
            RoutingConsent.objects.create(scout=scout, requester=self.rayan, routing_allowed=True)
        self.runbo = Contact.objects.create(
            owner=self.rythm,
            source="MANUAL",
            display_name="Runbo Li",
            title="CEO",
            email="runbo@example.com",
            tags=["founder"],
        )
        self.priya = Contact.objects.create(
            owner=self.rythm, source="MANUAL", display_name="Priya", title="Designer", email="priya@example.com"
        )
        Contact.objects.create(owner=self.jimmy, source="MANUAL", display_name="Sam", title="Engineer")
        self.quest = Quest.objects.create(
            requester=self.rayan,
            ask="Intro chat with a founder or CEO",
            reward_type="CASH",
            reward_cents=2000,
            structured={"tags": ["founder", "ceo"], "qualifications": []},
        )
        route, link = start_scouting(self.quest, fallback_ranking(self.quest))
        self.route = route
        self.token = link.rsplit("/", 1)[-1]

    def url(self, suffix: str = "") -> str:
        return f"/api/scout/{self.token}{suffix}"

    def test_card_shows_share_and_suggestions_without_contact_details(self) -> None:
        card = self.client.get(self.url()).json()
        self.assertEqual(card["status"], "OPEN")
        self.assertEqual(card["reward"]["share_cents"], 400)
        self.assertTrue(card["reward"]["simulated"])
        self.assertEqual(card["suggested_helpers"][0]["display_name"], "Runbo Li")
        self.assertNotIn("runbo@example.com", str(card))
        self.assertEqual(Event.objects.filter(type="scout_opened").count(), 1)
        self.client.get(self.url())
        self.assertEqual(Event.objects.filter(type="scout_opened").count(), 1)  # only first open

    def test_vouch_then_forward_send_for_me(self) -> None:
        with use_model(TestModel(custom_output_args={"fits": True, "clarification": None})):
            result = self.client.post(
                self.url("/vouch"),
                {"contact_id": self.runbo.pk, "vouch": "Runbo founded two startups"},
                content_type="application/json",
            ).json()
        self.assertEqual(result["status"], "VOUCHED")
        self.assertIn("/h/", result["helper_link"])
        self.route.refresh_from_db()
        self.assertEqual((self.route.status, self.route.helper_choice), ("VOUCHED", "SUGGESTED"))
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.VOUCHED)

        with mock.patch("quests.scout.send_email", return_value=SendResult(True, "EMAIL")) as send:
            forwarded = self.client.post(
                self.url("/forward"), {"channel": "SEND_FOR_ME"}, content_type="application/json"
            ).json()
        self.assertEqual(forwarded["status"], "FORWARDED")
        to, subject, body = send.call_args.args
        self.assertEqual(to, "runbo@example.com")
        self.assertIn("a friend of Rayan", body)  # mention_allowed is off → Scout not named
        self.assertNotIn("Rythm", body)
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, Route.Status.FORWARDED)

    def test_route_vouched_names_the_helper_only_with_mention_allowed(self) -> None:
        def vouched_helper() -> dict:
            Event.objects.filter(type="route_vouched").delete()
            Route.objects.filter(pk=self.route.pk).update(status=Route.Status.PENDING)
            Quest.objects.filter(pk=self.quest.pk).update(status=Quest.Status.SCOUTING)
            self.client.post(
                self.url("/vouch"),
                {"contact_id": self.runbo.pk, "vouch": "Runbo founded two startups"},
                content_type="application/json",
            )
            return Event.objects.get(type="route_vouched").data["helper"]

        with use_model(TestModel(custom_output_args={"fits": True, "clarification": None})):
            self.assertEqual(vouched_helper(), {"title": self.runbo.title or None})
            RoutingConsent.objects.filter(scout=self.rythm).update(mention_allowed=True)
            helper = vouched_helper()
        self.assertEqual(helper["display_name"], self.runbo.display_name)
        self.assertEqual(helper["vouch"], "Runbo founded two startups")
        self.assertNotIn("email", helper)
        self.assertNotIn("phone", helper)

    def test_mention_allowed_names_the_scout(self) -> None:
        RoutingConsent.objects.filter(scout=self.rythm).update(mention_allowed=True)
        self.client.post(
            self.url("/vouch"), {"contact_id": self.runbo.pk, "vouch": "Great founder"}, content_type="application/json"
        )
        with mock.patch("quests.scout.send_email", return_value=SendResult(True, "EMAIL")) as send:
            self.client.post(self.url("/forward"), {"channel": "SEND_FOR_ME"}, content_type="application/json")
        self.assertIn("Rythm (a friend of Rayan)", send.call_args.args[2])

    def test_send_for_me_failure_keeps_route_vouched_for_copy_link(self) -> None:
        self.client.post(
            self.url("/vouch"), {"contact_id": self.runbo.pk, "vouch": "Great founder"}, content_type="application/json"
        )
        result = self.client.post(
            self.url("/forward"), {"channel": "SEND_FOR_ME"}, content_type="application/json"
        ).json()
        self.assertEqual(result["status"], "NOT_SENT")
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, Route.Status.VOUCHED)

    def test_one_clarification_then_it_goes_through(self) -> None:
        ask = TestModel(custom_output_args={"fits": False, "clarification": "Has Runbo founded a consumer app?"})
        with use_model(ask):
            first = self.client.post(
                self.url("/vouch"),
                {"contact_id": self.runbo.pk, "vouch": "Smart person"},
                content_type="application/json",
            ).json()
            self.assertEqual(first, {"status": "CLARIFY", "clarification": "Has Runbo founded a consumer app?"})
            self.assertEqual(self.client.get(self.url()).json()["clarification"], "Has Runbo founded a consumer app?")
            second = self.client.post(
                self.url("/vouch"),
                {"contact_id": self.runbo.pk, "vouch": "Yes, two consumer apps"},
                content_type="application/json",
            ).json()
        self.assertEqual(second["status"], "VOUCHED")

    def test_pick_other_contact_and_new_person(self) -> None:
        names = {c["display_name"] for c in self.client.get(self.url("/contacts?search=pri")).json()}
        self.assertEqual(names, {"Priya"})
        self.client.post(
            self.url("/vouch"),
            {"contact_id": self.priya.pk, "vouch": "Designer who tests prototypes"},
            content_type="application/json",
        )
        self.route.refresh_from_db()
        self.assertEqual(self.route.helper_choice, Route.HelperChoice.SCOUT_CHOSEN)

    def test_new_person_needs_contact_details_and_respects_suppression(self) -> None:
        bad = self.client.post(
            self.url("/vouch"), {"new_person": {"name": "Kai"}, "vouch": "x"}, content_type="application/json"
        )
        self.assertEqual(bad.status_code, 400)
        Suppression.suppress("kai@example.com", None)
        blocked = self.client.post(
            self.url("/vouch"),
            {"new_person": {"name": "Kai", "email": "KAI@example.com"}, "vouch": "x"},
            content_type="application/json",
        )
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("can't be invited", str(blocked.json()))

    def test_cannot_pick_requester_or_self(self) -> None:
        for email in ("rayan@example.com", "rythm@example.com"):
            response = self.client.post(
                self.url("/vouch"),
                {"new_person": {"name": "X", "email": email}, "vouch": "x"},
                content_type="application/json",
            )
            self.assertEqual(response.status_code, 400, email)

    def test_decline_moves_to_next_scout_and_closes_this_link(self) -> None:
        result = self.client.post(self.url("/decline"), {"reason": "no_fit"}, content_type="application/json").json()
        self.assertEqual(result["status"], "DECLINED")
        self.assertEqual(Route.objects.get(quest=self.quest, status="PENDING").scout, self.jimmy)
        self.assertEqual(self.client.get(self.url()).json()["status"], "CLOSED")

    def test_requester_never_sees_helper_contact(self) -> None:
        self.client.post(
            self.url("/vouch"), {"contact_id": self.runbo.pk, "vouch": "Great founder"}, content_type="application/json"
        )
        self.client.force_login(self.rayan)
        quest = self.client.get(f"/api/quests/{self.quest.pk}").json()
        events = self.client.get(f"/api/quests/{self.quest.pk}/events").json()
        self.assertNotIn("runbo@example.com", str(quest) + str(events))

    def test_bad_token_and_helper_token_rejected(self) -> None:
        self.assertEqual(self.client.get("/api/scout/not-a-token").status_code, 404)
        self.assertFalse(Invite.objects.filter(role="HELPER").exists())

    def test_vouch_with_contact_details_rejected(self) -> None:
        for text in ("Email her at runbo@example.com", "Call 416 555 0101 first"):
            response = self.client.post(
                self.url("/vouch"), {"contact_id": self.runbo.pk, "vouch": text}, content_type="application/json"
            )
            self.assertEqual(response.status_code, 400, text)
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, Route.Status.PENDING)

    def test_new_person_with_known_email_reuses_contact(self) -> None:
        before = Contact.objects.filter(owner=self.rythm).count()
        self.client.post(
            self.url("/vouch"),
            {"new_person": {"name": "Runbo", "email": "RUNBO@example.com"}, "vouch": "Founder I trust"},
            content_type="application/json",
        )
        self.assertEqual(Contact.objects.filter(owner=self.rythm).count(), before)
        self.route.refresh_from_db()
        self.assertEqual((self.route.helper_contact, self.route.helper_choice), (self.runbo, "SCOUT_CHOSEN"))

    def test_new_person_saved_with_quest_provenance(self) -> None:
        self.client.post(
            self.url("/vouch"),
            {"new_person": {"name": "Kai", "email": "kai@example.com"}, "vouch": "Built two apps"},
            content_type="application/json",
        )
        kai = Contact.objects.get(owner=self.rythm, display_name="Kai")
        self.assertEqual((kai.source, kai.provenance["added_on_quest"]), ("MANUAL", str(self.quest.pk)))
        self.route.refresh_from_db()
        self.assertEqual(self.route.helper_choice, Route.HelperChoice.NEW_PERSON)

    def test_person_invited_on_another_route_is_blocked(self) -> None:
        other = Contact.objects.create(
            owner=self.jimmy, source="MANUAL", display_name="Runbo", email="runbo@example.com"
        )
        Route.objects.create(quest=self.quest, scout=self.jimmy, helper_contact=other, status=Route.Status.DECLINED)
        response = self.client.post(
            self.url("/vouch"), {"contact_id": self.runbo.pk, "vouch": "Great founder"}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 400)
        names = {c["display_name"] for c in self.client.get(self.url("/contacts")).json()}
        self.assertNotIn("Runbo Li", names)

    def test_decline_reason_kept_off_requester_timeline(self) -> None:
        self.client.post(self.url("/decline"), {"reason": "no_fit"}, content_type="application/json")
        self.route.refresh_from_db()
        self.assertEqual(self.route.decline_reason, "NO_FIT")
        self.client.force_login(self.rayan)
        events = str(self.client.get(f"/api/quests/{self.quest.pk}/events").json())
        self.assertIn("Trying someone else.", events)
        self.assertNotIn("contacts fits", events)
        self.assertNotIn("can't help", events)
        self.assertNotIn("NO_FIT", events)

    def test_second_decline_is_rejected_once_moved_on(self) -> None:
        self.client.post(self.url("/decline"), {"reason": "cant_help"}, content_type="application/json")
        again = self.client.post(self.url("/decline"), {"reason": "cant_help"}, content_type="application/json")
        self.assertEqual(again.status_code, 409)
        self.assertEqual(Route.objects.filter(quest=self.quest).count(), 2)
