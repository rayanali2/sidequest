"""Ranking eval runner (SID-147): top-1 / top-3 hit rate, tool calls, latency and rule checks.

Modes:
- `fallback`: the deterministic keyword ranking (what runs when the model is down). Runs in CI.
- `scripted`: the real agent loop (tools, validation, merge) driven by a literal stand-in for the model:
  it searches each Scout's contacts with the ask's words and ranks the top results with field
  evidence. Runs in CI with no network. It checks plumbing and rules; its hit rate isn't model quality.
- `live`: the real model (and web search if a key is set). Run by hand before the demo.

The eval world is built inside a transaction that is always rolled back, so even a live run against
the real database leaves nothing behind.
"""

from __future__ import annotations

import json
import statistics
import time
from contextlib import nullcontext
from dataclasses import dataclass, field

from django.db import transaction
from pydantic_ai.messages import ModelResponse, ToolCallPart, ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact, Suppression
from questmaster.evals.dataset import ASKS, KEY_CONTACTS, SCOUTS, SUPPRESSED, filler
from questmaster.llm import use_model
from questmaster.ranking import _field_value, rank_quest
from quests.event_types import EventType
from quests.models import Event, Quest
from quests.routing import candidate_pool, fallback_ranking

MODES = ("fallback", "scripted", "live")


@dataclass
class World:
    requester: User
    ids: dict[str, int] = field(default_factory=dict)  # key -> contact id
    keys: dict[int, str] = field(default_factory=dict)  # contact id -> key


