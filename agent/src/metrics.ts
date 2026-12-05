import type { DatabaseSync } from "node:sqlite";
import { listEvents, listQuests } from "./db.js";
import type { QuestRow } from "./types.js";

export interface RunMetrics {
  quest_id: string;
  status: string;
  created_at: string;
  time_to_scout_ms: number | null;
  time_to_accept_ms: number | null;
  time_to_complete_ms: number | null;
}

function span(start: number, end: number | null): number | null {
  if (end == null) return null;
  return end - start;
}

export function metricsForQuest(db: DatabaseSync, quest: QuestRow): RunMetrics {
  const scout = listEvents(db, quest.id).find((event) => event.stage === "scouts");
  const scoutAt = scout ? Date.parse(scout.at) : NaN;
  return {
    quest_id: quest.id,
    status: quest.status,
    created_at: new Date(quest.created_at).toISOString(),
    time_to_scout_ms: Number.isNaN(scoutAt) ? null : scoutAt - quest.created_at,
    time_to_accept_ms: span(quest.created_at, quest.accepted_at),
    time_to_complete_ms: span(quest.created_at, quest.completed_at),
  };
}

export function allMetrics(db: DatabaseSync): RunMetrics[] {
  return listQuests(db).map((quest) => metricsForQuest(db, quest));
}
