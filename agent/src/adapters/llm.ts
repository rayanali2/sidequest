import type { Env } from "../env.js";
import { extractOutputText, parseJsonObject } from "../json.js";
import type { ModelScore } from "../rank.js";
import type { Person, StructuredAsk } from "../types.js";

export interface LlmClient {
  complete(system: string, user: string): Promise<string>;
}

export function liveLlm(env: Env, fetchImpl: typeof fetch = fetch): LlmClient | null {
  if (!env.xaiApiKey) return null;
  return {
    async complete(system: string, user: string): Promise<string> {
      const response = await fetchImpl(`${env.xaiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.xaiApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: env.xaiModel,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const raw: unknown = await response.json();
      if (!response.ok) {
        throw new Error(`xAI chat failed with HTTP ${response.status}`);
      }
      return extractOutputText(raw);
    },
  };
}

export async function structureWithLlm(
  client: LlmClient,
  input: { text: string; place: string; time: string; reward_cents: number; currency: string },
): Promise<StructuredAsk> {
  const text = await client.complete(
    "You structure a real-world help request. Reply with JSON only: {\"summary\": string, \"skills_needed\": string[], \"constraints\": string[]}. Use only the request. Do not invent a reward, place, or time.",
    JSON.stringify({ text: input.text, place: input.place, time: input.time }),
  );
  const parsed = parseJsonObject(text) as Record<string, unknown>;
  const skills = Array.isArray(parsed.skills_needed)
    ? parsed.skills_needed.filter((item): item is string => typeof item === "string")
    : [];
  const constraints = Array.isArray(parsed.constraints)
    ? parsed.constraints.filter((item): item is string => typeof item === "string")
    : [];
  return {
    summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : input.text,
    skills_needed: skills,
    constraints,
    place: input.place,
    time: input.time,
    reward_cents: input.reward_cents,
    currency: input.currency,
  };
}

export async function scoreWithLlm(client: LlmClient, ask: string, people: Person[]): Promise<ModelScore[]> {
  if (people.length === 0) return [];
  const text = await client.complete(
    "Score only the people in the list for the ask. Reply with JSON only: {\"scores\":[{\"name\": string, \"score\": number, \"reason\": string}]}. Do not add names that are not in the list. Score is 0 to 100.",
    JSON.stringify({
      ask,
      people: people.map((person) => ({
        name: person.name,
        role: person.role,
        company: person.company,
        notes: person.notes,
        source: person.source,
      })),
    }),
  );
  const parsed = parseJsonObject(text) as Record<string, unknown>;
  const scores = Array.isArray(parsed.scores) ? parsed.scores : [];
  return scores.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.name !== "string") return [];
    return [
      {
        name: item.name,
        score: typeof item.score === "number" ? item.score : 0,
        reason: typeof item.reason === "string" ? item.reason : "",
      },
    ];
  });
}
