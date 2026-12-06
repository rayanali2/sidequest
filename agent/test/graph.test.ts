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
import type { LlmRunner } from "../src/llm.js";
import { createApp } from "../src/server.js";
import type { Person } from "../src/types.js";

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

// ---- Any ask, a real answer: the route follows the ask, and nobody-fits ends the run ----


function routeEnv(dir: string, overrides: Record<string, unknown> = {}) {
  return loadEnv({
    sqlitePath: path.join(dir, "route.sqlite"),
    contactsPath: path.join(agentRoot, "data", "contacts.csv"),
    fixturePath: path.join(agentRoot, "test", "replay-fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "route-secret",
    port: 0,
    simDelayMs: 0,
    revealMs: 0,
    openRouterApiKey: "",
    grokCli: false,
    xaiApiKey: "",
    resendApiKey: "",
    smtpHost: "",
    stripeSecretKey: "",
    ...overrides,
  });
}

const down: LlmRunner = { complete: () => Promise.reject(new Error("timed out after 6000ms")) };

async function runAsk(text: string, options: { llm?: LlmRunner; reward_cents?: number; env?: Record<string, unknown> } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-route-"));
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const env = routeEnv(dir, options.env);
  const db = openDatabase(env.sqlitePath);
  const quest = createQuest(db, { text, place: "Toronto", time: "this week", reward_cents: options.reward_cents ?? 2000, currency: "CAD", dry_run: false }, Date.now());
  const started = Date.now();
  await runPipeline(db, quest.id, env, "route-secret", { scenario, play: false, grok: { complete: () => Promise.reject(new Error("off")) }, llm: options.llm ?? down });
  const done = mustGetQuest(db, quest.id);
  const events = listEvents(db, quest.id);
  const who = (json: string | null) => (json ? (JSON.parse(json) as Person).name : "");
  return { db, done, events, scout: who(done.scout_json), helper: who(done.helper_json), ms: Date.now() - started };
}

/** A stand-in model that scores by what each person's role (or what they can introduce) says. */
function fakeModel(keyword: RegExp, scoutWrong = false): LlmRunner {
  return {
    async complete({ prompt }) {
      const payload = JSON.parse(prompt.split("\n").at(-1) ?? "{}") as { people: { name: string; role: string; notes: string }[] };
      const scores = payload.people.map((person) => ({
        name: person.name,
        score: keyword.test(`${person.role} ${person.notes}`) ? 90 : 10,
        reason: "Fits the ask.",
      }));
      if (scoutWrong) for (const row of scores) if (row.name === "Rythm Panchal") row.score = 95;
      return JSON.stringify({ scores });
    },
  };
}

test("the default ask still goes Rayan, Rythm Panchal, Runbo Li when the model is down", async () => {
  const run = await runAsk("I want an intro to a CEO");
  assert.equal(run.scout, "Rythm Panchal");
  assert.equal(run.helper, "Runbo Li");
});

test("a design ask goes through Jimmy Chung to Sammy, the same route every time the model is down", async () => {
  for (let i = 0; i < 3; i++) {
    const run = await runAsk("I need a designer to look at my landing page");
    assert.equal(run.scout, "Jimmy Chung");
    assert.equal(run.helper, "Sammy");
    assert.equal(run.done.status, "NOMINATED");
  }
});

test("a video ask goes through Rythm to Nitya", async () => {
  const run = await runAsk("I need someone to film a short product video");
  assert.equal(run.scout, "Rythm Panchal");
  assert.equal(run.helper, "Nitya");
});

test("with a live model and no recorded preset, the route still follows the ask", async () => {
  const run = await runAsk("Find me an engineer who can review my backend", { llm: fakeModel(/engineer/i) });
  assert.equal(run.scout, "Jimmy Chung");
  assert.equal(run.helper, "Jack");
});

test("a Scout the model likes whose network does not fit passes the ask to the Scout who fits", async () => {
  const run = await runAsk("Find me an engineer who can review my backend", { llm: fakeModel(/engineer/i, true) });
  assert.equal(run.scout, "Jimmy Chung");
  assert.equal(run.helper, "Jack");
});

test("an ask nobody fits ends on nomatch: no invite, no accept, no payment", async () => {
  const stripeCalls: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    stripeCalls.push(String(url));
    return new Response("{}", { status: 500 });
  }) as typeof fetch;
  try {
    const run = await runAsk("I need a pastry chef for my wedding", { env: { stripeSecretKey: "sk_test_nomatch" } });
    assert.equal(run.done.status, "CANCELLED");
    assert.equal(run.done.step, "nomatch");
    assert.equal(run.done.helper_json, null);
    assert.equal(run.done.invite_token, null);
    const stages = run.events.map((event) => event.stage);
    assert.ok(stages.includes("nomatch"));
    for (const stage of ["invite", "accept", "delivery", "helpers", "scouts"]) assert.equal(stages.includes(stage), false, stage);
    const event = run.events.find((row) => row.stage === "nomatch");
    assert.equal(event?.summary, "Nobody one away yet.");
    assert.ok((event?.evidence as { closest?: { name?: string } }).closest?.name);
    assert.equal(stripeCalls.length, 0);
    assert.equal(run.db.prepare("SELECT COUNT(*) AS n FROM stripe_payments").get()?.n, 0);
    assert.ok(run.ms < 2000);
  } finally {
    globalThis.fetch = real;
  }
});

