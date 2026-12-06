import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { playCast } from "../src/cast.js";
import { appendEvent, createQuest, getQuest, listLedger, mustGetQuest, openDatabase } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { parseGrokStdout } from "../src/grok-cli.js";
import { allMetrics } from "../src/metrics.js";
import { markOpened } from "../src/opened.js";
import { agentRoot } from "../src/paths.js";
import { runPipeline } from "../src/pipeline.js";
import { loadScenario } from "../src/scenario.js";
import { createApp } from "../src/server.js";
import { acceptByToken } from "../src/stages/accept.js";
import { checkIn } from "../src/stages/checkin.js";

test("grok stdout keeps the last JSON object when several are concatenated", () => {
  const parsed = parseGrokStdout(
    '{"candidates":[{"name":"","role":"","company":"","profile_url":"","notes":"","source_url":"","x_handle":""}]}\n{"candidates":[]}',
  ) as { candidates: unknown[] };
  assert.equal(parsed.candidates.length, 0);
});

test("the model cast accepts once, then a second accept loses", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-cast-"));
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const env = loadEnv({
    sqlitePath: path.join(dir, "cast.sqlite"),
    contactsPath: path.join(agentRoot, "data", "contacts.csv"),
    fixturePath: path.join(agentRoot, "test", "replay-fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "cast-secret",
    port: 0,
    simDelayMs: 0,
    revealMs: 0,
    openRouterApiKey: "",
    grokCli: false,
    xaiApiKey: "",
  });
  const db = openDatabase(env.sqlitePath);
  const quest = createQuest(
    db,
    {
      text: scenario.ask.text,
      place: scenario.ask.place,
      time: scenario.ask.time,
      reward_cents: 2000,
      currency: "CAD",
      dry_run: false,
    },
    Date.now(),
  );
  await runPipeline(db, quest.id, env, "cast-secret", {
    scenario,
    waitForCast: true,
    sleep: async () => {},
    grok: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
    llm: {
      async complete(request) {
        if (request.purpose === "draft") {
          return JSON.stringify({ vouch: "Liam Patel: I can intro Sofia Reyes.", accept: "Sofia Reyes: I'm in." });
        }
        if (request.purpose === "structure") {
          return JSON.stringify({ summary: "Intro to a VC", skills_needed: ["intro"], constraints: ["Toronto"] });
        }
        return JSON.stringify({ scores: [{ name: "Liam Patel", score: 95, reason: "knows Sofia Reyes" }] });
      },
    },
  });
  const done = mustGetQuest(db, quest.id);
  assert.equal(done.status, "COMPLETED");
  assert.equal(JSON.parse(done.scout_json ?? "{}").name, "Liam Patel");
  assert.equal(JSON.parse(done.helper_json ?? "{}").name, "Sofia Reyes");
  const ledger = listLedger(db, quest.id);
  assert.equal(ledger.reduce((sum, row) => sum + row.amount_cents, 0), 2000);
  const again = acceptByToken(db, done.invite_token ?? "", "cast-secret", Date.now());
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.http, 409);
  const metrics = allMetrics(db);
  assert.equal(metrics.length, 1);
  assert.equal(metrics[0].quest_id, quest.id);
  assert.equal(typeof metrics[0].time_to_scout_ms, "number");
  assert.equal(typeof metrics[0].time_to_accept_ms, "number");
  assert.equal(typeof metrics[0].time_to_complete_ms, "number");
  const server = createApp(db, env, scenario);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    const port = (server.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/metrics`);
    const body = (await response.json()) as { runs: { quest_id: string }[] };
    assert.equal(response.status, 200);
    assert.equal(body.runs[0].quest_id, quest.id);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

/** A run stopped at NOMINATED, the way the demo is when the Helper link is out and nobody has answered. */
async function nominated(overrides: Partial<Parameters<typeof loadEnv>[0]> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-takeover-"));
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const env = loadEnv({
    sqlitePath: path.join(dir, "take.sqlite"),
    contactsPath: path.join(agentRoot, "data", "contacts.csv"),
    fixturePath: path.join(agentRoot, "test", "replay-fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "cast-secret",
    port: 0,
    simDelayMs: 0,
    simOpenGraceMs: 0,
    revealMs: 0,
    openRouterApiKey: "",
    grokCli: false,
    xaiApiKey: "",
    ...overrides,
  });
  const db = openDatabase(env.sqlitePath);
  const quest = createQuest(
    db,
    { text: scenario.ask.text, place: scenario.ask.place, time: scenario.ask.time, reward_cents: 2000, currency: "CAD", dry_run: false },
    Date.now(),
  );
  await runPipeline(db, quest.id, env, "cast-secret", {
    scenario,
    play: false,
    grok: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
    llm: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
  });
  const row = mustGetQuest(db, quest.id);
  assert.equal(row.status, "NOMINATED");
  return { db, env, scenario, quest: row };
}

const actors = (db: ReturnType<typeof openDatabase>, questId: string) =>
  (db.prepare("SELECT evidence_json FROM events WHERE quest_id = ? AND stage = 'accept'").all(questId) as { evidence_json: string }[]).map(
    (row) => (JSON.parse(row.evidence_json) as { actor?: string }).actor,
  );

test("takeover: a phone that accepts is the Helper, no stand-in checks in, and the receipt follows the phone's PIN", async () => {
  const { db, env, scenario, quest } = await nominated();
  const phone = acceptByToken(db, quest.invite_token ?? "", "cast-secret", Date.now());
  assert.equal(phone.ok, true);
  appendEvent(db, phone.ok ? phone.quest : quest, "accept", "Helper accepted.", { actor: "phone", takeover: true }, Date.now());

  const cast = playCast(db, env, "cast-secret", quest.id, scenario.script, (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10))));
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(getQuest(db, quest.id)?.status, "ACCEPTED", "no stand-in may check in for a phone");
  assert.equal(listLedger(db, quest.id).length, 0);

  // A wrong PIN does nothing; the PIN the requester reads out completes the run.
  const wrong = checkIn(db, quest.id, quest.pin === "000000" ? "111111" : "000000", Date.now());
  assert.equal(wrong.ok, false);
  const right = checkIn(db, quest.id, quest.pin ?? "", Date.now());
  assert.equal(right.ok, true);
  await cast;
  assert.equal(getQuest(db, quest.id)?.status, "COMPLETED");
  assert.equal(listLedger(db, quest.id).reduce((sum, row) => sum + row.amount_cents, 0), 2000);
  assert.deepEqual(actors(db, quest.id), ["phone"], "the Helper is not labeled as an AI stand-in");
});

test("takeover: a phone that accepted but never checks in ends the quest as expired, never completed for them", async () => {
  const { db, env, scenario, quest } = await nominated({ humanTimeoutMs: 500 });
  acceptByToken(db, quest.invite_token ?? "", "cast-secret", Date.now());
  await playCast(db, env, "cast-secret", quest.id, scenario.script, (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 50))));
  assert.equal(getQuest(db, quest.id)?.status, "EXPIRED");
  assert.equal(listLedger(db, quest.id).length, 0);
  assert.equal(actors(db, quest.id).length, 0);
});

test("no takeover: with nobody on the link the stand-in accepts and checks in, labeled as a model", async () => {
  const { db, env, scenario, quest } = await nominated();
  await playCast(db, env, "cast-secret", quest.id, scenario.script, async () => {});
  assert.equal(getQuest(db, quest.id)?.status, "COMPLETED");
  assert.deepEqual(actors(db, quest.id), ["model"]);
});

test("a phone that has only opened the link gets the grace window; one that has not is not waited for", async () => {
  const waited: number[] = [];
  const sleep = async (ms: number) => { waited.push(ms); };

  const quiet = await nominated({ simDelayMs: 500, simOpenGraceMs: 1000 });
  await playCast(quiet.db, quiet.env, "cast-secret", quiet.quest.id, quiet.scenario.script, sleep);
  const quietWait = waited.reduce((sum, ms) => sum + ms, 0);
  assert.equal(getQuest(quiet.db, quiet.quest.id)?.status, "COMPLETED");

  waited.length = 0;
  const busy = await nominated({ simDelayMs: 500, simOpenGraceMs: 1000 });
  markOpened(busy.quest.id, Date.now());
  await playCast(busy.db, busy.env, "cast-secret", busy.quest.id, busy.scenario.script, sleep);
  const busyWait = waited.reduce((sum, ms) => sum + ms, 0);
  assert.equal(getQuest(busy.db, busy.quest.id)?.status, "COMPLETED");
  assert.equal(busyWait - quietWait, 1000, "exactly the grace window is added, and only for the opened link");
});
