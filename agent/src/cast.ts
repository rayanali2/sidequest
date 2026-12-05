import type { DatabaseSync } from "node:sqlite";
import { appendEvent, getQuest } from "./db.js";
import type { Env } from "./env.js";
import { logServer } from "./log.js";
import type { ScenarioScript } from "./scenario.js";
import { acceptByToken } from "./stages/accept.js";
import { checkIn } from "./stages/checkin.js";
import { settleTransfers } from "./stripe.js";

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function until(
  ms: number,
  sleep: (ms: number) => Promise<void>,
  done: () => boolean,
): Promise<void> {
  for (let waited = 0; waited < ms; waited += 250) {
    if (done()) return;
    await sleep(Math.min(250, ms - waited));
  }
}

/**
 * Plays the Scout's vouch and the helper's accept when nobody has taken the link.
 * A real accept during the wait keeps the quest for that person.
 * The in-person PIN check-in is still simulated after the second wait,
 * unless the phone has already checked in, so the requester's run always ends at the receipt.
 */
export async function playCast(
  db: DatabaseSync,
  env: Env,
  secret: string,
  questId: string,
  linesInput: ScenarioScript | Promise<ScenarioScript>,
  sleep: (ms: number) => Promise<void> = delay,
): Promise<void> {
  // A real Helper has the whole window. The wait ends as soon as someone accepts.
  await until(env.simDelayMs, sleep, () => getQuest(db, questId)?.status !== "NOMINATED");
  const waiting = getQuest(db, questId);
  if (!waiting) return;
  const checkinMs = Math.min(env.simDelayMs, env.simCheckinMs);
  if (waiting.status === "NOMINATED" && waiting.invite_token) {
    const accepted = acceptByToken(db, waiting.invite_token, secret, Date.now());
    if (!accepted.ok) return;
    const lines = await linesInput;
    appendEvent(db, accepted.quest, "accept", lines.accept, { actor: "model", simulated: true }, Date.now());
    await sleep(checkinMs);
  } else if (waiting.status === "ACCEPTED") {
    await sleep(Math.min(checkinMs, 2500));
  } else {
    return;
  }
  const locked = getQuest(db, questId);
  if (!locked || locked.status !== "ACCEPTED" || !locked.pin) return;
  const checked = checkIn(db, questId, locked.pin, Date.now());
  if (!checked.ok) logServer(env, questId, `cast check-in stopped: ${checked.error}`);
  else await settleTransfers(db, env, questId);
}
