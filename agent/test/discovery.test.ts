import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createQuest, listEvents, mustGetQuest, openDatabase } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import type { GrokRequest } from "../src/grok-cli.js";
import type { LlmRequest } from "../src/llm.js";
import { agentRoot } from "../src/paths.js";
import { runPipeline } from "../src/pipeline.js";
import { loadScenario } from "../src/scenario.js";

/** unseeded: the requester is not in the graph, so the run uses the scenario's named Helper and Grok discovery. */
function setup(dir: string, unseeded = false) {
  const loaded = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  const scenario = unseeded ? { ...loaded, requester: { ...loaded.requester, name: "Nobody Seeded" } } : loaded;
  const env = loadEnv({
    sqlitePath: path.join(dir, "d.sqlite"),
    contactsPath: path.join(agentRoot, "data", "contacts.csv"),
    fixturePath: path.join(agentRoot, "test", "replay-fixture.json"),
    demoLogPath: path.join(dir, "demo.log"),
    inviteSecret: "disc-secret",
    port: 0,
    revealMs: 0,
    stageTimeoutMs: 6000,
    grokTimeoutMs: 25000,
    openRouterApiKey: "",
    grokCli: false,
    xaiApiKey: "",
  });
  const db = openDatabase(env.sqlitePath);
  const quest = createQuest(
    db,
    { text: scenario.ask.text, place: scenario.ask.place, time: scenario.ask.time, reward_cents: 2000, currency: "CAD", dry_run: false },
    Date.now(),
  );
  return { scenario, env, db, quest };
}

const llm = {
  async complete(request: LlmRequest): Promise<string> {
    if (request.purpose === "structure") return JSON.stringify({ summary: "Intro to a CEO", skills_needed: [], constraints: [] });
    if (request.purpose === "draft") return JSON.stringify({ vouch: "live vouch", accept: "live accept" });
    return JSON.stringify({ scores: [] });
  },
};

const reply = {
  candidates: [
    { name: "Sam Rivera", role: "Producer", company: "Northwind Labs", profile_url: "https://x.test/sam", notes: "n", source_url: "https://x.test/sam", x_handle: "sam" },
  ],
  summary: "Sofia Reyes is CEO of Northwind Labs.",
  source_url: "https://x.test/sofia",
};

for (const unseeded of [false, true]) {
  test(`a slow Grok lookup runs on its own budget and does not hold up the run (${unseeded ? "scenario Helper" : "graph"})`, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "sq-disc-"));
    const { scenario, env, db, quest } = setup(dir, unseeded);
    const requests: GrokRequest[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const grok = {
      async complete(request: GrokRequest): Promise<unknown> {
        requests.push(request);
        await gate;
        return reply;
      },
    };
    await runPipeline(db, quest.id, env, "disc-secret", { scenario, grok, llm, play: false });

    // The whole run finished while Grok was still working.
    assert.equal(mustGetQuest(db, quest.id).status, "NOMINATED");
    const early = listEvents(db, quest.id).map((event) => event.stage);
    assert.ok(early.includes("invite"));
    assert.equal(early.includes("discover"), false);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].timeoutMs, 25000);
    const invite = listEvents(db, quest.id).find((event) => event.stage === "invite");
    assert.equal((invite?.evidence as { vouch?: string }).vouch, "live vouch");

    release();
    for (let i = 0; i < 50 && !listEvents(db, quest.id).some((event) => event.stage === "discover"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const discover = listEvents(db, quest.id).find((event) => event.stage === "discover");
    assert.match(discover?.summary ?? "", unseeded ? /1 candidate/ : /Public profile for Sofia Reyes: Sofia Reyes is CEO/);
    if (unseeded) assert.equal(JSON.parse(mustGetQuest(db, quest.id).candidates_json ?? "[]")[0].name, "Sam Rivera");
    const log = readFileSync(path.join(dir, "demo.log"), "utf8");
    assert.equal(log.includes("fallback"), false);
    assert.match(log, /live stage=discover ms=\d+/);
    assert.match(log, /live stage=draft ms=\d+/);
  });
}

test("a Grok failure still falls back to the recording and says so only in the log", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-disc-"));
  const { scenario, env, db, quest } = setup(dir);
  const grok = { complete: () => Promise.reject(new Error("grok exited 1: not logged in")) };
  await runPipeline(db, quest.id, env, "disc-secret", { scenario, grok, llm, play: false });
  for (let i = 0; i < 50 && !listEvents(db, quest.id).some((event) => event.stage === "discover"); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(listEvents(db, quest.id).some((event) => event.stage === "discover"));
  const log = readFileSync(path.join(dir, "demo.log"), "utf8");
  assert.match(log, /fallback stage=discover reason=grok exited 1: not logged in/);
});
