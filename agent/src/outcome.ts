import type { DatabaseSync } from "node:sqlite";
import { appendEvent, getQuest, listEvents } from "./db.js";
import type { Env } from "./env.js";
import { modelFor, openRouterLlm, summarizeWithLlm, type LlmRunner } from "./llm.js";
import { formatMoney, splitCents } from "./money.js";
import { llmReachable, unreachableLlm } from "./probe.js";
import { settleTransfers } from "./stripe.js";
import { observed, timed } from "./telemetry.js";
import type { Person } from "./types.js";

const summarizing = new Set<string>();

function first(json: string | null): Person | null {
  return json ? (JSON.parse(json) as Person) : null;
}

/** The sentence a run ends on when no model wrote one. Built only from facts the run settled. */
export function fallbackOutcome(input: { requester: string; scout: string; helper: string; helper_pay: string; scout_pay: string }): string {
  return `${input.scout} brought ${input.requester} to ${input.helper}. ${input.helper} earned ${input.helper_pay} and ${input.scout} ${input.scout_pay}.`;
}

/**
 * One sentence from the model that closes the run, with a recorded template when the model is unreachable.
 * Written once per quest, after the reward posts, as a `summary` event.
 */
export async function summarizeOutcome(db: DatabaseSync, env: Env, questId: string, llmInput?: LlmRunner): Promise<void> {
  const quest = getQuest(db, questId);
  if (!quest || quest.status !== "COMPLETED" || summarizing.has(questId)) return;
  const events = listEvents(db, questId);
  if (events.some((event) => event.stage === "summary")) return;
  summarizing.add(questId);
  try {
    const scout = first(quest.scout_json);
    const helper = first(quest.helper_json);
    if (!scout || !helper) return;
    const invite = events.find((event) => event.stage === "invite")?.evidence as { requester?: string } | undefined;
    const split = splitCents(quest.reward_cents);
    const facts = {
      requester: invite?.requester || "the requester",
      scout: scout.name,
      helper: helper.name,
      ask: quest.text,
      helper_pay: formatMoney(split.helper_cents, quest.currency),
      scout_pay: formatMoney(split.scout_cents, quest.currency),
    };
    const llm = llmInput ?? ((await llmReachable(env)) ? openRouterLlm(env) : unreachableLlm);
    const done = await observed(
      db,
      env,
      questId,
      { id: "summary", kind: "model", tool: "openrouter", name: "openrouter.summary", purpose: "summary", model: modelFor(env, "summary") },
      () => summarizeWithLlm(llm, facts, env.stageTimeoutMs),
      () => fallbackOutcome(facts),
    );
    const current = getQuest(db, questId);
    if (current) appendEvent(db, current, "summary", done.value, { summary: done.value, acts: [done.act] }, Date.now());
  } finally {
    summarizing.delete(questId);
  }
}

/**
 * Everything that follows a completed quest: Stripe transfers, then the closing sentence. Never throws.
 * `wait: false` returns once the transfers are settled, so a phone's check-in answer is not held for the model.
 */
export async function finishQuest(db: DatabaseSync, env: Env, questId: string, llm?: LlmRunner, wait = true): Promise<void> {
  await timed(db, questId, { kind: "tool", name: "stripe.transfers", purpose: "reward" }, () => settleTransfers(db, env, questId)).catch(() => undefined);
  const summary = summarizeOutcome(db, env, questId, llm).catch(() => undefined);
  if (wait) await summary;
}
