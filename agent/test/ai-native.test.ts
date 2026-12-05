import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createQuest, listEvents, mustGetQuest, openDatabase, patchQuest, transition } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import type { LlmRequest, LlmRunner } from "../src/llm.js";
import { callMetrics } from "../src/metrics.js";
import { fallbackOutcome, summarizeOutcome } from "../src/outcome.js";
import { agentRoot } from "../src/paths.js";
import { runPipeline } from "../src/pipeline.js";
import { loadScenario } from "../src/scenario.js";
import { observed, recordCall, summarizeCalls } from "../src/telemetry.js";
import { clearVoiceCache, speak } from "../src/voice.js";

function freshDb() {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-ai-"));
  const sqlitePath = path.join(dir, "ai.sqlite");
  const env = loadEnv({
    sqlitePath,
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "ai-secret",
    xDmAccessToken: "",
    xaiApiKey: "",
    revealMs: 0,
    stageTimeoutMs: 500,
    elevenLabsApiKey: "",
  });
  return { db: openDatabase(sqlitePath), env };
}

const noGrok = { run: () => Promise.reject(new Error("no grok in tests")) } as never;

test("call summaries count live and recorded calls and measure latency on live ones only", () => {
  const { db } = freshDb();
  for (const ms of [100, 200, 300, 400]) recordCall(db, { quest_id: "q", kind: "model", name: "openrouter.rank", model: "m", ms, ok: true, live: true });
  recordCall(db, { quest_id: "q", kind: "model", name: "openrouter.rank", model: "m", ms: 7000, ok: false, live: false, error: "timed out" });
  const [row] = summarizeCalls(db);
  assert.equal(row.count, 5);
  assert.equal(row.live, 4);
  assert.equal(row.recorded, 1);
  assert.equal(row.errors, 1);
  assert.equal(row.p50_ms, 200);
  assert.equal(row.mean_ms, 250);
  assert.equal(row.max_ms, 400);
  const totals = callMetrics(db).totals;
  assert.equal(totals.model_calls, 5);
  assert.equal(totals.live_share, 0.8);
});

test("observed returns the live value with its time, or the recording and says it was not live", async () => {
  const { db, env } = freshDb();
  const probe = { id: "rank", kind: "model" as const, tool: "openrouter", name: "openrouter.rank", model: "m" };
  const ok = await observed(db, env, "q", probe, async () => "live", () => "recorded");
  assert.equal(ok.value, "live");
  assert.equal(ok.act.live, true);
  const bad = await observed(db, env, "q", probe, () => Promise.reject(new Error("boom")), () => "recorded");
  assert.equal(bad.value, "recorded");
  assert.equal(bad.act.live, false);
  assert.equal(summarizeCalls(db)[0].errors, 1);
});

test("the voice proxy needs a key, keeps it out of everything it returns, and falls back to null on any failure", async () => {
  clearVoiceCache();
  const { db, env } = freshDb();
  assert.equal(await speak(db, env, "q", "Asking Runbo."), null);
  const keyed = { ...env, elevenLabsApiKey: "xi-secret-key" };
  let calls = 0;
  const audio = Buffer.from("mp3-bytes");
  const ok = (async (url: unknown, init?: RequestInit) => {
    calls += 1;
    assert.match(String(url), /text-to-speech\/21m00Tcm4TlvDq8ikWAM/);
    assert.equal((init?.headers as Record<string, string>)["xi-api-key"], "xi-secret-key");
    assert.equal(JSON.parse(String(init?.body)).text, "Asking Runbo.");
    return new Response(audio, { status: 200 });
  }) as typeof fetch;
  assert.deepEqual(await speak(db, keyed, "q", "Asking   Runbo.", ok), audio);
  assert.deepEqual(await speak(db, keyed, "q", "Asking Runbo.", ok), audio);
  assert.equal(calls, 1, "the second ask for the same line comes from the cache");
  const down = (async () => new Response("no", { status: 401 })) as typeof fetch;
  assert.equal(await speak(db, keyed, "q", "Another line.", down), null);
  const failed = callMetrics(db).by_name.find((row) => row.name === "elevenlabs.speech");
  assert.equal(failed?.errors, 1);
  assert.equal(JSON.stringify(callMetrics(db)).includes("xi-secret-key"), false);
  const any = (async () => new Response(audio, { status: 200 })) as typeof fetch;
  assert.equal((await speak(db, keyed, "q", "x".repeat(400), any))?.length, audio.length, "an over-long line is trimmed, not refused");
});

