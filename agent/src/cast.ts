import type { DatabaseSync } from "node:sqlite";
import { appendEvent, getQuest } from "./db.js";
import type { Env } from "./env.js";
import { expireQuest } from "./human.js";
import { wasOpened } from "./opened.js";
import { logServer } from "./log.js";
import type { ScenarioScript } from "./scenario.js";
import { acceptByToken } from "./stages/accept.js";
import { checkIn } from "./stages/checkin.js";
import { finishQuest } from "./outcome.js";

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
 * Plays the Helper's accept and check-in when nobody has taken the link. The Scout's vouch is drafted elsewhere.
 * A phone that accepts during the wait becomes the Helper: no stand-in accepts or checks in for them,
 * and the run waits for their PIN. A phone that has only opened the link gets `simOpenGraceMs` more,
 * so a person mid-tap is not overtaken. With no phone, the stand-in accepts and checks in so the run ends at the receipt.
 */
export async function playCast(
  db: DatabaseSync,
  env: Env,
  secret: string,
  questId: string,
  linesInput: ScenarioScript | Promise<ScenarioScript>,
  sleep: (ms: number) => Promise<void> = delay,
): Promise<void> {
  const open = () => getQuest(db, questId)?.status === "NOMINATED";
  // A real Helper has the whole window. The wait ends as soon as someone accepts.
  await until(env.simDelayMs, sleep, () => !open());
  if (open() && wasOpened(questId)) await until(env.simOpenGraceMs, sleep, () => !open());
  const waiting = getQuest(db, questId);
  if (!waiting) return;
  if (waiting.status === "NOMINATED" && waiting.invite_token) {
    const accepted = acceptByToken(db, waiting.invite_token, secret, Date.now());
    if (!accepted.ok) {
      // A phone accepted in the same instant: it is the Helper.
      if (getQuest(db, questId)?.status === "ACCEPTED") await waitForPhone(db, env, questId, sleep);
      return;
    }
    const lines = await linesInput;
    appendEvent(db, accepted.quest, "accept", lines.accept, { actor: "model", simulated: true }, Date.now());
    await sleep(Math.min(env.simDelayMs, env.simCheckinMs));
  } else if (waiting.status === "ACCEPTED") {
    await waitForPhone(db, env, questId, sleep);
    return;
  } else {
    return;
  }
  const locked = getQuest(db, questId);
  if (!locked || locked.status !== "ACCEPTED" || !locked.pin) return;
  const checked = checkIn(db, questId, locked.pin, Date.now());
  if (!checked.ok) logServer(env, questId, `cast check-in stopped: ${checked.error}`);
  else await finishQuest(db, env, questId);
}

/**
 * The phone's PIN check-in is its own request, and that request finishes the quest.
 * This only waits, and ends a quest whose phone never checks in the same way human mode does.
 */
async function waitForPhone(db: DatabaseSync, env: Env, questId: string, sleep: (ms: number) => Promise<void>): Promise<void> {
  await until(env.humanTimeoutMs, sleep, () => getQuest(db, questId)?.status !== "ACCEPTED");
  if (getQuest(db, questId)?.status === "ACCEPTED") expireQuest(db, env, questId, "ACCEPTED", Date.now());
}
