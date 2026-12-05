import type { Env } from "../env.js";
import { extractCitations, extractOutputText, parseJsonObject } from "../json.js";
import type { AdapterReport, Person } from "../types.js";

export interface DiscoverInput {
  ask: string;
  place: string;
  time: string;
  scout: Person;
}

function asCandidate(row: Record<string, unknown>): Person | null {
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!name) return null;
  const profile = typeof row.profile_url === "string" ? row.profile_url.trim() : "";
  const sourceUrl = typeof row.source_url === "string" ? row.source_url.trim() : profile;
  return {
    name,
    role: typeof row.role === "string" ? row.role.trim() : "",
    company: typeof row.company === "string" ? row.company.trim() : "",
    notes: typeof row.notes === "string" ? row.notes.trim() : "",
    profile_url: profile,
    channel: "",
    source: "grok",
    source_url: sourceUrl,
    x_handle: typeof row.x_handle === "string" ? row.x_handle.replace(/^@/, "").trim() : "",
    x_user_id: typeof row.x_user_id === "string" ? row.x_user_id.trim() : "",
    raw: row,
  };
}

export function peopleFromGrokPayload(raw: unknown): { people: Person[]; citations: string[]; outputText: string } {
  const outputText = extractOutputText(raw);
  const citations = extractCitations(raw);
  let people: Person[] = [];
  if (outputText.trim()) {
    try {
      const parsed = parseJsonObject(outputText) as Record<string, unknown>;
      const rows = Array.isArray(parsed.candidates) ? parsed.candidates : [];
      people = rows.flatMap((row) => {
        if (!row || typeof row !== "object") return [];
        const person = asCandidate(row as Record<string, unknown>);
        return person ? [person] : [];
      });
    } catch {
      people = [];
    }
  }
  return { people, citations, outputText };
}

export async function discoverWithGrok(
  env: Env,
  input: DiscoverInput,
  fetchImpl: typeof fetch = fetch,
): Promise<AdapterReport> {
  if (!env.xaiApiKey) {
    return {
      adapter: "grok",
      available: false,
      summary: "Grok search unavailable: XAI_API_KEY is not set.",
      evidence: { missing: ["XAI_API_KEY"] },
      candidates: [],
    };
  }
  const prompt = [
    "Find publicly listed people in this scout's network who could help with the ask.",
    "Use web search and X search. Return JSON only:",
    '{"candidates":[{"name":"","role":"","company":"","profile_url":"","notes":"","source_url":"","x_user_id":""}]}',
    "Include a person only when a search result you retrieved supports that they are connected to the scout or match the ask.",
    "Put the result URL in source_url. If you find nobody, return {\"candidates\":[]}.",
    "Do not add people from memory.",
    "",
    JSON.stringify({
      ask: input.ask,
      place: input.place,
      time: input.time,
      scout: {
        name: input.scout.name,
        role: input.scout.role,
        company: input.scout.company,
        notes: input.scout.notes,
        profile_url: input.scout.profile_url,
      },
    }),
  ].join("\n");
  try {
    const response = await fetchImpl(`${env.xaiBaseUrl}/responses`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.xaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: env.xaiModel,
        input: [{ role: "user", content: prompt }],
        tools: [{ type: "web_search" }, { type: "x_search" }],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const raw: unknown = await response.json();
    if (!response.ok) {
      return {
        adapter: "grok",
        available: true,
        summary: `Grok search failed with HTTP ${response.status}.`,
        evidence: { status: response.status, body: raw },
        candidates: [],
      };
    }
    const parsed = peopleFromGrokPayload(raw);
    return {
      adapter: "grok",
      available: true,
      summary:
        parsed.people.length === 0
          ? "Grok search returned no named candidates."
          : `Grok search returned ${parsed.people.length} candidate${parsed.people.length === 1 ? "" : "s"}.`,
      evidence: {
        citations: parsed.citations,
        output_text: parsed.outputText,
        response: raw,
      },
      candidates: parsed.people,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      adapter: "grok",
      available: true,
      summary: `Grok search failed: ${message}`,
      evidence: { error: message },
      candidates: [],
    };
  }
}
