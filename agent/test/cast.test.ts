import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { playCast } from "../src/cast.js";
import { createQuest, getQuest, listLedger, mustGetQuest, openDatabase } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { parseGrokStdout } from "../src/grok-cli.js";
import { allMetrics } from "../src/metrics.js";
import { agentRoot } from "../src/paths.js";
import { runPipeline } from "../src/pipeline.js";
import { loadScenario } from "../src/scenario.js";
import { createApp } from "../src/server.js";
import { acceptByToken } from "../src/stages/accept.js";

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
          return JSON.stringify({ vouch: "Rythm Panchal: I can intro Runbo Li.", accept: "Runbo Li: I'm in." });
        }
        if (request.purpose === "structure") {
          return JSON.stringify({ summary: "Intro to a VC", skills_needed: ["intro"], constraints: ["Toronto"] });
        }
        return JSON.stringify({ scores: [{ name: "Rythm Panchal", score: 95, reason: "knows Runbo Li" }] });
      },
    },
  });
  const done = mustGetQuest(db, quest.id);
  assert.equal(done.status, "COMPLETED");
  assert.equal(JSON.parse(done.scout_json ?? "{}").name, "Rythm Panchal");
  assert.equal(JSON.parse(done.helper_json ?? "{}").name, "Runbo Li");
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

test("a real accept keeps the quest and the model still simulates the check-in", async () => {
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
    play: false,
    grok: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
    llm: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
  });
  const nominated = mustGetQuest(db, quest.id);
  assert.equal(nominated.status, "NOMINATED");
  const human = acceptByToken(db, nominated.invite_token ?? "", "cast-secret", Date.now());
  assert.equal(human.ok, true);
  await playCast(db, env, "cast-secret", quest.id, scenario.script, async () => {});
  assert.equal(getQuest(db, quest.id)?.status, "COMPLETED");
  const events = db.prepare("SELECT stage FROM events WHERE quest_id = ? AND stage = 'accept'").all(quest.id);
  assert.equal(events.length, 0);
});