function completedQuest(db: ReturnType<typeof openDatabase>) {
  const quest = createQuest(db, { text: "intro to a CEO", place: "Toronto", time: "this week", reward_cents: 2000, currency: "CAD", dry_run: false }, Date.now());
  patchQuest(
    db,
    quest.id,
    {
      scout_json: JSON.stringify({ name: "Rythm Panchal" }),
      helper_json: JSON.stringify({ name: "Runbo Li" }),
      step: "completed",
    },
    Date.now(),
  );
  for (const status of ["SCOUTING", "NOMINATED", "ACCEPTED", "CHECKED_IN", "COMPLETED"] as const) transition(db, quest.id, status, Date.now());
  return quest.id;
}

test("the outcome sentence comes from the model once, and from a template when the model is down", async () => {
  const { db, env } = freshDb();
  const id = completedQuest(db);
  const prompts: LlmRequest[] = [];
  const llm: LlmRunner = {
    complete: async (request) => {
      prompts.push(request);
      return JSON.stringify({ summary: "Rythm Panchal got Rayan to Runbo Li, and the CAD 20 split paid Runbo 16 and Rythm 4." });
    },
  };
  await summarizeOutcome(db, env, id, llm);
  await summarizeOutcome(db, env, id, llm);
  const summaries = listEvents(db, id).filter((event) => event.stage === "summary");
  assert.equal(summaries.length, 1);
  assert.match(summaries[0].summary, /Rythm Panchal got Rayan/);
  assert.equal((summaries[0].evidence as { acts: { live: boolean }[] }).acts[0].live, true);
  assert.equal(prompts.length, 1);

  const second = completedQuest(db);
  await summarizeOutcome(db, env, second, { complete: () => Promise.reject(new Error("down")) });
  const fallback = listEvents(db, second).find((event) => event.stage === "summary");
  assert.equal(fallback?.summary, fallbackOutcome({ requester: "the requester", scout: "Rythm Panchal", helper: "Runbo Li", helper_pay: "16.00 CAD", scout_pay: "4.00 CAD" }));
  assert.equal((fallback?.evidence as { acts: { live: boolean }[] }).acts[0].live, false);
});

test("a live run puts the model's ranking, drafted message and timings on the events", async () => {
  const { db, env } = freshDb();
  const base = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  // A requester who is not in the graph runs from the scenario file, which is where the Helper pool lives.
  const scenario = { ...base, requester: { name: "Nobody In The Graph" } };
  const quest = createQuest(db, { text: "I want an intro to a CEO", place: "Toronto", time: "this week", reward_cents: 2000, currency: "CAD", dry_run: false }, Date.now());
  const llm: LlmRunner = {
    complete: async (request) => {
      if (request.purpose === "structure") return JSON.stringify({ summary: "An intro to a CEO.", skills_needed: [], constraints: [] });
      if (request.purpose === "rank") {
        const names = (JSON.parse(request.prompt.split("\n").at(-1) ?? "{}") as { people: { name: string }[] }).people.map((person) => person.name);
        return JSON.stringify({ scores: names.map((name, index) => ({ name, score: 90 - index * 30, reason: `${name} fits at rank ${index + 1}.` })) });
      }
      if (request.purpose === "draft") return JSON.stringify({ vouch: "I know Runbo.", accept: "Yes.", message: "Runbo, Rayan needs a CEO intro. CAD 20." });
      throw new Error("unexpected");
    },
  };
  await runPipeline(db, quest.id, env, "ai-secret", { scenario, llm, grok: noGrok, play: false, sleep: async () => {} });
  const events = listEvents(db, quest.id);
  const byStage = (stage: string) => events.find((event) => event.stage === stage)!.evidence as Record<string, unknown>;
  type Act = { id: string; live: boolean; model: string };
  assert.equal((byStage("structure").acts as Act[])[0].live, true);
  assert.equal((byStage("structure").heard as string), "I want an intro to a CEO");
  assert.equal((byStage("scouts").acts as Act[])[0].live, true);
  assert.match((byStage("scouts").acts as Act[])[0].model, /sonnet/);
  const helpers = byStage("helpers") as { ranked: { name: string; reason: string }[]; chosen: { name: string } };
  assert.equal(helpers.chosen.name, "Runbo Li");
  assert.deepEqual(helpers.ranked.map((person) => person.name), ["Runbo Li", "Nitya", "Jack", "Jay", "Sammy"]);
  assert.match(helpers.ranked[1].reason, /fits at rank 2/);
  assert.equal(byStage("invite").message, "Runbo, Rayan needs a CEO intro. CAD 20.");
  assert.equal(byStage("invite").vouch, "I know Runbo.");
  assert.deepEqual((byStage("invite").acts as Act[]).map((act) => act.id), ["draft", "channel"]);
  assert.equal(mustGetQuest(db, quest.id).status, "NOMINATED");
  const metrics = callMetrics(db);
  assert.equal(metrics.totals.model_calls, 4);
  assert.equal(metrics.by_name.find((row) => row.name === "openrouter.rank")?.count, 2);
});
