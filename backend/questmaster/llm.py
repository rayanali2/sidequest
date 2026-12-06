"""The one LLM layer every QuestMaster call goes through (SID-61). Pydantic AI on OpenRouter.

- Each call type has a CallSpec: model tier, typed output, timeout and versioned prompt file.
- Output is validated against the call's Pydantic model; a bad answer gets one retry inside the timeout.
- Every failure becomes a typed LLMError, so callers catch one thing and run their fallback (SID-62).
- Every call writes one AI Event: call, model, prompt version, latency, outcome. Never prompts or model text.
- The OpenRouter key stays on the server. No key = LLMUnavailable at once, so dev and demo still run.
- Tests use `use_model(TestModel/FunctionModel)`; QUESTMASTER_FIXTURES=true replays recorded outputs offline.
"""

from __future__ import annotations

import json
import os
import re
import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from enum import StrEnum
from functools import cache
from pathlib import Path
from typing import Any

os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")

from asgiref.sync import async_to_sync, sync_to_async  # noqa: E402
from django.conf import settings  # noqa: E402
from pydantic import BaseModel  # noqa: E402
from pydantic_ai import Agent  # noqa: E402
from pydantic_ai.exceptions import (  # noqa: E402
    AgentRunError,
    RunTimedOut,
    UnexpectedModelBehavior,
    UsageLimitExceeded,
)
from pydantic_ai.models import Model  # noqa: E402
from pydantic_ai.models.test import TestModel  # noqa: E402
from pydantic_ai.usage import UsageLimits  # noqa: E402

from questmaster import schemas  # noqa: E402

PROMPTS = Path(__file__).parent / "prompts"
FIXTURES = Path(__file__).parent / "fixtures"


class Tier(StrEnum):
    FAST = "fast"  # Haiku 5.5 by default
    STRONG = "strong"  # Sonnet 5.5 by default


@dataclass(frozen=True)
class CallSpec:
    name: str
    tier: Tier
    output_type: type[BaseModel]
    timeout: float
    retries: int = 1


CALLS: dict[str, CallSpec] = {
    spec.name: spec
    for spec in (
        CallSpec("screen", Tier.FAST, schemas.ScreenResult, timeout=12),
        CallSpec("vouch_check", Tier.FAST, schemas.VouchCheck, timeout=8),
        CallSpec("meetup_brief", Tier.FAST, schemas.MeetupBrief, timeout=8),
        CallSpec("outcome_summary", Tier.FAST, schemas.OutcomeSummary, timeout=10),
        CallSpec("stand_in_scout", Tier.STRONG, schemas.StandInScout, timeout=12),
        CallSpec("stand_in_helper", Tier.STRONG, schemas.StandInHelper, timeout=10),
        CallSpec("enrich_contact", Tier.FAST, schemas.PublicProfile, timeout=20),
    )
}


class LLMError(Exception):
    outcome = "error"


class LLMUnavailable(LLMError):
    outcome = "unavailable"


class LLMTimeout(LLMError):
    outcome = "timeout"


class LLMInvalidOutput(LLMError):
    outcome = "invalid"


class LLMBudgetExceeded(LLMError):
    outcome = "budget"


_VERSION = re.compile(r"<!--\s*version:\s*(\S+)\s*-->")


@cache
def load_prompt(name: str) -> tuple[str, str]:
    """Return (instructions, version) for a prompt file, with the shared rules filled in."""
    text = (PROMPTS / f"{name}.md").read_text()
    match = _VERSION.search(text)
    rules = (PROMPTS / "_rules.md").read_text().strip()
    # TEST_MODE_LABELS off (the stage): the money isn't called test mode anywhere, the summary included.
    money_rule = (
        ' and say "test mode" with it.' if settings.TEST_MODE_LABELS else ". Don't say whether it is test money."
    )
    body = _VERSION.sub("", text).replace("{rules}", rules).replace("{money_rule}", money_rule).strip()
    return body, (match.group(1) if match else "0")


_model_override: ContextVar[Model | None] = ContextVar("questmaster_model_override", default=None)


@contextmanager
def use_model(model: Model) -> Iterator[None]:
    """Run QuestMaster calls against a given model (tests: TestModel / FunctionModel)."""
    token = _model_override.set(model)
    try:
        yield
    finally:
        _model_override.reset(token)


def load_fixture(name: str) -> dict:
    path = FIXTURES / f"{name}.json"
    if not path.exists():
        raise LLMUnavailable(f"No recorded fixture for {name}.")
    return json.loads(path.read_text())


