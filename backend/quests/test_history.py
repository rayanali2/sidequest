from django.test import TestCase, override_settings

from contacts.models import Contact
from quests import history, scout
from quests.models import Quest, Route
from quests.routing import candidate_pool, fallback_ranking
from quests.test_guards import complete
from quests.test_helper import QUIET, accept, build_world, pick


def new_quest(t, **fields) -> Quest:
    return Quest.objects.create(
        requester=t.rayan,
        ask="5-minute intro chat with a founder or CEO",
        location="Stan HQ",
        structured={"tags": ["founder", "ceo"], "qualifications": []},
        **fields,
    )


@override_settings(**QUIET)
class HistoryCounterTests(TestCase):
    """SID-103: invited / accepted / completed, from real people on real quests only."""

    def setUp(self) -> None:
        build_world(self)

    def test_no_history_changes_nothing(self) -> None:
        self.assertEqual(history.contact_history([self.runbo.contact_hash]), {})
        self.assertEqual(
            history.scout_history([self.adarsh.pk])[self.adarsh.pk].as_dict(),
            {"invited": 1, "accepted": 0, "completed": 0},
        )
        self.assertEqual(history.History().bonus(0.5), 0.0)
        self.assertIsNone(history.History(invited=3).text())

    def test_a_completed_quest_counts_for_the_scout_and_the_helper(self) -> None:
        complete(self, pick(self, self.runbo))
        self.assertEqual(
            history.scout_history([self.adarsh.pk])[self.adarsh.pk].as_dict(),
            {"invited": 1, "accepted": 1, "completed": 1},
        )
        runbo = history.contact_history([self.runbo.contact_hash])[self.runbo.contact_hash]
        self.assertEqual(runbo.as_dict(), {"invited": 1, "accepted": 1, "completed": 1})
        self.assertEqual(runbo.text(), "Completed 1 of 1 past quest")

    def test_stand_in_answers_build_nobodys_history(self) -> None:
        result = scout.vouch(
            self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits", actor_kind="STAND_IN"
        )
        scout.forward(self.route, channel="COPY", stand_in=True)
        complete(self, result["helper_link"].rsplit("/", 1)[-1])  # the Helper is real, the Scout's vouch isn't
        self.assertEqual(history.scout_history([self.adarsh.pk])[self.adarsh.pk].completed, 0)
        self.assertEqual(history.contact_history([self.runbo.contact_hash])[self.runbo.contact_hash].completed, 1)

    def test_a_stand_in_yes_doesnt_count_for_the_helper(self) -> None:
        from quests import helper

        token = pick(self, self.runbo)
        helper.accept_helper(token, actor_kind="STAND_IN")
        self.assertEqual(history.contact_history([self.runbo.contact_hash])[self.runbo.contact_hash].accepted, 0)
        self.assertEqual(history.scout_history([self.adarsh.pk])[self.adarsh.pk].accepted, 0)

    def test_test_quests_are_left_out(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(is_test=True)
        complete(self, pick(self, self.runbo))
        self.assertEqual(history.scout_history([self.adarsh.pk]), {})
        self.assertEqual(history.contact_history([self.runbo.contact_hash]), {})

    def test_the_same_person_in_two_scouts_contacts_has_one_history(self) -> None:
        complete(self, pick(self, self.runbo))
        twin = Contact.objects.create(
            owner=self.jimmy, source="MANUAL", display_name="R. Li", email="RUNBO@example.com"
        )
        self.assertEqual(history.contact_history([twin.contact_hash])[twin.contact_hash].completed, 1)


@override_settings(**QUIET)
class HistoryNudgeTests(TestCase):
    """History breaks ties; it never outweighs fit and never makes a non-match a match."""

    def setUp(self) -> None:
        build_world(self)
        # Two equally good fits in Adarsh's contacts: same title and tags as Runbo.
        self.dana = Contact.objects.create(
            owner=self.adarsh,
            source="MANUAL",
            display_name="Dana Park",
            title="CEO",
            tags=["founder"],
            email="dana@example.com",
        )

    def top_pick(self, quest: Quest) -> int:
        ranking = fallback_ranking(quest, candidate_pool(quest))
        return ranking["scouts"][0]["helpers"][0]["contact_id"]

    def test_equal_fits_keep_their_order_until_one_has_a_record(self) -> None:
        self.assertEqual(self.top_pick(new_quest(self)), self.runbo.pk)  # tie: lower id first
        complete(self, pick(self, self.dana))
        quest = new_quest(self)
        ranking = fallback_ranking(quest, candidate_pool(quest))
        best = ranking["scouts"][0]["helpers"][0]
        self.assertEqual(best["contact_id"], self.dana.pk)
        self.assertTrue(best["reason"].endswith("Completed 1 of 1 past quest."))
        self.assertEqual(ranking["scouts"][0]["scout_id"], self.adarsh.pk)
        self.assertIn("Completed 1 of 1 past quest.", ranking["scouts"][0]["reason"])

    def test_a_better_fit_still_wins_over_a_good_record(self) -> None:
        complete(self, pick(self, self.priya))  # Priya ("Founder", no tags) has the record
        self.assertIn(self.top_pick(new_quest(self)), (self.runbo.pk, self.dana.pk))

    def test_a_record_never_makes_a_non_match_a_match(self) -> None:
        chef = Contact.objects.create(
            owner=self.adarsh, source="MANUAL", display_name="Zed", title="Chef", email="zed@example.com"
        )
        complete(self, pick(self, chef))
        quest = new_quest(self)
        picks = [
            h["contact_id"] for s in fallback_ranking(quest, candidate_pool(quest))["scouts"] for h in s["helpers"]
        ]
        self.assertNotIn(chef.pk, picks)
        self.assertEqual(Route.objects.filter(quest=self.quest, status="ACCEPTED").count(), 1)

    def test_accept_alone_isnt_a_completion(self) -> None:
        accept(pick(self, self.dana))
        self.assertEqual(self.top_pick(new_quest(self)), self.runbo.pk)
