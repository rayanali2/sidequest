import type { Person, RankedPerson } from "./types.js";

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "have", "need",
  "someone", "into", "about", "they", "them", "who", "what", "when", "where",
]);

export interface ModelScore {
  name: string;
  score: number;
  reason: string;
}

export function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOP.has(word));
}

/** "designers" and "designer" are the same word to the matcher. */
function singular(word: string): string {
  return word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

export function heuristicScore(ask: string, person: Person): { score: number; reason: string } {
  const wanted = new Set(tokens(ask).map(singular));
  const blob = tokens([person.name, person.role, person.company, person.notes, person.channel].join(" ")).map(singular);
  const matched = [...wanted].filter((word) => blob.includes(word));
  // A long ask must not make a clear role match look weak, so the share is out of at most three words.
  let score = wanted.size === 0 ? 0 : Math.min(100, Math.round((matched.length / Math.min(wanted.size, 3)) * 100));
  const notes = person.notes.toLowerCase();
  if (/\b(knows|introduc|network|crew|neighbor|neighbour)\b/.test(notes)) {
    score += 10;
  }
  const reason = matched.length > 0 ? `matched: ${matched.slice(0, 8).join(", ")}` : "no keyword overlap";
  return { score, reason };
}

function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Model rows that name someone outside `people` are dropped.
 * The model cannot add a person who was not already in the input list.
 */
export function rankPeople(ask: string, people: Person[], model: ModelScore[] | null): RankedPerson[] {
  const byName = new Map<string, Person>();
  for (const person of people) {
    const key = person.name.trim().toLowerCase();
    if (key && !byName.has(key)) byName.set(key, person);
  }
  const used = new Set<string>();
  const ranked: RankedPerson[] = [];
  for (const row of model ?? []) {
    const person = byName.get(row.name.trim().toLowerCase());
    if (!person || used.has(person.name)) continue;
    used.add(person.name);
    ranked.push({
      person,
      score: clampScore(row.score),
      reason: row.reason.trim() || "model score",
    });
  }
  for (const person of people) {
    if (used.has(person.name)) continue;
    const local = heuristicScore(ask, person);
    ranked.push({ person, score: local.score, reason: local.reason });
  }
  ranked.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
  return ranked;
}

export function personView(ranked: RankedPerson): Record<string, unknown> {
  const { person, score, reason } = ranked;
  return {
    name: person.name,
    role: person.role,
    company: person.company,
    notes: person.notes,
    profile_url: person.profile_url,
    channel: person.channel,
    source: person.source,
    source_url: person.source_url,
    x_handle: person.x_handle || undefined,
    x_user_id: person.x_user_id || undefined,
    photo: person.photo || undefined,
    email: person.email || undefined,
    phone: person.phone || undefined,
    linkedin_url: person.linkedin_url || undefined,
    tags: person.tags,
    user_id: person.user_id || undefined,
    score,
    reason,
  };
}
