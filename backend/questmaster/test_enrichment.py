from datetime import timedelta
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone
from pydantic_ai.models.test import TestModel

from accounts.models import User
from accounts.services import set_enrichment_allowed
from contacts.models import Contact, Suppression
from questmaster import enrichment, web
from questmaster.llm import LLMUnavailable, use_model
from quests.models import Event

SEARCH_ON = {
    "EXA_API_KEY": "exa-test",
    "BRAVE_SEARCH_API_KEY": "",
    "OPENROUTER_API_KEY": "",
    "QUESTMASTER_FIXTURES": False,
}
STAN = {"url": "https://stan.store/about", "title": "Stan leadership", "snippet": "Sofia Reyes, CEO of Stan"}
NAMESAKE = {"url": "https://otherco.example.org/team", "title": "Sofia Reyes, OtherCo", "snippet": "a different Sofia"}


def profile_model(**overrides) -> TestModel:
    output = {
        "summary": "CEO of Stan, the creator store app. Reach him at sofia@stan.store.",
        "roles": [{"title": "CEO", "org": "Stan", "dates": "2021-"}],
        "topics": ["creator economy"],
        "sources": [{"url": STAN["url"], "title": ""}, {"url": "https://made-up.example.com", "title": "x"}],
        "confidence": "high",
    } | overrides
    return TestModel(custom_output_args=output)


