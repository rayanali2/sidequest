import type { GrokRequest, GrokRunner } from "./grok-cli.js";
import type { ModelScore } from "./rank.js";
import type { Person, StructuredAsk } from "./types.js";

const STRUCTURE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    skills_needed: { type: "array", items: { type: "string" } },
    constraints: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "skills_needed", "constraints"],
};

const SCORE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    scores: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          score: { type: "number" },
          reason: { type: "string" },
        },
        required: ["name", "score", "reason"],
      },
    },
  },
  required: ["scores"],
};

const DISCOVERY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    candidates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          role: { type: "string" },
          company: { type: "string" },
          profile_url: { type: "string" },
          notes: { type: "string" },
          source_url: { type: "string" },
          x_handle: { type: "string" },
        },
        required: ["name", "role", "company", "profile_url", "notes", "source_url", "x_handle"],
      },
    },
  },
  required: ["candidates"],
};

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export async function structureWithGrok(
  runner: GrokRunner,
  input: { text: string; place: string; time: string; reward_cents: number; currency: string },
  timeoutMs: number,
): Promise<StructuredAsk> {
  const request: GrokRequest = {
    prompt: [
      "Structure this help request.",
      "Use only the text, place, and time given.",
      "Do not invent a different reward, place, or time.",
      JSON.stringify({ text: input.text, place: input.place, time: input.time }),
    ].join("\n"),
    schema: STRUCTURE_SCHEMA,
    webSearch: false,
    timeoutMs,
    maxTurns: 1,
  };
  const parsed = (await runner.complete(request)) as Record<string, unknown>;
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

export async function scoreWithGrok(
  runner: GrokRunner,
  ask: string,
  people: Person[],
  timeoutMs: number,
): Promise<ModelScore[]> {
  if (people.length === 0) return [];
  const parsed = (await runner.complete({
    prompt: [
      "Score only the people in this list for the ask.",
      "Do not add names that are not in the list.",
      "Score is 0 to 100.",
      JSON.stringify({
        ask,
        people: people.map((person) => ({
          name: person.name,
          role: person.role,
          company: person.company,
          notes: person.notes,
          x_handle: person.x_handle,
        })),
      }),
    ].join("\n"),
    schema: SCORE_SCHEMA,
    webSearch: false,
    timeoutMs,
    maxTurns: 1,
  })) as Record<string, unknown>;
  const scores = Array.isArray(parsed.scores) ? parsed.scores : [];
  return scores.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.name !== "string") return [];
    return [{ name: item.name, score: typeof item.score === "number" ? item.score : 0, reason: typeof item.reason === "string" ? item.reason : "" }];
  });
}

const ENRICH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    source_url: { type: "string" },
  },
  required: ["summary", "source_url"],
};

export async function enrichWithGrok(
  runner: GrokRunner,
  person: { name: string; role: string; company: string; linkedin_url?: string },
  timeoutMs: number,
): Promise<{ summary: string; source_url: string }> {
  const parsed = (await runner.complete({
    prompt: [
      "Search for a public profile of this person.",
      "Return only what a page says. If you find nothing, use an empty summary and empty source_url.",
      "Do not invent a job or a relationship.",
      JSON.stringify(person),
    ].join("\n"),
    schema: ENRICH_SCHEMA,
    webSearch: true,
    timeoutMs,
    maxTurns: 3,
  })) as Record<string, unknown>;
  return {
    summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
    source_url: typeof parsed.source_url === "string" ? parsed.source_url.trim() : "",
  };
}

export async function discoverWithGrokCli(
  runner: GrokRunner,
  input: { ask: string; place: string; time: string; scoutName: string; scoutHandle: string },
  timeoutMs: number,
): Promise<Person[]> {
  const parsed = (await runner.complete({
    prompt: [
      "Search the web and X for people publicly connected to this scout who could help with the ask.",
      "Return only people a search result supports.",
      "If you find nobody, return an empty candidates array.",
      "Do not add people from memory.",
      JSON.stringify(input),
    ].join("\n"),
    schema: DISCOVERY_SCHEMA,
    webSearch: true,
    timeoutMs,
    maxTurns: 6,
  })) as Record<string, unknown>;
  const rows = Array.isArray(parsed.candidates) ? parsed.candidates : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) return [];
    const profile = typeof item.profile_url === "string" ? item.profile_url.trim() : "";
    const sourceUrl = typeof item.source_url === "string" ? item.source_url.trim() : profile;
    const xHandle = typeof item.x_handle === "string" ? item.x_handle.replace(/^@/, "").trim() : "";
    return [
      {
        name,
        role: typeof item.role === "string" ? item.role.trim() : "",
        company: typeof item.company === "string" ? item.company.trim() : "",
        notes: typeof item.notes === "string" ? item.notes.trim() : "",
        profile_url: profile,
        channel: "",
        source: "grok" as const,
        source_url: sourceUrl,
        x_handle: xHandle,
        x_user_id: "",
        raw: item,
      },
    ];
  });
}
