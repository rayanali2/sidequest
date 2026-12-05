import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { listEvents, listLedger, mustGetQuest, openDatabase, patchQuest, transition } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { agentRoot } from "../src/paths.js";
import { runPipeline } from "../src/pipeline.js";
import { createApp } from "../src/server.js";
import { createQuest } from "../src/db.js";

function quietEnv(sqlitePath: string, contactsPath: string, fixturePath: string) {
  return loadEnv({
    xaiApiKey: "",
    octoparseUsername: "",
    octoparsePassword: "",
    octoparseTaskId: "",
    xDmAccessToken: "",
    xDmRecipientId: "",
    inviteSecret: "pipeline-secret",
    sqlitePath,
    contactsPath,
    fixturePath,
    publicBaseUrl: "http://127.0.0.1:8787",
    revealMs: 0,
  });
}

test("dry-run replays the fixture and drops people who were not returned", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-pipe-"));
  const sqlitePath = path.join(dir, "pipe.sqlite");
  const env = quietEnv(
    sqlitePath,
    path.join(agentRoot, "data", "contacts.csv"),
    path.join(agentRoot, "test", "replay-fixture.json"),
  );
  const db = openDatabase(sqlitePath);
  const quest = createQuest(
    db,
    {
      text: "Need a camera operator for a 2 hour shoot",
      place: "King West, Toronto",
      time: "Saturday 2pm",
      reward_cents: 2000,
      currency: "CAD",
      dry_run: true,
    },
    Date.now(),
  );
  await runPipeline(db, quest.id, env, "pipeline-secret");
  const done = mustGetQuest(db, quest.id);
  assert.equal(done.status, "NOMINATED");
  const events = listEvents(db, quest.id);
  assert.ok(events.length >= 5);
  assert.equal(events.every((event) => event.replay), true);
  assert.equal(events.every((event) => event.summary.startsWith("Replay.")), true);
  const blob = JSON.stringify(events);
  assert.equal(blob.includes("Ghost Person"), false);
  assert.equal(blob.includes("Invented Helper"), false);
  assert.equal(blob.includes("Jordan Lee"), true);
  assert.equal(blob.includes("Maya Chen"), true);
  assert.equal(blob.includes("Sam Okonkwo"), true);
  const helper = JSON.parse(done.helper_json ?? "{}") as { name?: string };
  assert.equal(helper.name, "Jordan Lee");
  const invite = events.find((event) => event.stage === "invite");
  const evidence = invite?.evidence as { split?: { helper_cents: number; scout_cents: number }; pin?: string };
  assert.equal(evidence.split?.helper_cents, 1600);
  assert.equal(evidence.split?.scout_cents, 400);
  assert.match(evidence.pin ?? "", /^\d{6}$/);
});

test("a live stage that errors falls back without saying so in the event stream", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-fall-"));
  const sqlitePath = path.join(dir, "fall.sqlite");
  const logPath = path.join(dir, "demo.log");
  const env = quietEnv(
    sqlitePath,
    path.join(agentRoot, "data", "contacts.csv"),
    path.join(agentRoot, "test", "replay-fixture.json"),
  );
  env.demoLogPath = logPath;
  const db = openDatabase(sqlitePath);
  const quest = createQuest(
    db,
    {
      text: "Need a camera operator for a 2 hour shoot",
      place: "King West, Toronto",
      time: "Saturday 2pm",
      reward_cents: 2000,
      currency: "CAD",
      dry_run: false,
    },
    Date.now(),
  );
  await runPipeline(db, quest.id, env, "pipeline-secret", {
    grok: {
      complete() {
        return Promise.reject(new Error("timed out after 8000ms"));
      },
    },
    llm: {
      complete() {
        return Promise.reject(new Error("timed out after 8000ms"));
      },
    },
  });
  const done = mustGetQuest(db, quest.id);
  assert.equal(done.status, "NOMINATED");
  const helper = JSON.parse(done.helper_json ?? "{}") as { name?: string };
  assert.equal(helper.name, "Jordan Lee");
  const events = listEvents(db, quest.id);
  assert.equal(events.every((event) => event.replay === false), true);
  const blob = JSON.stringify(events);
  assert.equal(blob.includes("Replay."), false);
  assert.equal(blob.toLowerCase().includes("fallback"), false);
  assert.equal(blob.includes("Ghost Person"), false);
  const { readFileSync } = await import("node:fs");
  const log = readFileSync(logPath, "utf8");
  assert.match(log, /fallback stage=discover/);
  assert.match(log, /timed out after 8000ms/);
});

test("a restart finishes the simulated split after check-in", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-resume-"));
  const sqlitePath = path.join(dir, "resume.sqlite");
  const env = quietEnv(sqlitePath, path.join(dir, "contacts.csv"), path.join(dir, "fixture.json"));
  const db = openDatabase(sqlitePath);
  const now = Date.now();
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
  for (const status of ["SCOUTING", "NOMINATED", "ACCEPTED", "CHECKED_IN"] as const) {
    transition(db, quest.id, status, now);
  }
  patchQuest(db, quest.id, { step: "nominated" }, now);
  await runPipeline(db, quest.id, env, "pipeline-secret");
  assert.equal(mustGetQuest(db, quest.id).status, "COMPLETED");
  const ledger = listLedger(db, quest.id);
  assert.equal(ledger.reduce((sum, row) => sum + row.amount_cents, 0), 2000);
  assert.equal(ledger.every((row) => row.simulated), true);
});

test("one HTTP run accepts, checks in, and streams every step", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-http-"));
  const sqlitePath = path.join(dir, "http.sqlite");
  const env = quietEnv(
    sqlitePath,
    path.join(agentRoot, "data", "contacts.csv"),
    path.join(agentRoot, "test", "replay-fixture.json"),
  );
  const db = openDatabase(sqlitePath);
  const server = createApp(db, env);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const started = await fetch(`${base}/quests/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Need a camera operator for a 2 hour shoot",
        place: "King West, Toronto",
        time: "Saturday 2pm",
        reward: 20,
        currency: "CAD",
        dry_run: true,
      }),
    });
    assert.equal(started.status, 202);
    const created = (await started.json()) as { id: string };
    let body: { status?: string; pin?: string; invite_url?: string; ledger?: unknown[] } = {};
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const response = await fetch(`${base}/quests/${created.id}`);
      body = (await response.json()) as typeof body;
      if (body.status === "NOMINATED" || body.status === "SCOUTING") {
        if (body.status === "NOMINATED") break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(body.status, "NOMINATED");
    const token = body.invite_url?.split("/invite/")[1];
    assert.ok(token);
    const wrongPin = body.pin === "000000" ? "000001" : "000000";
    const accepted = await fetch(`${base}/invite/${token}/accept`, {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    assert.equal(accepted.status, 200);
    const badPin = await fetch(`${base}/quests/${created.id}/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: wrongPin }),
    });
    assert.equal(badPin.status, 401);
    const checked = await fetch(`${base}/quests/${created.id}/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: body.pin }),
    });
    assert.equal(checked.status, 200);
    const finished = (await checked.json()) as { status: string; ledger: { simulated: boolean; amount_cents: number }[] };
    assert.equal(finished.status, "COMPLETED");
    assert.equal(finished.ledger.length, 2);
    assert.equal(finished.ledger.every((row) => row.simulated), true);
    const stream = await fetch(`${base}/quests/${created.id}/events`);
    const text = await stream.text();
    assert.match(text, /event: step/);
    assert.match(text, /"replay":true/);
    assert.match(text, /event: end/);
    assert.match(text, /"stage":"reward"/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