@override_settings(**SEARCH_ON, QUEST_RUN_INLINE=True)
class EnrichmentTests(TestCase):
    def setUp(self) -> None:
        self.liam = User.objects.create(username="liam", display_name="Liam", enrichment_allowed=True)
        self.no_consent = User.objects.create(username="sam", display_name="Sam", enrichment_allowed=False)
        self.sofia = Contact.objects.create(
            owner=self.liam,
            source="MANUAL",
            display_name="Sofia Reyes",
            title="CEO",
            company="Stan",
            email="sofia@stan.store",
        )
        self.gmail_only = Contact.objects.create(
            owner=self.liam, source="MANUAL", display_name="Priya Shah", email="priya@gmail.com"
        )
        self.blocked = Contact.objects.create(
            owner=self.liam, source="MANUAL", display_name="Ada Lovelace", company="Acme", email="ada@acme.io"
        )
        Suppression.suppress("ada@acme.io", None)
        self.others = Contact.objects.create(
            owner=self.no_consent, source="MANUAL", display_name="Grace Hopper", company="Navy"
        )
        self.search = mock.patch("questmaster.web.web_search", return_value=[STAN, NAMESAKE]).start()
        self.fetch = mock.patch("questmaster.web.fetch_page", return_value="Sofia Reyes is the CEO of Stan.").start()
        self.addCleanup(mock.patch.stopall)

    def test_searches_always_pin_the_person_down(self) -> None:
        self.assertEqual(
            enrichment.queries_for(self.sofia),
            ['"Sofia Reyes" Stan', '"Sofia Reyes" CEO Stan', '"Sofia Reyes" stan.store'],
        )
        self.assertEqual(enrichment.queries_for(self.gmail_only), [])  # a name alone is never searched

    def test_only_consenting_unsuppressed_anchored_contacts_are_picked(self) -> None:
        self.assertEqual(enrichment.candidates(), [self.sofia])
        Contact.objects.filter(pk=self.sofia.pk).update(enriched_at=timezone.now())
        self.assertEqual(enrichment.candidates(), [])  # fresh: not searched again
        Contact.objects.filter(pk=self.sofia.pk).update(enriched_at=timezone.now() - timedelta(days=31))
        self.assertEqual(enrichment.candidates(), [self.sofia])  # stale after 30 days

    def test_profile_keeps_only_real_matching_sources_and_no_contact_details(self) -> None:
        with use_model(profile_model()):
            self.assertEqual(enrichment.enrich_contact(self.sofia), "found")
        self.sofia.refresh_from_db()
        profile = self.sofia.public_profile
        self.assertEqual([s["url"] for s in profile["sources"]], [STAN["url"]])  # namesake and made-up URL dropped
        self.assertEqual(profile["sources"][0]["title"], "Stan leadership")
        self.assertNotIn("sofia@stan.store", profile["summary"])
        self.assertEqual((profile["status"], profile["confidence"]), ("found", "high"))
        self.assertEqual(self.sofia.provenance["public_profile"], "WEB")
        self.assertIsNotNone(self.sofia.enriched_at)
        self.assertEqual(self.fetch.call_count, 1)  # only matching pages are fetched (at most 2)
        self.assertLessEqual(self.search.call_count, enrichment.SEARCHES_PER_CONTACT)

    def test_nothing_found_is_cached_so_it_isnt_searched_every_quest(self) -> None:
        self.search.return_value = [NAMESAKE]
        self.assertEqual(enrichment.enrich_contact(self.sofia), "none")
        self.sofia.refresh_from_db()
        self.assertEqual(self.sofia.public_profile["summary"], "No public work info found.")
        self.assertEqual(enrichment.candidates(), [])

    def test_a_model_failure_caches_nothing(self) -> None:
        with mock.patch("questmaster.enrichment.call", side_effect=LLMUnavailable("down")):
            self.assertEqual(enrichment.enrich_contact(self.sofia), "failed")
        self.sofia.refresh_from_db()
        self.assertIsNone(self.sofia.enriched_at)

    def test_rate_limit_stops_the_batch_and_the_event_has_counts_only(self) -> None:
        self.search.side_effect = web.RateLimited("slow down")
        result = enrichment.run_batch()
        self.assertTrue(result["rate_limited"])
        self.assertIsNone(Contact.objects.get(pk=self.sofia.pk).enriched_at)
        event = Event.objects.get(type="enrichment_batch")
        self.assertIsNone(event.quest_id)
        self.assertNotIn("Sofia", event.summary + str(event.data))

    def test_batch_summary_names_nobody(self) -> None:
        with use_model(profile_model()):
            result = enrichment.run_batch()
        self.assertEqual((result["found"], result["none"]), (1, 0))
        event = Event.objects.get(type="enrichment_batch")
        self.assertEqual(event.summary, "Looked up public work info for 1 contact(s); 1 had some.")

    def test_search_off_does_nothing(self) -> None:
        with override_settings(EXA_API_KEY=""):
            self.assertEqual(enrichment.run_batch(), {"status": "search_off"})
            self.assertFalse(enrichment.start(self.liam))
        self.search.assert_not_called()

    def test_low_confidence_profiles_never_count_as_evidence(self) -> None:
        from questmaster.ranking import _contact_card

        with use_model(profile_model(confidence="low")):
            enrichment.enrich_contact(self.sofia)
        self.sofia.refresh_from_db()
        self.assertEqual(self.sofia.public_profile["confidence"], "low")  # stored for the Scout to see...
        self.assertEqual(_contact_card(self.sofia, full=True)["profile_summary"], "unknown")  # ...never as fact

    def test_turning_consent_on_starts_it_and_off_deletes_profiles(self) -> None:
        set_enrichment_allowed(self.liam, False)
        with use_model(profile_model()):
            set_enrichment_allowed(self.liam, True)
        self.assertIsNotNone(Contact.objects.get(pk=self.sofia.pk).public_profile)
        set_enrichment_allowed(self.liam, False)
        self.assertIsNone(Contact.objects.get(pk=self.sofia.pk).public_profile)

    def test_the_scout_sees_their_own_contacts_sources(self) -> None:
        with use_model(profile_model()):
            enrichment.enrich_contact(self.sofia)
        self.client.force_login(self.liam)
        listed = {c["display_name"]: c for c in self.client.get("/api/contacts").json()}
        self.assertEqual(listed["Sofia Reyes"]["public_profile"]["sources"][0]["url"], STAN["url"])