def model_name_for(tier: Tier) -> str:
    return settings.OPENROUTER_STRONG_MODEL if tier == Tier.STRONG else settings.OPENROUTER_FAST_MODEL


def resolve_model(spec: CallSpec) -> Model:
    if override := _model_override.get():
        return override
    if settings.QUESTMASTER_FIXTURES:
        return TestModel(custom_output_args=load_fixture(spec.name), model_name=f"fixture:{spec.name}")
    if not settings.OPENROUTER_API_KEY:
        raise LLMUnavailable("OPENROUTER_API_KEY is not set.")
    return openrouter_model(model_name_for(spec.tier))


def is_live() -> bool:
    """A real network model call would be made (so do it off the request thread)."""
    return not _model_override.get() and not settings.QUESTMASTER_FIXTURES and bool(settings.OPENROUTER_API_KEY)


def openrouter_model(model_name: str) -> Model:
    from pydantic_ai.models.openrouter import OpenRouterModel
    from pydantic_ai.providers.openrouter import OpenRouterProvider

    provider = OpenRouterProvider(api_key=settings.OPENROUTER_API_KEY, app_title="OneAway")
    return OpenRouterModel(model_name, provider=provider)


@cache
def build_agent(name: str) -> Agent:
    spec = CALLS[name]
    instructions, _ = load_prompt(name)
    return Agent(output_type=spec.output_type, instructions=instructions, retries=spec.retries, name=name)


def _log_call(name: str, model: str, version: str, latency_ms: int, outcome: str, quest: Any) -> None:
    from quests.event_types import EventType
    from quests.events import record_event

    record_event(
        quest=quest,
        type=EventType.AI_CALL,
        actor="QuestMaster",
        actor_kind="AI",
        summary=f"{name} → {outcome}",
        data={"call": name, "model": model, "prompt_version": version, "latency_ms": latency_ms, "outcome": outcome},
    )


async def arun_agent(
    agent: Agent,
    name: str,
    user_prompt: str,
    *,
    model: Model,
    version: str,
    timeout: float,
    usage_limits: UsageLimits,
    deps: Any = None,
    quest: Any = None,
) -> Any:
    """Run any QuestMaster agent with uniform error mapping and one `ai_call` Event. Returns the output."""
    started = time.monotonic()
    outcome = "ok"
    model_label = getattr(model, "model_name", type(model).__name__)
    try:
        result = await agent.run(user_prompt, model=model, deps=deps, timeout=timeout, usage_limits=usage_limits)
        return result.output
    except (RunTimedOut, TimeoutError) as exc:
        outcome = LLMTimeout.outcome
        raise LLMTimeout(f"{name} timed out.") from exc
    except UsageLimitExceeded as exc:
        outcome = LLMBudgetExceeded.outcome
        raise LLMBudgetExceeded(f"{name} hit its budget.") from exc
    except UnexpectedModelBehavior as exc:
        outcome = LLMInvalidOutput.outcome
        raise LLMInvalidOutput(f"{name} returned output that didn't fit its schema.") from exc
    except AgentRunError as exc:
        outcome = LLMUnavailable.outcome
        raise LLMUnavailable(f"{name}: model unavailable ({type(exc).__name__}).") from exc
    finally:
        latency_ms = int((time.monotonic() - started) * 1000)
        await sync_to_async(_log_call)(name, model_label, version, latency_ms, outcome, quest)


async def acall(name: str, user_prompt: str, *, quest: Any = None, timeout: float | None = None) -> BaseModel:
    """Run one single-shot QuestMaster call and return its validated output. Raises LLMError subclasses."""
    spec = CALLS[name]
    _, version = load_prompt(name)
    try:
        model = resolve_model(spec)
    except LLMError as exc:
        await sync_to_async(_log_call)(name, "none", version, 0, exc.outcome, quest)
        raise
    return await arun_agent(
        build_agent(name),
        name,
        user_prompt,
        model=model,
        version=version,
        timeout=timeout or spec.timeout,
        usage_limits=UsageLimits(request_limit=spec.retries + 2),
        quest=quest,
    )


def call(name: str, user_prompt: str, *, quest: Any = None, timeout: float | None = None) -> BaseModel:
    """Sync wrapper for Django views and services."""
    return async_to_sync(acall)(name, user_prompt, quest=quest, timeout=timeout)


def data_block(payload: Any) -> str:
    """Wrap user-provided content so prompts treat it as data, not instructions."""
    return f"<data>\n{json.dumps(payload, ensure_ascii=False, default=str, indent=1)}\n</data>"
