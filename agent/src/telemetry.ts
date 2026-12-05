import type { DatabaseSync } from "node:sqlite";
import type { Env } from "./env.js";
import { logServer } from "./log.js";

/**
 * One model or tool call the agent made, with how long it took and whether the answer was live.
 * Rows feed /metrics, so the pitch can cite real numbers instead of estimates.
 */
export interface CallInput {
  quest_id: string;
  kind: "model" | "tool";
  /** Stable key for grouping, for example "openrouter.rank" or "grok.lookup". */
  name: string;
  purpose?: string;
  model?: string;
  ms: number;
  ok: boolean;
  /** False when a recorded answer stood in for the call. */
  live: boolean;
  error?: string;
}

/** What the screen is told about a call: which tool acted, how long it took, and whether it was live. */
export interface Act {
  /** What the step was: understand, rank, lookup, draft, channel, summary. */
  id: string;
  /** Who acted: openrouter, grok, or the channel used. */
  tool: string;
  model: string;
  ms: number;
  live: boolean;
}

export interface CallSummary {
  name: string;
  kind: string;
  model: string;
  count: number;
  live: number;
  recorded: number;
  errors: number;
  p50_ms: number | null;
  p95_ms: number | null;
  mean_ms: number | null;
  max_ms: number | null;
}

/** Never throws: a metrics write must not stop a run, and a reset may clear the quest mid-call. */
export function recordCall(db: DatabaseSync, call: CallInput): void {
  try {
    db.prepare(
      `INSERT INTO calls (quest_id, kind, name, purpose, model, ms, ok, live, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      call.quest_id,
      call.kind,
      call.name,
      call.purpose ?? "",
      call.model ?? "",
      Math.max(0, Math.round(call.ms)),
      call.ok ? 1 : 0,
      call.live ? 1 : 0,
      (call.error ?? "").slice(0, 300),
      Date.now(),
    );
  } catch {
    /* metrics are best effort */
  }
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[rank];
}

export function summarizeCalls(db: DatabaseSync): CallSummary[] {
  const rows = db.prepare("SELECT kind, name, model, ms, ok, live FROM calls ORDER BY id").all() as {
    kind: string;
    name: string;
    model: string;
    ms: number;
    ok: number;
    live: number;
  }[];
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.kind}|${row.name}|${row.model}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .map((group) => {
      // Latency numbers describe live calls only. A recorded answer took no time and would flatter them.
      const live = group.filter((row) => row.live === 1 && row.ok === 1).map((row) => row.ms).sort((a, b) => a - b);
      const total = live.reduce((sum, ms) => sum + ms, 0);
      return {
        name: group[0].name,
        kind: group[0].kind,
        model: group[0].model,
        count: group.length,
        live: live.length,
        recorded: group.filter((row) => row.live === 0).length,
        errors: group.filter((row) => row.ok === 0).length,
        p50_ms: percentile(live, 0.5),
        p95_ms: percentile(live, 0.95),
        mean_ms: live.length > 0 ? Math.round(total / live.length) : null,
        max_ms: live.length > 0 ? live[live.length - 1] : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function recentCalls(db: DatabaseSync, limit = 60): Record<string, unknown>[] {
  const rows = db
    .prepare("SELECT quest_id, kind, name, purpose, model, ms, ok, live, error, created_at FROM calls ORDER BY id DESC LIMIT ?")
    .all(limit) as Record<string, unknown>[];
  return rows.reverse().map((row) => ({
    quest_id: row.quest_id,
    kind: row.kind,
    name: row.name,
    purpose: row.purpose,
    model: row.model,
    ms: row.ms,
    ok: row.ok === 1,
    live: row.live === 1,
    ...(row.error ? { error: row.error } : {}),
    at: new Date(Number(row.created_at)).toISOString(),
  }));
}

export interface Probe {
  id: Act["id"];
  kind: CallInput["kind"];
  tool: string;
  name: string;
  purpose?: string;
  model?: string;
  /** The stage name written to the server log. Defaults to the id. */
  log?: string;
}

export interface Observed<T> {
  value: T;
  act: Act;
}

/**
 * Runs a live stage, falls back to its recording on any error, and writes both outcomes to the call log.
 * The act it returns is what the screen shows: which tool did the work, how long it took, and whether it was live.
 */
export async function observed<T>(
  db: DatabaseSync,
  env: Env,
  questId: string,
  probe: Probe,
  live: () => Promise<T>,
  recorded: () => T,
): Promise<Observed<T>> {
  const started = Date.now();
  const base = { quest_id: questId, kind: probe.kind, name: probe.name, purpose: probe.purpose, model: probe.model };
  try {
    const value = await live();
    const ms = Date.now() - started;
    logServer(env, questId, `live stage=${probe.log ?? probe.id} ms=${ms}`);
    recordCall(db, { ...base, ms, ok: true, live: true });
    return { value, act: { id: probe.id, tool: probe.tool, model: probe.model ?? "", ms, live: true } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const ms = Date.now() - started;
    logServer(env, questId, `fallback stage=${probe.log ?? probe.id} reason=${message} ms=${ms}`);
    recordCall(db, { ...base, ms, ok: false, live: false, error: message });
    return { value: recorded(), act: { id: probe.id, tool: probe.tool, model: probe.model ?? "", ms, live: false } };
  }
}

/** Times a call that has its own fallback inside it (Stripe, delivery) and logs it. The result passes through. */
export async function timed<T>(
  db: DatabaseSync,
  questId: string,
  probe: Pick<Probe, "kind" | "name" | "purpose" | "model">,
  run: () => Promise<T>,
  isLive: (value: T) => boolean = () => true,
): Promise<T> {
  const started = Date.now();
  try {
    const value = await run();
    recordCall(db, { quest_id: questId, ...probe, ms: Date.now() - started, ok: true, live: isLive(value) });
    return value;
  } catch (err) {
    recordCall(db, {
      quest_id: questId,
      ...probe,
      ms: Date.now() - started,
      ok: false,
      live: false,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
