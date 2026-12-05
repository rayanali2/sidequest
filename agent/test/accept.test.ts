import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { createQuest, listLedger, mustGetQuest, openDatabase, patchQuest, transition } from "../src/db.js";
import { signInvite } from "../src/invite.js";
import { acceptByToken } from "../src/stages/accept.js";
import { checkIn } from "../src/stages/checkin.js";

const secret = "race-secret";

function nominated() {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-accept-"));
  const dbPath = path.join(dir, "accept.sqlite");
  const db = openDatabase(dbPath);
  const now = 1_700_000_000_000;
  const quest = createQuest(
    db,
    {
      text: "Need a camera",
      place: "Toronto",
      time: "Saturday",
      reward_cents: 2000,
      currency: "CAD",
      dry_run: false,
    },
    now,
  );
  transition(db, quest.id, "SCOUTING", now);
  const token = signInvite(secret, quest.id, now + 60_000);
  patchQuest(db, quest.id, { invite_token: token, invite_expires_at: now + 60_000, pin: "424242" }, now);
  transition(db, quest.id, "NOMINATED", now);
  return { db, dbPath, questId: quest.id, token, now };
}

function raceOnce(dbPath: string, token: string, now: number): Promise<{ ok: boolean; http: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./accept-race-worker.ts", import.meta.url), {
      execArgv: ["--import", "tsx"],
      workerData: { dbPath, token, secret, now },
    });
    worker.once("message", (message) => resolve(message as { ok: boolean; http: number }));
    worker.once("error", reject);
  });
}

test("two concurrent accepts lock the quest once", async () => {
  const { db, dbPath, questId, token, now } = nominated();
  db.close();
  const [first, second] = await Promise.all([raceOnce(dbPath, token, now), raceOnce(dbPath, token, now)]);
  const wins = [first, second].filter((result) => result.ok);
  const losses = [first, second].filter((result) => !result.ok);
  assert.equal(wins.length, 1);
  assert.equal(losses.length, 1);
  assert.equal(losses[0].http, 409);
  const again = openDatabase(dbPath);
  assert.equal(mustGetQuest(again, questId).status, "ACCEPTED");
  const third = acceptByToken(again, token, secret, now);
  assert.equal(third.ok, false);
  if (!third.ok) assert.equal(third.http, 409);
  assert.equal(mustGetQuest(again, questId).status, "ACCEPTED");
});

test("check-in posts one simulated 80/20 ledger and a wrong PIN does not", () => {
  const { db, questId, token, now } = nominated();
  const accepted = acceptByToken(db, token, secret, now);
  assert.equal(accepted.ok, true);
  const wrong = checkIn(db, questId, "000000", now + 1);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.http, 401);
  assert.equal(mustGetQuest(db, questId).status, "ACCEPTED");
  const done = checkIn(db, questId, "424242", now + 2);
  assert.equal(done.ok, true);
  if (done.ok) assert.deepEqual(done.split, { helper_cents: 1600, scout_cents: 400 });
  const ledger = listLedger(db, questId);
  assert.equal(ledger.length, 2);
  assert.equal(ledger.every((row) => row.simulated), true);
  assert.equal(
    ledger.reduce((sum, row) => sum + row.amount_cents, 0),
    2000,
  );
  assert.equal(mustGetQuest(db, questId).status, "COMPLETED");
  const repeat = checkIn(db, questId, "424242", now + 3);
  assert.equal(repeat.ok, false);
  assert.equal(listLedger(db, questId).length, 2);
});
