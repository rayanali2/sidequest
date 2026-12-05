import { writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { Env } from "./env.js";

export interface ResetCounts {
  quests: number;
  events: number;
  ledger: number;
}

/**
 * Clears every quest, its events, and its simulated ledger rows, and empties the fallback log.
 * Users and contacts stay, so the preset cast is ready for the next run.
 */
export function resetDemo(db: DatabaseSync, env: Env): ResetCounts {
  db.exec("PRAGMA busy_timeout = 4000");
  const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  const counts = {
    quests: count("SELECT COUNT(*) AS n FROM quests"),
    events: count("SELECT COUNT(*) AS n FROM events"),
    ledger: count("SELECT COUNT(*) AS n FROM ledger"),
  };
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("DELETE FROM ledger; DELETE FROM stripe_payments; DELETE FROM events; DELETE FROM calls; DELETE FROM quests;");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  try {
    writeFileSync(env.demoLogPath, "");
  } catch {
    /* the log is optional */
  }
  return counts;
}