test("a live model that finds nobody ends on nomatch too, and a fitting ask is charged only after the match", async () => {
  const none = await runAsk("I need a pastry chef for my wedding", { llm: fakeModel(/baker|pastry/i) });
  assert.equal(none.done.step, "nomatch");

  const stripeCalls: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    stripeCalls.push(String(url));
    return new Response(JSON.stringify({ error: { message: "off" } }), { status: 500 });
  }) as typeof fetch;
  try {
    const run = await runAsk("I need a designer to look at my landing page", { env: { stripeSecretKey: "sk_test_match" } });
    assert.equal(run.done.status, "NOMINATED");
    assert.ok(stripeCalls.some((url) => url.endsWith("/payment_intents")));
  } finally {
    globalThis.fetch = real;
  }
});

test("a $30 ask gives the Helper $24 and carries the place and time to the invite", async () => {
  const run = await runAsk("I need a designer to look at my landing page", { reward_cents: 3000 });
  const invite = run.events.find((event) => event.stage === "invite")?.evidence as { split: { helper_cents: number; scout_cents: number }; place: string; time: string };
  assert.equal(invite.split.helper_cents, 2400);
  assert.equal(invite.split.scout_cents, 600);
  assert.equal(invite.place, "Toronto");
  assert.equal(invite.time, "this week");
});

test("typed asks with the model down still find a fit from roles, or say nobody fits", async () => {
  const engineer = await runAsk("Can anyone introduce me to a software engineer for a code review?");
  assert.equal(engineer.helper, "Jack");
  const investor = await runAsk("I want to meet an angel investor");
  assert.equal(investor.helper, "Jay");
  const nobody = await runAsk("Looking for a plumber to fix a leak");
  assert.equal(nobody.done.step, "nomatch");
});

test("the camera operator ask the smoke tests send reaches Nitya through Rythm without a preset", async () => {
  const run = await runAsk("Need a camera operator for Saturday");
  assert.equal(run.scout, "Rythm Panchal");
  assert.equal(run.helper, "Nitya");
});

test("the recorded CEO scores never decide an unrelated ask when the model is down", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-route-"));
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  // The shipped discovery fixture records the CEO ask. Pointing the run at it must not pull the camera ask to Runbo.
  const env = routeEnv(dir, { fixturePath: path.join(agentRoot, "fixtures", "discovery.json") });
  const db = openDatabase(env.sqlitePath);
  const quest = createQuest(db, { text: "Need a camera operator for Saturday", place: "Toronto", time: "saturday", reward_cents: 2000, currency: "CAD", dry_run: false }, Date.now());
  await runPipeline(db, quest.id, env, "route-secret", { scenario, play: false, grok: { complete: () => Promise.reject(new Error("off")) }, llm: down });
  assert.equal((JSON.parse(mustGetQuest(db, quest.id).helper_json ?? "{}") as Person).name, "Nitya");
});

function inviteLines(run: { events: ReturnType<typeof listEvents> }) {
  const invite = run.events.find((event) => event.stage === "invite");
  const evidence = invite?.evidence as { vouch?: string };
  const accept = run.events.find((event) => event.stage === "accept");
  return { vouch: evidence.vouch ?? "", accept: accept?.summary ?? "" };
}

test("with the model down, a route off the scenario's own never carries Rythm's or Runbo's lines", async () => {
  for (const ask of ["I need a designer to look at my landing page", "I need someone to edit a video"]) {
    const run = await runAsk(ask);
    assert.notEqual(run.helper, "Runbo Li");
    const { vouch } = inviteLines(run);
    assert.ok(vouch.startsWith(`${run.scout}:`), vouch);
    assert.ok(vouch.includes(run.helper), vouch);
    assert.equal(/Runbo/.test(vouch), false, vouch);
    if (run.scout !== "Rythm Panchal") assert.equal(/Rythm/.test(vouch), false, vouch);
  }
});

test("the CEO route keeps the scenario's own written lines", async () => {
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const run = await runAsk("I want an intro to a CEO");
  assert.equal(inviteLines(run).vouch, scenario.script.vouch);
});
