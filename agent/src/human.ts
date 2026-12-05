import type { DatabaseSync } from "node:sqlite";
import { appendEvent, mustGetQuest, transition } from "./db.js";
import type { Env } from "./env.js";
import type { QuestRow } from "./types.js";

/**
 * Human mode: nobody plays the Helper, so the run can only wait for a real phone.
 * A quest that sits in NOMINATED (nobody opened the link) or ACCEPTED (nobody entered the PIN)
 * for HUMAN_TIMEOUT_MS ends as EXPIRED. It is never completed on anyone's behalf.
 * Each wait gets the full timeout, measured from the last change to the quest.
 */
export function expireStaleHumanQuests(db: DatabaseSync, env: Env, now: number): QuestRow[] {
  if (env.demoMode !== "human") return [];
  const rows = db
    .prepare("SELECT id, status FROM quests WHERE status IN ('NOMINATED', 'ACCEPTED') AND updated_at <= ?")
    .all(now - env.humanTimeoutMs) as { id: string; status: string }[];
  const expired: QuestRow[] = [];
  for (const row of rows) {
    try {
      const quest = transition(db, row.id, "EXPIRED", now);
      const waited = row.status === "NOMINATED" ? "the Helper to accept" : "the PIN check-in";
      appendEvent(
        db,
        quest,
        "expire",
        `Nobody answered in time. Waited ${Math.round(env.humanTimeoutMs / 1000)}s for ${waited}, so the quest expired.`,
        { quest_id: quest.id, was: row.status, timeout_ms: env.humanTimeoutMs },
        now,
      );
      expired.push(mustGetQuest(db, quest.id));
    } catch {
      /* a phone moved the quest at the same moment, so it is no longer waiting */
    }
  }
  return expired;
}

/** Checks on a short tick so a stopped agent that restarts still expires quests that waited through the gap. */
export function startHumanSweeper(db: DatabaseSync, env: Env): NodeJS.Timeout | null {
  if (env.demoMode !== "human") return null;
  const every = Math.max(250, Math.min(5000, Math.floor(env.humanTimeoutMs / 4)));
  const timer = setInterval(() => {
    try {
      expireStaleHumanQuests(db, env, Date.now());
    } catch {
      /* the database may be mid-reset; the next tick tries again */
    }
  }, every);
  timer.unref();
  return timer;
}
