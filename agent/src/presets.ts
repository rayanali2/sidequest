import { readFileSync } from "node:fs";
import type { FixtureScore } from "./types.js";

/**
 * The stage asks and the route each one should take. The live model ranks first. When a call fails or
 * times out, these recorded scores stand in, so the same route appears. An ask the cast cannot serve has
 * recorded scores under the match threshold, so it ends on the no-match line.
 */
export interface Preset {
  id: string;
  ask: string;
  /** The Scout and Helper the route should reach. Empty for an ask nobody fits. */
  scout: string;
  helper: string;
  structured?: { summary?: string; skills_needed?: string[]; constraints?: string[] };
  scout_scores: FixtureScore[];
  /** Scores for everyone in the cast, whichever Scout's network is being ranked. */
  helper_scores: FixtureScore[];
}

const cache = new Map<string, Preset[]>();

export function loadPresets(filePath: string): Preset[] {
  const known = cache.get(filePath);
  if (known) return known;
  let presets: Preset[] = [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { presets?: unknown };
    if (Array.isArray(parsed.presets)) {
      presets = parsed.presets.filter(
        (row): row is Preset => !!row && typeof row === "object" && typeof (row as Preset).ask === "string" && typeof (row as Preset).id === "string",
      );
    }
  } catch {
    /* presets are optional */
  }
  cache.set(filePath, presets);
  return presets;
}

/** Words only, lower case: typing, dictation and trailing punctuation all land on the same key. */
export function askKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function matchPreset(presets: Preset[], ...texts: (string | undefined)[]): Preset | null {
  const keys = texts.filter((text): text is string => !!text).map(askKey);
  return presets.find((preset) => keys.includes(askKey(preset.ask))) ?? null;
}
