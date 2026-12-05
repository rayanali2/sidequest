import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createQuest, listEvents, mustGetQuest, openDatabase, transition } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { expireStaleHumanQuests } from "../src/human.js";

function quest(database: ReturnType<typeof openDatabase>, to: "NOMINATED" | "ACCEPTED", at: number) {
  const created = createQuest(
    database,
    { text: "Need a hand", place: "Toronto", time: "Saturday", reward_cents: 2000, currency: "CAD", dry_run: false },
    at,
  );
  for (const next of ["SCOUTING", "NOMINATED", "ACCEPTED"] as const) {
    transition(database, created.id, next, at);
    if (next === to) break;
  }
  return created.id;
}

test("DEMO_MODE defaults to simulated, accepts human, and rejects anything else", () => {
  const before = process.env.DEMO_MODE;
  try {
    delete process.env.DEMO_MODE;
    assert.equal(loadEnv().demoMode, "simulated");
    process.env.DEMO_MODE = "human";
    assert.equal(loadEnv().demoMode, "human");
    process.env.DEMO_MODE = "HUMAN";
    assert.equal(loadEnv().demoMode, "human");
    process.env.DEMO_MODE = "sim";
    assert.throws(() => loadEnv(), /DEMO_MODE must be/);
  } finally {
    if (before === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = before;
  }
});

test("human mode expires a quest that waited too long in NOMINATED or ACCEPTED, and leaves fresh ones alone", () => {
  const database = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), "sq-human-")), "h.sqlite"));
  const env = loadEnv({ demoMode: "human", humanTimeoutMs: 10_000 });
  const stale = quest(database, "NOMINATED", 1_000);
  const lockedIn = quest(database, "ACCEPTED", 1_000);
  const fresh = quest(database, "NOMINATED", 50_000);

  const expired = expireStaleHumanQuests(database, env, 20_000);
  assert.deepEqual(expired.map((row) => row.id).sort(), [stale, lockedIn].sort());
  assert.equal(mustGetQuest(database, stale).status, "EXPIRED");
  assert.equal(mustGetQuest(database, lockedIn).status, "EXPIRED");
  assert.equal(mustGetQuest(database, fresh).status, "NOMINATED");
  assert.equal(listEvents(database, stale).at(-1)?.stage, "expire");
});

test("simulated mode never expires a waiting quest", () => {
  const database = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), "sq-human-")), "s.sqlite"));
  const env = loadEnv({ demoMode: "simulated", humanTimeoutMs: 1 });
  const waiting = quest(database, "NOMINATED", 1_000);
  assert.deepEqual(expireStaleHumanQuests(database, env, 9_999_999), []);
  assert.equal(mustGetQuest(database, waiting).status, "NOMINATED");
});
