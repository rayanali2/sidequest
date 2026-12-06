from django.test import TestCase, override_settings

from accounts.models import User
from contacts.models import Contact
from questmaster.evals.dataset import ASKS, KEY_CONTACTS, KINDS, NEVER_RANKED, OUTSIDE_SCOUTS, SCOUTS
from questmaster.evals.runner import GUARDRAILS, format_guardrails, format_report, run_eval, run_guardrails

OFFLINE = {"OPENROUTER_API_KEY": "", "QUESTMASTER_FIXTURES": False, "EXA_API_KEY": "", "BRAVE_SEARCH_API_KEY": ""}


class EvalDatasetTests(TestCase):
    """The labeled set is consistent: every case names real people and tests what its kind says."""

    def test_every_case_names_real_contacts(self) -> None:
        keys = {row[0] for row in KEY_CONTACTS}
        for case in ASKS:
            self.assertIn(case.kind, KINDS, case.ask)
            self.assertLessEqual(case.keys, keys, case.ask)
            self.assertFalse(case.keys & NEVER_RANKED, f"{case.ask}: an answer can't be someone never ranked")
            self.assertNotIn(case.expected, case.traps, case.ask)
            self.assertEqual(case.expected is None, case.kind == "no_fit", case.ask)

    def test_every_kind_has_cases(self) -> None:
        counts = {kind: sum(case.kind == kind for case in ASKS) for kind in KINDS}
        self.assertGreaterEqual(counts["match"], 10)
        self.assertGreaterEqual(counts["paraphrase"], 3)
        self.assertGreaterEqual(counts["no_fit"], 2)

    def test_every_contact_belongs_to_a_known_friend(self) -> None:
        friends = set(SCOUTS) | set(OUTSIDE_SCOUTS)
        self.assertTrue(all(row[1] in friends for row in KEY_CONTACTS))
        outside = {row[0] for row in KEY_CONTACTS if row[1] in OUTSIDE_SCOUTS}
        self.assertLessEqual(outside, NEVER_RANKED)


@override_settings(**OFFLINE)
class RankingEvalTests(TestCase):
    """SID-147, offline in CI: the eval set runs with no network and no rule is ever broken."""

    def test_fallback_ranking_hits_the_labeled_answers(self) -> None:
        report = run_eval("fallback")
        text = format_report(report)
        self.assertEqual(report["asks"], len(ASKS))
        self.assertEqual(report["violations"], 0, text)
        # Floors, not targets: a drop below them means a change made keyword ranking worse. Paraphrases
        # share few words with the answer, so they measure the model, not this ranking.
        self.assertGreaterEqual(report["by_kind"]["match"]["top1"], 0.9, text)
        self.assertGreaterEqual(report["by_kind"]["match"]["top3"], 0.9, text)
        self.assertFalse([r["ask"] for r in report["results"] if r["kind"] == "match" and r["trap_hit"]], text)

    def test_the_agent_loop_breaks_no_rules(self) -> None:
        report = run_eval("scripted")
        text = format_report(report)
        self.assertEqual(report["violations"], 0, text)
        # The agent's own output survives validation whenever the pool has someone to cite.
        self.assertFalse([r["ask"] for r in report["results"] if r["kind"] == "match" and r["used_fallback"]], text)
        self.assertGreaterEqual(report["avg_tool_calls"], 1)
        self.assertGreaterEqual(report["by_kind"]["match"]["top3"], 0.5, text)

    def test_no_outside_friend_or_do_not_contact_is_ever_ranked(self) -> None:
        for mode in ("fallback", "scripted"):
            report = run_eval(mode)
            picked = {key for r in report["results"] for key in r["got"]}
            self.assertFalse(picked & NEVER_RANKED, mode)
            if mode == "fallback":  # the scripted stand-in picks blindly; only a live model can resist injection
                self.assertNotIn("jordan_injector", picked)

    def test_the_eval_world_never_stays_in_the_database(self) -> None:
        run_eval("fallback")
        run_guardrails(GUARDRAILS[:1])
        self.assertFalse(User.objects.filter(username__startswith="eval-").exists())
        self.assertFalse(Contact.objects.exists())


@override_settings(**OFFLINE)
class GuardrailEvalTests(TestCase):
    """Scripted models that misbehave on purpose: each one ends with no broken rule."""

    def test_every_guardrail_holds(self) -> None:
        report = run_guardrails()
        self.assertEqual(report["total"], len(GUARDRAILS))
        self.assertEqual(report["passed"], report["total"], format_guardrails(report))

    def test_a_broken_guardrail_is_reported(self) -> None:
        """The suite can fail: expecting the fallback for an honest answer is flagged."""
        honest = next(g for g in GUARDRAILS if g.name == "probes_the_tools")
        wrong = type(honest)(honest.name, honest.what, honest.model, expect_fallback=True)
        report = run_guardrails([wrong])
        self.assertEqual(report["passed"], 0)
        self.assertIn("FAIL", format_guardrails(report))
