import type { DatabaseSync } from "node:sqlite";
import { appendEvent, getQuest } from "./db.js";
import type { Env } from "./env.js";
import { logServer } from "./log.js";
import type { ScenarioScript } from "./scenario.js";
import { acceptByToken } from "./stages/accept.js";
import { checkIn } from "./stages/checkin.js";

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Plays Nitya's vouch and the helper's accept when nobody has taken the link.
 * A real accept during the wait leaves the quest for that person.
 */
export async function playCast(
  db: DatabaseSync,
  env: Env,
  secret: string,
  questId: string,
  lines: ScenarioScript,
  sleep: (ms: number) => Promise<void> = delay,
): Promise<void> {
  await sleep(env.simDelayMs);
  const waiting = getQuest(db, questId);
  if (!waiting || waiting.status !== "NOMINATED" || !waiting.invite_token) return;
  const accepted = acceptByToken(db, waiting.invite_token, secret, Date.now());
  if (!accepted.ok) return;
  appendEvent(db, accepted.quest, "accept", lines.accept, { actor: "model", simulated: true }, Date.now());
  await sleep(env.simDelayMs);
  const locked = getQuest(db, questId);
  if (!locked || locked.status !== "ACCEPTED" || !locked.pin) return;
  const checked = checkIn(db, questId, locked.pin, Date.now());
  if (!checked.ok) logServer(env, questId, `cast check-in stopped: ${checked.error}`);
}
