import { writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { Env } from "./env.js";
import { IN_ROOM_TAG } from "./graph.js";

export interface ResetCounts {
  quests: number;
  events: number;
  ledger: number;
  /** People added from the meet page who were taken out. */
  in_room: number;
}

/**
 * Clears every quest, its events, and its simulated ledger rows, and empties the fallback log.
 * Users and contacts stay, so the preset cast is ready for the next run, except the people added by hand
 * while standing in the room (tagged in-room): they leave, so the four presets route as they did.
 */
export function resetDemo(db: DatabaseSync, env: Env): ResetCounts {
  db.exec("PRAGMA busy_timeout = 4000");
  const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  const counts = {
    quests: count("SELECT COUNT(*) AS n FROM quests"),
    events: count("SELECT COUNT(*) AS n FROM events"),
    ledger: count("SELECT COUNT(*) AS n FROM ledger"),
    in_room: count(`SELECT COUNT(*) AS n FROM contacts WHERE tags LIKE '%"${IN_ROOM_TAG}"%'`),
  };
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("DELETE FROM ledger; DELETE FROM stripe_payments; DELETE FROM events; DELETE FROM calls; DELETE FROM quests;");
    db.exec(`DELETE FROM contacts WHERE tags LIKE '%"${IN_ROOM_TAG}"%'`);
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
