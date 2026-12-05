import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { canTransition, createQuest, getQuest, mustGetQuest, openDatabase, transition } from "../src/db.js";
import type { Status } from "../src/types.js";

const PATH: Status[] = ["CREATED", "SCOUTING", "NOMINATED", "ACCEPTED", "CHECKED_IN", "COMPLETED"];

function db() {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-state-"));
  return openDatabase(path.join(dir, "state.sqlite"));
}

function seed(database: ReturnType<typeof openDatabase>) {
  return createQuest(
    database,
    {
      text: "Need a hand",
      place: "Toronto",
      time: "Saturday",
      reward_cents: 2000,
      currency: "CAD",
      dry_run: false,
    },
    1_000,
  );
}

function walk(database: ReturnType<typeof openDatabase>, id: string, target: Status): void {
  const index = PATH.indexOf(target);
  for (let step = 0; step < index; step += 1) {
    transition(database, id, PATH[step + 1], 1_000 + step);
  }
}

test("legal path reaches every status and illegal jumps do not move the row", () => {
  const database = db();
  const quest = seed(database);
  for (let index = 0; index < PATH.length - 1; index += 1) {
    assert.equal(canTransition(PATH[index], PATH[index + 1]), true);
  }
  walk(database, quest.id, "COMPLETED");
  assert.equal(mustGetQuest(database, quest.id).status, "COMPLETED");
  assert.throws(() => transition(database, quest.id, "SCOUTING", 9_000), /illegal transition COMPLETED -> SCOUTING/);
  assert.equal(mustGetQuest(database, quest.id).status, "COMPLETED");
});

test("cancelled and expired are reachable only from the allowed states", () => {
  const database = db();
  const created = seed(database);
  assert.equal(canTransition("CREATED", "NOMINATED"), false);
  assert.throws(() => transition(database, created.id, "NOMINATED", 2_000), /illegal transition/);
  assert.equal(getQuest(database, created.id)?.status, "CREATED");
  const cancelled = transition(database, created.id, "CANCELLED", 3_000);
  assert.equal(cancelled.status, "CANCELLED");
  assert.throws(() => transition(database, created.id, "SCOUTING", 4_000), /illegal transition/);

  const nominated = seed(database);
  walk(database, nominated.id, "NOMINATED");
  const expired = transition(database, nominated.id, "EXPIRED", 5_000);
  assert.equal(expired.status, "EXPIRED");
  assert.throws(() => transition(database, nominated.id, "ACCEPTED", 6_000), /illegal transition EXPIRED -> ACCEPTED/);
  assert.equal(mustGetQuest(database, nominated.id).status, "EXPIRED");
});
