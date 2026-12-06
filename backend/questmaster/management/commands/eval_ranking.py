"""`python manage.py eval_ranking [--mode fallback|scripted|live|guardrails] [--json]` (SID-147).

Runs the ranking eval set and prints hit rates by kind of ask (match, paraphrase, no_fit), trap hits,
tool calls, latency and broken rules. `guardrails` instead runs scripted models that misbehave on purpose
and reports which rules held. The eval world is rolled back after every run. `live` needs
OPENROUTER_API_KEY (and EXA/BRAVE for web search); without it the agent falls back and the report says so."""

import json as _json

from django.core.management.base import BaseCommand

from questmaster.evals.runner import MODES, format_guardrails, format_report, run_eval, run_guardrails


class Command(BaseCommand):
    help = "Score QuestMaster's ranking against the labeled eval set, or run its guardrail suite."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--mode", choices=(*MODES, "guardrails"), default="fallback")
        parser.add_argument("--json", action="store_true", help="Print the full report as JSON")

    def handle(self, *args, mode: str = "fallback", json: bool = False, **options) -> None:
        if mode == "guardrails":
            report, text = run_guardrails(), format_guardrails
        else:
            report, text = run_eval(mode), format_report
        self.stdout.write(_json.dumps(report, indent=1) if json else text(report))