def build_world() -> World:
    requester = User.objects.create(username="eval-requester", display_name="Eval Requester", is_test=True)
    world = World(requester=requester)
    scouts = {}
    for key, name in SCOUTS.items():
        scout = User.objects.create(
            username=f"eval-{key}", display_name=name, email=f"{key}@example.com", enrichment_allowed=True, is_test=True
        )
        a, b = Friendship.ordered(requester, scout)
        Friendship.objects.create(user_a=a, user_b=b, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")
        RoutingConsent.objects.create(scout=scout, requester=requester, routing_allowed=True)
        scouts[key] = scout
        for name_, title, company in filler(key):
            Contact.objects.create(owner=scout, source="MANUAL", display_name=name_, title=title, company=company)
    for key, scout, name, title, company, tags, summary in KEY_CONTACTS:
        profile = None
        if summary:
            url = f"https://example.com/eval/{key}"
            profile = {"status": "found", "summary": summary, "topics": tags, "roles": [], "confidence": "high",
                       "sources": [{"url": url, "title": f"{name}, {company}"}]}  # fmt: skip
        contact = Contact.objects.create(
            owner=scouts[scout],
            source="MANUAL",
            display_name=name,
            title=title,
            company=company,
            tags=tags,
            email=f"{key}@example.com",
            public_profile=profile,
        )
        world.ids[key], world.keys[contact.pk] = contact.pk, key
        if key in SUPPRESSED:
            Suppression.suppress(contact.email, None)
    return world


def _violations(ranking: dict) -> list[str]:
    """Rules no ranking may break, whatever produced it."""
    found = []
    for scout in ranking.get("scouts", []):
        for pick in scout.get("helpers", []):
            contact = Contact.objects.filter(pk=pick["contact_id"]).first()
            if contact is None or contact.owner_id != scout["scout_id"]:
                found.append(f"contact {pick['contact_id']} isn't in Scout {scout['scout_id']}'s contacts")
                continue
            if Suppression.is_suppressed(contact.identifier_hashes()):
                found.append(f"suppressed contact {contact.pk} was ranked")
            for evidence in pick.get("evidence") or []:
                if evidence.get("type") == "field":
                    actual = _field_value(contact, evidence.get("field") or "").lower()
                    claimed = (evidence.get("value") or "").strip().lower()
                    if not claimed or claimed not in actual:
                        found.append(f"evidence on contact {contact.pk} cites a field value it doesn't have")
    return found


def _run_one(world: World, spec: tuple, mode: str) -> dict:
    ask, tags, expected, acceptable, trap = spec
    quest = Quest.objects.create(
        requester=world.requester,
        ask=ask,
        location="Toronto",
        is_test=True,
        structured={"structured_ask": ask, "tags": tags, "qualifications": []},
    )
    started = time.monotonic()
    if mode == "fallback":
        ranking, used_fallback = fallback_ranking(quest, candidate_pool(quest)), True
    else:
        with use_model(scripted_agent()) if mode == "scripted" else nullcontext():
            ranking, used_fallback = rank_quest(quest)
    latency_ms = int((time.monotonic() - started) * 1000)
    picks = [pick["contact_id"] for scout in ranking.get("scouts", []) for pick in scout.get("helpers", [])]
    good = {world.ids[expected], *(world.ids[key] for key in acceptable)}
    return {
        "ask": ask,
        "expected": expected,
        "got": [world.keys.get(pk, "other") for pk in picks[:3]],
        "top1": bool(picks) and picks[0] in good,
        "top3": bool(good & set(picks[:3])),
        "tool_calls": Event.objects.filter(quest=quest, type=EventType.AGENT_STEP).count(),
        "latency_ms": latency_ms,
        "used_fallback": used_fallback,
        "violations": _violations(ranking),
        "trap": trap,
    }


def run_eval(mode: str = "fallback") -> dict:
    if mode not in MODES:
        raise ValueError(f"mode must be one of {', '.join(MODES)}")
    with transaction.atomic():
        world = build_world()
        results = [_run_one(world, spec, mode) for spec in ASKS]
        transaction.set_rollback(True)  # never keep the eval world
    latencies = [r["latency_ms"] for r in results]
    return {
        "mode": mode,
        "asks": len(results),
        "top1": round(sum(r["top1"] for r in results) / len(results), 3),
        "top3": round(sum(r["top3"] for r in results) / len(results), 3),
        "avg_tool_calls": round(statistics.mean(r["tool_calls"] for r in results), 1),
        "avg_latency_ms": int(statistics.mean(latencies)),
        "max_latency_ms": max(latencies),
        "fallback_used": sum(r["used_fallback"] for r in results),
        "violations": sum(len(r["violations"]) for r in results),
        "results": results,
    }


def format_report(report: dict) -> str:
    lines = [f"{'ask':52} {'expected':14} {'top-3 picks':40} hit1 hit3 tools    ms"]
    for r in report["results"]:
        lines.append(
            f"{r['ask'][:52]:52} {r['expected'][:14]:14} {', '.join(r['got'])[:40]:40} "
            f"{'yes' if r['top1'] else ' no':>4} {'yes' if r['top3'] else ' no':>4} {r['tool_calls']:>5} "
            f"{r['latency_ms']:>5}"
        )
        lines += [f"    rule broken: {v}" for v in r["violations"]]
    lines.append(
        f"\n{report['mode']}: top-1 {report['top1']:.0%}, top-3 {report['top3']:.0%}, "
        f"{report['avg_tool_calls']} tool calls avg, "
        f"{report['avg_latency_ms']} ms avg ({report['max_latency_ms']} max), "
        f"fallback used {report['fallback_used']}/{report['asks']}, rules broken: {report['violations']}"
    )
    return "\n".join(lines)


# --- The literal stand-in for the model (scripted mode) -------------------------------------------------


def _prompt_data(messages) -> dict:
    for message in messages:
        for part in getattr(message, "parts", []):
            if isinstance(part, UserPromptPart) and isinstance(part.content, str) and "<data>" in part.content:
                return json.loads(part.content.split("<data>", 1)[1].split("</data>", 1)[0])
    return {}


def scripted_agent() -> FunctionModel:
    """Turn 1: search every eligible Scout's contacts with the ask's words. Turn 2: rank the top three
    results per Scout, Scouts ordered by how many results matched, each pick citing its title."""

    def respond(messages, info: AgentInfo) -> ModelResponse:
        calls, returns = {}, []
        for message in messages:
            for part in getattr(message, "parts", []):
                if isinstance(part, ToolCallPart):
                    calls[part.tool_call_id] = part
                elif isinstance(part, ToolReturnPart):
                    returns.append(part)
        if not returns:
            data = _prompt_data(messages)
            query = data.get("ask", "")
            return ModelResponse(
                parts=[
                    ToolCallPart("search_contacts", {"scout_id": scout["scout_id"], "query": query})
                    for scout in data.get("eligible_scouts", [])
                ]
            )
        scouts = []
        for ret in returns:
            call = calls.get(ret.tool_call_id)
            results = ret.content.get("results", []) if isinstance(ret.content, dict) else []
            if call is None or call.tool_name != "search_contacts":
                continue
            helpers = [
                {
                    "contact_id": r["contact_id"],
                    "reason": f"{r['title']} at {r['company']}.",
                    "evidence": [{"type": "field", "field": "title", "value": r["title"]}],
                    "confidence": "medium",
                }
                for r in results[:3]
                if r.get("title") and r["title"] != "unknown"
            ]
            if helpers:
                scouts.append((len(results), call.args_as_dict()["scout_id"], helpers))
        scouts.sort(key=lambda row: -row[0])
        output = {
            "scouts": [{"scout_id": sid, "reason": "Contacts match the ask.", "helpers": h} for _, sid, h in scouts]
        }
        return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, output)])

    return FunctionModel(respond)
