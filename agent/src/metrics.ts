import type { DatabaseSync } from "node:sqlite";
import { listEvents, listQuests } from "./db.js";
import { recentCalls, summarizeCalls, type CallSummary } from "./telemetry.js";
import type { QuestRow } from "./types.js";

export interface RunMetrics {
  quest_id: string;
  status: string;
  created_at: string;
  time_to_scout_ms: number | null;
  time_to_accept_ms: number | null;
  time_to_complete_ms: number | null;
  model_calls: number;
  tool_calls: number;
  /** Sum of live model latency inside this run. */
  model_ms: number;
}

export interface CallTotals {
  model_calls: number;
  tool_calls: number;
  /** Share of calls answered live rather than by a recording, 0 to 1. Null before any call. */
  live_share: number | null;
}

function span(start: number, end: number | null): number | null {
  if (end == null) return null;
  return end - start;
}

export function metricsForQuest(db: DatabaseSync, quest: QuestRow): RunMetrics {
  const scout = listEvents(db, quest.id).find((event) => event.stage === "scouts");
  const scoutAt = scout ? Date.parse(scout.at) : NaN;
  const calls = db
    .prepare("SELECT kind, ms, live, ok FROM calls WHERE quest_id = ?")
    .all(quest.id) as { kind: string; ms: number; live: number; ok: number }[];
  return {
    quest_id: quest.id,
    status: quest.status,
    created_at: new Date(quest.created_at).toISOString(),
    time_to_scout_ms: Number.isNaN(scoutAt) ? null : scoutAt - quest.created_at,
    time_to_accept_ms: span(quest.created_at, quest.accepted_at),
    time_to_complete_ms: span(quest.created_at, quest.completed_at),
    model_calls: calls.filter((call) => call.kind === "model").length,
    tool_calls: calls.filter((call) => call.kind === "tool").length,
    model_ms: calls.filter((call) => call.kind === "model" && call.live === 1 && call.ok === 1).reduce((sum, call) => sum + call.ms, 0),
  };
}

export function allMetrics(db: DatabaseSync): RunMetrics[] {
  return listQuests(db).map((quest) => metricsForQuest(db, quest));
}

export function callMetrics(db: DatabaseSync): { by_name: CallSummary[]; totals: CallTotals; recent: Record<string, unknown>[] } {
  const by_name = summarizeCalls(db);
  const count = (kind: string) => by_name.filter((row) => row.kind === kind).reduce((sum, row) => sum + row.count, 0);
  const all = by_name.reduce((sum, row) => sum + row.count, 0);
  const live = by_name.reduce((sum, row) => sum + row.live, 0);
  return {
    by_name,
    totals: { model_calls: count("model"), tool_calls: count("tool"), live_share: all === 0 ? null : Math.round((live / all) * 100) / 100 },
    recent: recentCalls(db),
  };
}
