"""`python manage.py eval_ranking [--mode fallback|scripted|live] [--json]` (SID-147).

Runs the ranking eval set and prints top-1 / top-3 hit rate, tool calls, latency and broken rules. The
eval world is rolled back after the run. `live` needs OPENROUTER_API_KEY (and EXA/BRAVE for web search);
without it the agent falls back and the report says so."""

import json as _json

from django.core.management.base import BaseCommand

from questmaster.evals.runner import MODES, format_report, run_eval


class Command(BaseCommand):
    help = "Score QuestMaster's ranking against the labeled eval set."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--mode", choices=MODES, default="fallback")
        parser.add_argument("--json", action="store_true", help="Print the full report as JSON")

    def handle(self, *args, mode: str = "fallback", json: bool = False, **options) -> None:
        report = run_eval(mode)
        self.stdout.write(_json.dumps(report, indent=1) if json else format_report(report))
