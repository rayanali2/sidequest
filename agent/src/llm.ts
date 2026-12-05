import type { Env } from "./env.js";
import { extractOutputText, parseJsonObject } from "./json.js";
import type { ModelScore } from "./rank.js";
import type { ScenarioScript } from "./scenario.js";
import type { StructuredAsk } from "./types.js";

export interface LlmRequest {
  purpose: "structure" | "rank" | "draft" | "summary";
  prompt: string;
  timeoutMs: number;
}

export interface LlmRunner {
  complete(request: LlmRequest): Promise<string>;
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function modelFor(env: Env, purpose: LlmRequest["purpose"]): string {
  if (purpose === "structure") return env.structureModel;
  if (purpose === "draft" || purpose === "summary") return env.draftModel;
  return env.rankModel;
}

/** The provider's own error text, trimmed. The request headers (and so the key) are never part of it. */
function providerError(status: number, raw: unknown): string {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const error = record.error && typeof record.error === "object" ? (record.error as Record<string, unknown>) : null;
  const detail = typeof error?.message === "string" ? error.message : JSON.stringify(raw ?? {});
  return `OpenRouter HTTP ${status}: ${detail.slice(0, 300)}`;
}

function finishReason(raw: unknown): string {
  const choice = Array.isArray((raw as Record<string, unknown> | null)?.choices)
    ? (((raw as Record<string, unknown>).choices as unknown[])[0] as Record<string, unknown> | undefined)
    : undefined;
  return typeof choice?.finish_reason === "string" ? choice.finish_reason : "none";
}

function emptyResult(model: string, raw: unknown): string {
  const finish = finishReason(raw);
  return `OpenRouter returned an empty or truncated result (model=${model} finish_reason=${finish} body=${JSON.stringify(raw ?? {}).slice(0, 300)})`;
}

export function openRouterLlm(env: Env, fetchImpl: typeof fetch = fetch): LlmRunner {
  return {
    async complete(request: LlmRequest): Promise<string> {
      if (!env.openRouterApiKey) throw new Error("OPENROUTER_API_KEY is not set");
      const model = modelFor(env, request.purpose);
      const response = await fetchImpl(`${env.openRouterBaseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.openRouterApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: request.prompt }],
          response_format: { type: "json_object" },
          // The replies are short, but a reasoning model spends tokens thinking before it writes. 600 let finish_reason=length
          // empty the summary, so the cap leaves room for the thinking and still stops a runaway reply.
          ...(request.purpose === "draft" || request.purpose === "summary" ? { max_tokens: 4000 } : {}),
        }),
        signal: AbortSignal.timeout(request.timeoutMs),
      });
      const raw: unknown = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(providerError(response.status, raw));
      const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      if (record.error) throw new Error(providerError(response.status, raw));
      const text = extractOutputText(raw);
      // A thinking-only reply has no text. A reply cut off by the token limit is not trusted even when some text came back.
      if (!text.trim() || finishReason(raw) === "length") throw new Error(emptyResult(model, raw));
      return text;
    },
  };
}

export async function structureWithLlm(
  runner: LlmRunner,
  input: { text: string; place: string; time: string; reward_cents: number; currency: string },
  timeoutMs: number,
): Promise<StructuredAsk> {
  const text = await runner.complete({
    purpose: "structure",
    timeoutMs,
    prompt: [
      "Structure this help request as JSON.",
      "Keys: summary (string), skills_needed (array of strings), constraints (array of strings).",
      "Use only the text, place, and time given.",
      JSON.stringify({ text: input.text, place: input.place, time: input.time }),
    ].join("\n"),
  });
  const parsed = parseJsonObject(text) as Record<string, unknown>;
  return {
    summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : input.text,
    skills_needed: asStrings(parsed.skills_needed),
    constraints: asStrings(parsed.constraints),
    place: input.place,
    time: input.time,
    reward_cents: input.reward_cents,
    currency: input.currency,
  };
}

export async function scoreWithLlm(runner: LlmRunner, ask: string, people: { name: string; role: string; company: string; notes: string }[], timeoutMs: number): Promise<ModelScore[]> {
  if (people.length === 0) return [];
  const text = await runner.complete({
    purpose: "rank",
    timeoutMs,
    prompt: [
      "Score only the people in this list for the ask.",
      "Return JSON {\"scores\":[{\"name\":\"\",\"score\":0,\"reason\":\"\"}]}.",
      "Do not add names that are not in the list.",
      "Score is 0 to 100. Give 0 to 30 to anyone who does not fit; do not stretch a score to rank someone.",
      "When a person's notes say who they can introduce, score how well those people fit the ask.",
      "reason is one plain sentence of at most 14 words saying why this person fits the ask. State the fit only. No caveats, no hedging, no score. Use no gendered pronouns: name the person or leave the subject out.",
      JSON.stringify({ ask, people }),
    ].join("\n"),
  });
  const parsed = parseJsonObject(text) as Record<string, unknown>;
  const scores = Array.isArray(parsed.scores) ? parsed.scores : [];
  return scores.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.name !== "string") return [];
    return [{ name: item.name, score: typeof item.score === "number" ? item.score : 0, reason: typeof item.reason === "string" ? item.reason : "" }];
  });
}

export async function draftWithLlm(
  runner: LlmRunner,
  input: { requester: string; scout: string; helper: string; ask: string; reward?: string; script: ScenarioScript },
  timeoutMs: number,
): Promise<ScenarioScript> {
  const text = await runner.complete({
    purpose: "draft",
    timeoutMs,
    prompt: [
      "Write three short lines as JSON {\"vouch\":\"\",\"accept\":\"\",\"message\":\"\"}.",
      "vouch is the scout offering the intro, in first person, one or two sentences.",
      "accept is the helper accepting, in first person, one sentence.",
      "message is the note sent to the helper, addressed to the helper by first name, one sentence of at most 22 words: who needs what, and the reward if one is given.",
      "Use only these names. Use no gendered pronouns.",
      JSON.stringify(input),
    ].join("\n"),
  });
  const parsed = parseJsonObject(text) as Record<string, unknown>;
  return {
    vouch: typeof parsed.vouch === "string" && parsed.vouch.trim() ? parsed.vouch.trim() : input.script.vouch,
    accept: typeof parsed.accept === "string" && parsed.accept.trim() ? parsed.accept.trim() : input.script.accept,
    ...(typeof parsed.message === "string" && parsed.message.trim() ? { message: parsed.message.trim() } : {}),
  };
}

/** One closing sentence for the finish, written from facts the run already settled. */
export async function summarizeWithLlm(
  runner: LlmRunner,
  input: { requester: string; scout: string; helper: string; ask: string; helper_pay: string; scout_pay: string },
  timeoutMs: number,
): Promise<string> {
  const text = await runner.complete({
    purpose: "summary",
    timeoutMs,
    prompt: [
      "Write the closing line of a finished run as JSON {\"summary\":\"\"}.",
      "summary is one plain sentence of at most 24 words: who got the requester to whom, and what each was paid.",
      "Use only the names and amounts given. Use no gendered pronouns. No emoji, no hedging.",
      JSON.stringify(input),
    ].join("\n"),
  });
  const parsed = parseJsonObject(text) as Record<string, unknown>;
  const summary = typeof parsed.summary === "string" ? parsed.summary.replace(/\s+/g, " ").trim() : "";
  if (!summary) throw new Error("the summary came back empty");
  return summary;
}
