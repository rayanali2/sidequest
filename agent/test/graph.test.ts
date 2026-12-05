import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { listEvents, mustGetQuest, openDatabase } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { agentRoot } from "../src/paths.js";
import { createQuest } from "../src/db.js";
import { runPipeline } from "../src/pipeline.js";
import { loadScenario } from "../src/scenario.js";
import { createApp } from "../src/server.js";

test("two hops pick Rythm Panchal then Runbo Li and log the email", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-graph-"));
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const env = loadEnv({
    sqlitePath: path.join(dir, "graph.sqlite"),
    contactsPath: path.join(agentRoot, "data", "contacts.csv"),
    fixturePath: path.join(agentRoot, "test", "replay-fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "graph-secret",
    port: 0,
    simDelayMs: 0,
    revealMs: 0,
    openRouterApiKey: "",
    grokCli: false,
    xaiApiKey: "",
    resendApiKey: "",
    smtpHost: "",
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
  await runPipeline(db, quest.id, env, "graph-secret", {
    scenario,
    play: false,
    grok: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
    llm: { complete: () => Promise.reject(new Error("timed out after 8000ms")) },
  });
  const done = mustGetQuest(db, quest.id);
  assert.equal(JSON.parse(done.scout_json ?? "{}").name, "Rythm Panchal");
  const helper = JSON.parse(done.helper_json ?? "{}") as { name?: string; email?: string };
  assert.equal(helper.name, "Runbo Li");
  assert.equal(helper.email, "runbo@example.test");
  const events = listEvents(db, quest.id);
  const blob = JSON.stringify(events);
  assert.equal(blob.toLowerCase().includes("fallback"), false);
  assert.match(blob, /runbo@example\.test/);
  assert.equal(events.some((event) => event.stage === "notify"), true);
  assert.equal(events.some((event) => event.stage === "scouts"), true);
  assert.equal(events.some((event) => event.stage === "helpers"), true);
});

test("a user can import contacts as CSV", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-import-"));
  const env = loadEnv({
    sqlitePath: path.join(dir, "import.sqlite"),
    contactsPath: path.join(dir, "contacts.csv"),
    fixturePath: path.join(dir, "fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    port: 0,
  });
  const db = openDatabase(env.sqlitePath);
  const server = createApp(db, env);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const created = await fetch(`${base}/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Priya", email: "priya@example.test" }),
    });
    assert.equal(created.status, 201);
    const user = (await created.json()) as { id: string };
    const imported = await fetch(`${base}/users/${user.id}/contacts`, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: "name,role,company,notes,email,phone,linkedin_url,tags\nJordan Hale,associate,Northline,Knows funds,jordan@northline.example,,https://www.linkedin.com/in/jordan-hale-example,vc|seed\n",
    });
    assert.equal(imported.status, 200);
    const body = (await imported.json()) as { added: number; contacts: { name: string; email?: string; tags?: string[] }[] };
    assert.equal(body.added, 1);
    assert.equal(body.contacts[0].name, "Jordan Hale");
    assert.equal(body.contacts[0].email, "jordan@northline.example");
    assert.deepEqual(body.contacts[0].tags, ["vc", "seed"]);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
