from unittest import mock

from django.test import TestCase, override_settings
from pydantic_ai.messages import ModelResponse, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact
from questmaster import web
from questmaster.llm import use_model
from questmaster.ranking import (
    RankDeps,
    fetch_page,
    get_contact,
    rank_quest,
    search_all_scouts,
    search_contacts,
    web_search,
)
from quests.models import Event, Quest, Route


def scripted(*steps):
    """A FunctionModel that plays tool calls / final outputs in order. Each step: (tool_name|None, args).
    None means "the final result tool"."""
    calls = iter(steps)

    def respond(messages, info: AgentInfo) -> ModelResponse:
        tool, args = next(calls)
        name = tool or info.output_tools[0].name
        return ModelResponse(parts=[ToolCallPart(name, args)])

    return FunctionModel(respond)


class Ctx:  # minimal RunContext stand-in for calling tools directly
    def __init__(self, deps):
        self.deps = deps


@override_settings(
    OPENROUTER_API_KEY="",
    QUESTMASTER_FIXTURES=False,
    EXA_API_KEY="",
    BRAVE_SEARCH_API_KEY="",
    RANK_AGENT_TOOL_CALLS=8,
    QUEST_RUN_INLINE=True,
    RESEND_API_KEY="",
)
class RankingFixture(TestCase):
    def setUp(self) -> None:
        self.rayan = User.objects.create(username="rayan", display_name="Rayan", email="rayan@example.com")
        self.adarsh = User.objects.create(
            username="adarsh", display_name="Adarsh", email="adarsh@example.com", enrichment_allowed=True
        )
        x, y = Friendship.ordered(self.rayan, self.adarsh)
        Friendship.objects.create(user_a=x, user_b=y, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")
        RoutingConsent.objects.create(scout=self.adarsh, requester=self.rayan, routing_allowed=True)
        self.runbo = Contact.objects.create(
            owner=self.adarsh,
            source="MANUAL",
            display_name="Runbo Li",
            title="CEO",
            email="runbo@example.com",
            phone="+14165550101",
            tags=["founder"],
        )
        self.sam = Contact.objects.create(owner=self.adarsh, source="MANUAL", display_name="Sam", title="Engineer")
        self.quest = Quest.objects.create(
            requester=self.rayan,
            ask="Intro chat with a founder or CEO",
            structured={"tags": ["founder", "ceo"], "qualifications": []},
        )

    def deps(self, **kw) -> RankDeps:
        return RankDeps(
            quest=self.quest,
            pool={self.adarsh.pk: [self.runbo, self.sam]},
            enrichment_allowed={self.adarsh.pk: True},
            soft_limit=7,
            **kw,
        )

    def good_ranking(self, **helper) -> dict:
        pick = {
            "contact_id": self.runbo.pk,
            "reason": "A CEO and founder.",
            "evidence": [{"type": "field", "field": "title", "value": "CEO"}],
            "confidence": "high",
        } | helper
        return {"scouts": [{"scout_id": self.adarsh.pk, "reason": "Knows founders.", "helpers": [pick]}]}


class ToolTests(RankingFixture):
    def test_search_never_returns_email_or_phone_and_stays_in_pool(self) -> None:
        result = search_contacts(Ctx(self.deps()), self.adarsh.pk, "ceo founder")
        top = result["results"][0]
        self.assertEqual(top["contact_id"], self.runbo.pk)
        self.assertNotIn("email", top)
        self.assertNotIn("runbo@example.com", str(result))
        self.assertIn("error", search_contacts(Ctx(self.deps()), 999, "ceo"))
        self.assertEqual(get_contact(Ctx(self.deps()), 12345), {"error": "Not available."})

    def second_scout(self) -> tuple[User, list[Contact]]:
        nitya = User.objects.create(username="nitya", display_name="Nitya", email="nitya@example.com")
        contacts = [
            Contact.objects.create(
                owner=nitya, source="MANUAL", display_name=f"Founder {i}", title="Founder", email=f"f{i}@example.com"
            )
            for i in range(12)
        ]
        contacts.append(
            Contact.objects.create(
                owner=nitya,
                source="MANUAL",
                display_name="Pat",
                title="Designer",
                public_profile={"summary": "CEO of a namesake company", "confidence": "low"},
            )
        )
        return nitya, contacts

    def test_search_all_scouts_covers_every_scout_in_one_call(self) -> None:
        nitya, contacts = self.second_scout()
        deps = self.deps()
        deps.pool[nitya.pk] = contacts
        result = search_all_scouts(Ctx(deps), "ceo founder")
        by_scout = {s["scout_id"]: s for s in result["scouts"]}
        self.assertEqual(set(by_scout), {self.adarsh.pk, nitya.pk})
        # Adarsh's Runbo matches both words, so Adarsh comes first even though Nitya has more matches.
        self.assertEqual(result["scouts"][0]["scout_id"], self.adarsh.pk)
        self.assertEqual(by_scout[self.adarsh.pk]["results"][0]["contact_id"], self.runbo.pk)
        self.assertEqual(by_scout[self.adarsh.pk]["matches"], 1)
        # Count is every match; the list is capped per Scout. A low-confidence profile isn't searched or shown.
        self.assertEqual(by_scout[nitya.pk]["matches"], 12)
        self.assertEqual(len(by_scout[nitya.pk]["results"]), 5)
        self.assertEqual(len(search_all_scouts(Ctx(deps), "founder", per_scout=50)["scouts"][0]["results"]), 10)
        self.assertNotIn("namesake", str(search_all_scouts(Ctx(deps), "designer")))
        self.assertNotIn("@example.com", str(result))
        self.assertNotIn("+1416", str(result))
        self.assertEqual(deps.tool_calls, 3)
        self.assertEqual(deps.steps[0]["tool"], "search_all_scouts")

    def test_search_all_scouts_only_sees_the_pool_and_counts_against_budget(self) -> None:
        self.second_scout()  # a Scout with contacts who isn't in this quest's pool
        deps = self.deps()
        deps.soft_limit = 1
        first = search_all_scouts(Ctx(deps), "founder")
        self.assertEqual([s["scout_id"] for s in first["scouts"]], [self.adarsh.pk])
        self.assertIn("Budget reached", search_all_scouts(Ctx(deps), "founder")["error"])
        self.assertIn("Budget reached", search_contacts(Ctx(deps), self.adarsh.pk, "ceo")["error"])

    def test_web_tools_respect_consent_names_and_seen_urls(self) -> None:
        deps = self.deps()
        deps.enrichment_allowed[self.adarsh.pk] = False
        self.assertIn("allowed", web_search(Ctx(deps), self.runbo.pk, "Runbo Li CEO startup")["error"])
        deps.enrichment_allowed[self.adarsh.pk] = True
        self.assertIn("bare names", web_search(Ctx(deps), self.runbo.pk, "Runbo Li")["error"])
        self.assertIn("configured", web_search(Ctx(deps), self.runbo.pk, "Runbo Li CEO startup")["error"])
        self.assertIn("Only pages", fetch_page(Ctx(deps), "https://example.com/x")["error"])

    def test_web_search_is_about_one_pool_contact_whose_scout_consented(self) -> None:
        deps = self.deps()
        deps.enrichment_allowed[self.adarsh.pk] = True
        # Not a contact in the pool (e.g. a non-consenting Scout's contact): refused before any search.
        self.assertEqual(web_search(Ctx(deps), 999_999, "Grace Hopper Navy admiral"), {"error": "Not available."})
        # A consenting Scout's contact can't be the pretext for researching someone else.
        other = web_search(Ctx(deps), self.runbo.pk, "Grace Hopper Navy admiral")
        self.assertIn("include their name or company", other["error"])

    def test_blocked_domains_filtered(self) -> None:
        self.assertTrue(web.domain_blocked("https://www.spokeo.com/Runbo-Li"))
        self.assertTrue(web.domain_blocked("https://instagram.com/someone"))
        self.assertFalse(web.domain_blocked("https://techcrunch.com/article"))

    def test_soft_budget_tells_model_to_finish(self) -> None:
        deps = self.deps()
        deps.soft_limit = 1
        search_contacts(Ctx(deps), self.adarsh.pk, "ceo")
        self.assertIn("Budget reached", search_contacts(Ctx(deps), self.adarsh.pk, "ceo")["error"])


class RankQuestTests(RankingFixture):
    def test_agent_ranking_validated_merged_and_steps_logged(self) -> None:
        model = scripted(
            ("search_contacts", {"scout_id": self.adarsh.pk, "query": "founder ceo"}), (None, self.good_ranking())
        )
        with use_model(model):
            ranking, used_fallback = rank_quest(self.quest)
        self.assertFalse(used_fallback)
        helper = ranking["scouts"][0]["helpers"][0]
        self.assertEqual(helper["contact_id"], self.runbo.pk)
        self.assertEqual(Event.objects.filter(quest=self.quest, type="agent_step").count(), 1)
        self.assertEqual(Event.objects.get(quest=self.quest, type="ai_call").data["outcome"], "ok")

    def test_agent_can_rank_from_one_search_of_all_scouts(self) -> None:
        model = scripted(("search_all_scouts", {"query": "founder ceo"}), (None, self.good_ranking()))
        with use_model(model):
            ranking, used_fallback = rank_quest(self.quest)
        self.assertFalse(used_fallback)
        self.assertEqual(ranking["scouts"][0]["helpers"][0]["contact_id"], self.runbo.pk)
        step = Event.objects.get(quest=self.quest, type="agent_step")
        self.assertEqual(step.data, {"tool": "search_all_scouts"})
        self.assertEqual(step.summary, "searched every Scout's contacts for 'founder ceo'")

    def test_invented_evidence_and_foreign_contacts_dropped_then_fallback(self) -> None:
        bad = self.good_ranking(evidence=[{"type": "field", "field": "title", "value": "Partner at a VC fund"}])
        model = scripted((None, bad), (None, bad))  # first answer retried once, second still bad
        with use_model(model):
            ranking, used_fallback = rank_quest(self.quest)
        self.assertTrue(used_fallback)  # nothing survived → keyword ranking
        self.assertEqual(ranking["scouts"][0]["helpers"][0]["contact_id"], self.runbo.pk)
        self.assertTrue(Event.objects.filter(type="ai_fallback_used").exists())

    def test_web_evidence_needs_a_quote_from_a_fetched_page(self) -> None:
        deps = self.deps()
        deps.fetched["https://news.example.com/a"] = "Runbo Li, CEO, led the seed round for Example Co."
        from questmaster.ranking import _evidence_ok

        ok = {"type": "web", "url": "https://news.example.com/a", "quote": "led the seed round"}
        made_up = {"type": "web", "url": "https://news.example.com/a", "quote": "raised a Series C"}
        unseen = {"type": "web", "url": "https://other.example.com", "quote": "anything"}
        self.assertTrue(_evidence_ok(ok, self.runbo, deps))
        self.assertFalse(_evidence_ok(made_up, self.runbo, deps))
        self.assertFalse(_evidence_ok(unseen, self.runbo, deps))

    def test_no_model_key_uses_keyword_fallback(self) -> None:
        ranking, used_fallback = rank_quest(self.quest)
        self.assertTrue(used_fallback)
        self.assertEqual(ranking["scouts"][0]["scout_id"], self.adarsh.pk)

    def test_nobody_eligible_is_empty_without_calling_model(self) -> None:
        RoutingConsent.objects.update(routing_allowed=False)
        self.assertEqual(rank_quest(self.quest), ({"scouts": []}, False))
        self.assertFalse(Event.objects.filter(type="ai_call").exists())


class RunTests(RankingFixture):
    def test_one_button_run_ranks_and_dispatches(self) -> None:
        self.client.force_login(self.rayan)
        with use_model(scripted((None, self.good_ranking()))):
            response = self.client.post(f"/api/quests/{self.quest.pk}/run")
        self.assertEqual(response.status_code, 202)
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.SCOUTING)
        route = Route.objects.get(quest=self.quest)
        self.assertEqual(route.scout, self.adarsh)
        self.assertEqual(route.suggested_contacts[0]["contact_id"], self.runbo.pk)
        self.assertEqual(Event.objects.get(type="scout_picked").actor_kind, "AI")

    def test_second_tap_does_not_start_a_second_run(self) -> None:
        self.client.force_login(self.rayan)
        first = self.client.post(f"/api/quests/{self.quest.pk}/run")
        second = self.client.post(f"/api/quests/{self.quest.pk}/run")
        self.assertEqual((first.status_code, second.status_code), (202, 200))
        self.assertEqual(Route.objects.filter(quest=self.quest).count(), 1)

    def test_run_error_is_logged_and_leaves_manual_pick_open(self) -> None:
        with mock.patch("questmaster.ranking.rank_quest", side_effect=RuntimeError("boom")):
            from quests.run import start_run

            with self.assertLogs("quests.run", level="ERROR"):
                start_run(self.quest)
        self.assertTrue(Event.objects.filter(type="ai_fallback_used", data__call="run").exists())
        self.client.force_login(self.rayan)
        pick = self.client.post(
            f"/api/quests/{self.quest.pk}/scout", {"scout_id": self.adarsh.pk}, content_type="application/json"
        )
        self.assertEqual(pick.status_code, 201)
