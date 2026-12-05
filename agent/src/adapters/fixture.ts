import { readFileSync } from "node:fs";
import type { ModelScore } from "../rank.js";
import type { AdapterReport, FixtureCandidate, FixtureFile, Person, StructuredAsk } from "../types.js";

export function loadFixture(filePath: string): FixtureFile {
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as FixtureFile;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("dry-run fixture must be a JSON object");
  }
  return parsed;
}

export function structuredFromFixture(
  fixture: FixtureFile,
  input: { text: string; place: string; time: string; reward_cents: number; currency: string },
): StructuredAsk {
  const recorded = fixture.llm?.structured;
  const skills = Array.isArray(recorded?.skills_needed)
    ? recorded.skills_needed.filter((item): item is string => typeof item === "string")
    : [];
  const constraints = Array.isArray(recorded?.constraints)
    ? recorded.constraints.filter((item): item is string => typeof item === "string")
    : [];
  return {
    summary: recorded?.summary?.trim() || input.text,
    skills_needed: skills,
    constraints,
    place: input.place,
    time: input.time,
    reward_cents: input.reward_cents,
    currency: input.currency,
  };
}

export function scoresFromFixture(rows: { name?: string; score?: number; reason?: string }[] | undefined): ModelScore[] {
  return (rows ?? []).flatMap((row) => {
    if (!row?.name) return [];
    return [{ name: row.name, score: typeof row.score === "number" ? row.score : 0, reason: row.reason ?? "" }];
  });
}

function fromFixtureCandidate(row: FixtureCandidate, source: Person["source"]): Person | null {
  const name = row.name?.trim() ?? "";
  if (!name) return null;
  return {
    name,
    role: row.role?.trim() ?? "",
    company: row.company?.trim() ?? "",
    notes: row.notes?.trim() ?? "",
    profile_url: row.profile_url?.trim() ?? "",
    channel: row.channel?.trim() ?? "",
    source,
    source_url: (row.source_url || row.profile_url || "").trim(),
    x_handle: row.x_handle?.replace(/^@/, "").trim() ?? "",
    x_user_id: row.x_user_id?.trim() ?? "",
    raw: row,
  };
}

export function grokFromFixture(fixture: FixtureFile): AdapterReport {
  const block = fixture.grok ?? {};
  const candidates = (block.candidates ?? []).flatMap((row) => {
    const person = fromFixtureCandidate(row, "grok");
    return person ? [person] : [];
  });
  return {
    adapter: "grok",
    available: true,
    summary:
      candidates.length === 0
        ? "Recorded Grok response had no candidates."
        : `Recorded Grok response has ${candidates.length} candidate${candidates.length === 1 ? "" : "s"}.`,
    evidence: {
      replay: true,
      citations: block.citations ?? [],
      output_text: block.output_text ?? "",
      candidates: block.candidates ?? [],
    },
    candidates,
  };
}

export function octoparseFromFixture(fixture: FixtureFile): AdapterReport {
  const block = fixture.octoparse ?? {};
  const candidates = (block.rows ?? []).flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const person = fromFixtureCandidate(row as FixtureCandidate, "octoparse");
    return person ? [person] : [];
  });
  return {
    adapter: "octoparse",
    available: true,
    summary: `Recorded Octoparse response has ${candidates.length} row${candidates.length === 1 ? "" : "s"}.`,
    evidence: {
      replay: true,
      task_id: block.task_id ?? "",
      task_status: block.status ?? "Finished",
      rows: block.rows ?? [],
    },
    candidates,
  };
}
