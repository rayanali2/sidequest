import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createQuest, listEvents, mustGetQuest, openDatabase } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { agentRoot } from "../src/paths.js";
import { runPipeline } from "../src/pipeline.js";
import { resetDemo } from "../src/reset.js";
import { loadScenario } from "../src/scenario.js";
import { createApp } from "../src/server.js";
import type { LlmRunner } from "../src/llm.js";
import type { Person } from "../src/types.js";

const VOUCH = "Priya built the robot arm I told you about. She is the one to ask.";

function meetEnv(dir: string, overrides: Record<string, unknown> = {}) {
  return loadEnv({
    sqlitePath: path.join(dir, "meet.sqlite"),
    contactsPath: path.join(agentRoot, "data", "contacts.csv"),
    fixturePath: path.join(agentRoot, "test", "replay-fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "meet-secret",
    port: 0,
    simDelayMs: 100,
    simCheckinMs: 100,
    simOpenGraceMs: 100,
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

async function withApp<T>(overrides: Record<string, unknown>, fn: (ctx: { base: string; db: ReturnType<typeof openDatabase>; env: ReturnType<typeof meetEnv> }) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-meet-"));
  const env = meetEnv(dir, overrides);
  const db = openDatabase(env.sqlitePath);
  const server = createApp(db, env, loadScenario(path.join(agentRoot, "demo", "scenario.json")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    return await fn({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, db, env });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

async function addPerson(base: string, body: Record<string, unknown>) {
  return fetch(`${base}/users/user_jimmy/contacts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{ name: "Priya Raman", role: "robotics founder", tags: ["in-room"], vouch: VOUCH, ...body }]),
  });
}

async function runAsk(ctx: { db: ReturnType<typeof openDatabase>; env: ReturnType<typeof meetEnv> }, text: string, llm: LlmRunner = down, play = false) {
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const quest = createQuest(ctx.db, { text, place: "Toronto", time: "this week", reward_cents: 2000, currency: "CAD", dry_run: false }, Date.now());
  await runPipeline(ctx.db, quest.id, ctx.env, "meet-secret", { scenario, play, waitForCast: false, grok: { complete: () => Promise.reject(new Error("off")) }, llm });
  return { quest: mustGetQuest(ctx.db, quest.id), events: listEvents(ctx.db, quest.id) };
}

test("a person added in the room is routed to by an ask that repeats their role, with no model", async () => {
  await withApp({}, async (ctx) => {
    const added = await addPerson(ctx.base, {});
    assert.equal(added.status, 200);
    assert.equal(((await added.json()) as { added: number }).added, 1);

    const run = await runAsk(ctx, "I need a robotics founder to look at my prototype");
    assert.equal((JSON.parse(run.quest.scout_json ?? "{}") as Person).name, "Jimmy Chung");
    assert.equal((JSON.parse(run.quest.helper_json ?? "{}") as Person).name, "Priya Raman");
    assert.equal(run.quest.status, "NOMINATED");

    const invite = run.events.find((event) => event.stage === "invite")?.evidence as Record<string, unknown>;
    assert.equal(invite.vouch, `Jimmy Chung: ${VOUCH}`);
    assert.equal(invite.vouch_by, "scout");
    assert.equal(invite.mode, "human");
    assert.match(String(invite.message), /^Priya,/);
  });
});

test("the typed vouch is never replaced by a model's, and the note to the person is still drafted", async () => {
  await withApp({}, async (ctx) => {
    await addPerson(ctx.base, {});
    const prompts: string[] = [];
    const model: LlmRunner = {
      async complete({ purpose, prompt }) {
        prompts.push(purpose);
        if (purpose === "draft") return JSON.stringify({ vouch: "A model wrote this vouch.", accept: "Yes.", message: "Priya, Rayan asks about a prototype for $20.00." });
        const payload = JSON.parse(prompt.split("\n").at(-1) ?? "{}") as { people?: { name: string }[] };
        return JSON.stringify({ scores: (payload.people ?? []).map((person) => ({ name: person.name, score: /Priya|Jimmy/.test(person.name) ? 90 : 10, reason: "Fits." })) });
      },
    };
    const run = await runAsk(ctx, "I need a robotics founder to look at my prototype", model);
    assert.ok(prompts.includes("draft"));
    const invite = run.events.find((event) => event.stage === "invite")?.evidence as Record<string, unknown>;
    assert.equal(invite.vouch, `Jimmy Chung: ${VOUCH}`);
    assert.equal(invite.message, "Priya, Rayan asks about a prototype for $20.00.");
    assert.doesNotMatch(JSON.stringify(run.events), /A model wrote this vouch/);
  });
});

test("nobody answers for a person in the room: no stand-in accepts, and a phone's yes then the PIN completes it", async () => {
  await withApp({}, async (ctx) => {
    await addPerson(ctx.base, {});
    const run = await runAsk(ctx, "I need a robotics founder to look at my prototype", down, true);
    assert.equal(run.quest.status, "NOMINATED");
    // Well past the stand-in's window and its grace.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const waiting = mustGetQuest(ctx.db, run.quest.id);
    assert.equal(waiting.status, "NOMINATED");
    const stand = listEvents(ctx.db, run.quest.id).filter((event) => event.stage === "accept" && (event.evidence as { actor?: string }).actor === "model");
    assert.equal(stand.length, 0);

    const accept = await fetch(`${ctx.base}/invite/${waiting.invite_token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
    assert.equal(accept.status, 200);
    assert.equal(((await accept.json()) as { takeover: boolean }).takeover, true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(mustGetQuest(ctx.db, run.quest.id).status, "ACCEPTED");

    const checkin = await fetch(`${ctx.base}/invite/${waiting.invite_token}/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ pin: waiting.pin }),
    });
    assert.equal(checkin.status, 200);
    assert.equal(mustGetQuest(ctx.db, run.quest.id).status, "COMPLETED");
    const stages = listEvents(ctx.db, run.quest.id).map((event) => event.stage);
    assert.ok(stages.includes("reward"));
  });
});

test("a preset person still gets the stand-in, so only people in the room change the run", async () => {
  await withApp({}, async (ctx) => {
    const run = await runAsk(ctx, "I need a designer to look at my landing page", down, true);
    assert.equal((JSON.parse(run.quest.helper_json ?? "{}") as Person).name, "Sammy");
    const invite = run.events.find((event) => event.stage === "invite")?.evidence as Record<string, unknown>;
    assert.equal(invite.mode, "simulated");
    assert.equal(invite.vouch_by, undefined);
    await new Promise((resolve) => setTimeout(resolve, 900));
    const events = listEvents(ctx.db, run.quest.id);
    assert.ok(events.some((event) => event.stage === "accept" && (event.evidence as { actor?: string }).actor === "model"));
  });
});

test("a vouch longer than 280 characters is refused, and line breaks fold into one line", async () => {
  await withApp({}, async (ctx) => {
    const long = await addPerson(ctx.base, { vouch: "x".repeat(281) });
    assert.equal(long.status, 400);
    assert.match(((await long.json()) as { error: string }).error, /280/);
    const exact = await addPerson(ctx.base, { name: "Exact", vouch: "y".repeat(280) });
    assert.equal(exact.status, 200);
    const folded = await addPerson(ctx.base, { name: "Folded", vouch: "  one\n\ntwo   three " });
    assert.equal(folded.status, 200);
    const listed = (await (await fetch(`${ctx.base}/in-room`)).json()) as { people: { name: string; vouch: string }[] };
    assert.equal(listed.people.find((person) => person.name === "Folded")?.vouch, "one two three");
    assert.equal(listed.people.find((person) => person.name === "Exact")?.vouch.length, 280);
  });
});

test("the people in the room can be listed and removed one by one, and reset takes them all out", async () => {
  await withApp({}, async (ctx) => {
    await addPerson(ctx.base, {});
    await addPerson(ctx.base, { name: "Second Guest", role: "dentist" });
    const listed = (await (await fetch(`${ctx.base}/in-room`)).json()) as { people: { id: string; name: string; scout_name: string }[]; scouts: { id: string; name: string }[] };
    assert.deepEqual(listed.people.map((person) => person.name).sort(), ["Priya Raman", "Second Guest"]);
    assert.ok(listed.people.every((person) => person.scout_name === "Jimmy Chung"));
    assert.ok(listed.scouts.some((scout) => scout.name === "Jimmy Chung"));
    assert.ok(listed.scouts.some((scout) => scout.name === "Rythm Panchal"));

    const first = listed.people.find((person) => person.name === "Second Guest");
    const removed = await fetch(`${ctx.base}/users/user_jimmy/contacts/${first?.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.equal((await fetch(`${ctx.base}/users/user_jimmy/contacts/${first?.id}`, { method: "DELETE" })).status, 404);
    assert.equal((await fetch(`${ctx.base}/users/user_rythm/contacts/${listed.people[0].id}`, { method: "DELETE" })).status, 404, "another Scout's book is not touched");

    const counts = resetDemo(ctx.db, ctx.env);
    assert.equal(counts.in_room, 1);
    const after = (await (await fetch(`${ctx.base}/in-room`)).json()) as { people: unknown[] };
    assert.equal(after.people.length, 0);
    const presets = (await (await fetch(`${ctx.base}/users/user_jimmy/contacts`)).json()) as { contacts: { name: string }[] };
    assert.deepEqual(presets.contacts.map((contact) => contact.name).sort(), ["Jack", "Sammy"]);
  });
});

test("after a reset the person is gone and the preset asks route as they did", async () => {
  await withApp({}, async (ctx) => {
    await addPerson(ctx.base, { name: "Wes", role: "welder", vouch: "Wes welds anything." });
    const during = await runAsk(ctx, "I need a welder for my gate");
    assert.equal((JSON.parse(during.quest.helper_json ?? "{}") as Person).name, "Wes");
    resetDemo(ctx.db, ctx.env);
    const welder = await runAsk(ctx, "I need a welder for my gate");
    assert.equal(welder.quest.step, "nomatch");
    const routes: [string, string, string][] = [
      ["I want an intro to a CEO", "Rythm Panchal", "Runbo Li"],
      ["I need a designer to look at my landing page", "Jimmy Chung", "Sammy"],
    ];
    for (const [ask, scout, helper] of routes) {
      const run = await runAsk(ctx, ask);
      assert.equal((JSON.parse(run.quest.scout_json ?? "{}") as Person).name, scout);
      assert.equal((JSON.parse(run.quest.helper_json ?? "{}") as Person).name, helper);
    }
  });
});
