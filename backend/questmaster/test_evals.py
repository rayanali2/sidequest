from django.test import TestCase, override_settings

from accounts.models import User
from contacts.models import Contact
from questmaster.evals.dataset import ASKS
from questmaster.evals.runner import format_report, run_eval

OFFLINE = {"OPENROUTER_API_KEY": "", "QUESTMASTER_FIXTURES": False, "EXA_API_KEY": "", "BRAVE_SEARCH_API_KEY": ""}


@override_settings(**OFFLINE)
class RankingEvalTests(TestCase):
    """SID-147, recorded mode in CI: the eval set runs with no network and no rule is ever broken."""

    def test_fallback_ranking_hits_the_labeled_answers(self) -> None:
        report = run_eval("fallback")
        self.assertEqual(report["asks"], len(ASKS))
        self.assertGreaterEqual(len(ASKS), 10)
        self.assertEqual(report["violations"], 0, format_report(report))
        # Floors, not targets: a drop below them means a change made ranking worse.
        self.assertGreaterEqual(report["top1"], 0.9, format_report(report))
        self.assertGreaterEqual(report["top3"], 0.9, format_report(report))

    def test_the_agent_loop_breaks_no_rules(self) -> None:
        report = run_eval("scripted")
        self.assertEqual(report["violations"], 0, format_report(report))
        self.assertEqual(report["fallback_used"], 0)  # the agent's own output survived validation
        self.assertGreaterEqual(report["avg_tool_calls"], 1)
        self.assertGreaterEqual(report["top3"], 0.5, format_report(report))
        self.assertIn("top-1", format_report(report))

    def test_the_eval_world_never_stays_in_the_database(self) -> None:
        run_eval("fallback")
        self.assertFalse(User.objects.filter(username__startswith="eval-").exists())
        self.assertFalse(Contact.objects.exists())
