from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone
from pydantic_ai.models.test import TestModel

from accounts.models import User
from questmaster.llm import use_model
from quests.models import Event, Quest

DEMO_ASK = "Need a 5-min intro chat with a founder who builds consumer apps, at Stan HQ today."


def screen_output(**overrides) -> dict:
    return {
        "allowed": True,
        "category": None,
        "explanation": None,
        "structured_ask": "A 5-minute intro chat with a consumer-app founder at Stan HQ today.",
        "qualifications": ["founder of a consumer app"],
        "tags": ["founder", "consumer", "apps"],
        "off_wedge": None,
    } | overrides


@override_settings(OPENROUTER_API_KEY="", QUESTMASTER_FIXTURES=False)
class QuestCreateTests(TestCase):
    def setUp(self) -> None:
        self.rayan = User.objects.create(username="rayan", display_name="Rayan")
        self.client.force_login(self.rayan)

    def post(self, **body):
        return self.client.post("/api/quests", {"ask": DEMO_ASK} | body, content_type="application/json")

    def test_cash_quest_created_with_split_screening_and_events(self) -> None:
        with use_model(TestModel(custom_output_args=screen_output())):
            response = self.post(reward_type="CASH", reward_cents=2000, currency="cad", location="Stan HQ")
        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(body["status"], "CREATED")
        self.assertEqual(body["currency"], "CAD")
        self.assertEqual((body["split"]["helper_cents"], body["split"]["scout_cents"]), (1600, 400))
        self.assertTrue(body["split"]["simulated"])
        self.assertEqual(body["structured"]["tags"], ["founder", "consumer", "apps"])
        self.assertTrue(body["viewer_token"])
        types = list(Event.objects.filter(quest_id=body["id"]).values_list("type", "actor_kind"))
        self.assertEqual(types, [("quest_created", "HUMAN"), ("screened", "AI")])
        # The viewer token opens the live timeline.
        timeline = self.client.get(f"/api/quests/{body['id']}/events?token={body['viewer_token']}")
        self.assertEqual(timeline.status_code, 200)

    def test_rejected_ask_is_422_with_explanation_and_nothing_created(self) -> None:
        rejection = screen_output(
            allowed=False, category="locating_a_person", explanation="OneAway doesn't help locate people."
        )
        with use_model(TestModel(custom_output_args=rejection)):
            response = self.post(ask="Find where my ex lives")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"]["code"], "SCREENING_REJECTED")
        self.assertIn("locate", response.json()["error"]["message"])
        self.assertFalse(Quest.objects.exists())

    def test_no_model_key_falls_back_to_rules(self) -> None:
        ok = self.post()
        self.assertEqual(ok.status_code, 201)
        screened = Event.objects.get(type="screened")
        self.assertEqual(screened.actor_kind, "SYSTEM")
        self.assertTrue(Event.objects.filter(type="ai_fallback_used").exists())
        self.assertEqual(self.post(ask="Pay someone to write my essay").status_code, 422)

    def test_free_and_perk_quests(self) -> None:
        free = self.post().json()
        self.assertEqual((free["reward_type"], free["split"]["total_cents"]), ("FREE", 0))
        perk = self.post(reward_type="PERK", perk="Coffee on me")
        self.assertEqual(perk.status_code, 201)
        self.assertEqual(self.post(reward_type="PERK").status_code, 400)

    def test_validation(self) -> None:
        cases = [
            ({"reward_type": "CASH"}, "reward_cents"),
            ({"reward_type": "FREE", "reward_cents": 500}, "reward_cents"),
            ({"currency": "CA"}, "currency"),
            ({"window_end": (timezone.now() - timedelta(hours=1)).isoformat()}, "window_end"),
            ({"ask": ""}, "ask"),
        ]
        for body, field in cases:
            response = self.post(**body)
            self.assertEqual(response.status_code, 400, body)
            self.assertIn(field, response.json()["error"]["fields"], body)

    def test_idempotency_key_returns_same_quest(self) -> None:
        first = self.post(idempotency_key="tap-1")
        second = self.post(idempotency_key="tap-1")
        self.assertEqual((first.status_code, second.status_code), (201, 200))
        self.assertEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(Quest.objects.count(), 1)

    def test_list_and_detail_are_requester_only(self) -> None:
        quest_id = self.post().json()["id"]
        self.assertEqual(len(self.client.get("/api/quests").json()), 1)
        other = User.objects.create(username="other")
        self.client.force_login(other)
        self.assertEqual(self.client.get("/api/quests").json(), [])
        self.assertEqual(self.client.get(f"/api/quests/{quest_id}").status_code, 404)

    def test_test_personas_create_test_quests(self) -> None:
        self.rayan.is_test = True
        self.rayan.save()
        quest_id = self.post().json()["id"]
        self.assertTrue(Quest.objects.get(pk=quest_id).is_test)


class SplitPreviewTests(TestCase):
    def setUp(self) -> None:
        self.client.force_login(User.objects.create(username="rayan"))

    def test_preview(self) -> None:
        body = self.client.get("/api/quests/split-preview?reward_cents=2000&currency=cad").json()
        self.assertEqual((body["helper_cents"], body["scout_cents"], body["currency"]), (1600, 400, "CAD"))
        self.assertEqual(self.client.get("/api/quests/split-preview?reward_cents=abc").status_code, 400)
        self.assertEqual(self.client.get("/api/quests/split-preview?reward_cents=-5").status_code, 400)
