import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { agentRoot } from "../src/paths.js";

/**
 * Boots the real agent process, then plays a phone against its HTTP endpoints.
 * Nothing here needs a key or the network: the live stages fall back to the recording,
 * and delivery only logs. Each run uses its own port and its own SQLite file.
 */

interface Booted {
  base: string;
  stop: () => Promise<void>;
  output: () => string;
}

const booted: Booted[] = [];
const dirs: string[] = [];

after(async () => {
  for (const agent of booted) await agent.stop();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function boot(overrides: Record<string, string>): Promise<Booted> {
  const dir = mkdtempSync(path.join(tmpdir(), "oneaway-e2e-"));
  dirs.push(dir);
  const port = await freePort();
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", "src/index.ts", "serve"], {
    cwd: agentRoot,
    env: {
      ...process.env,
      // Empty values win over agent/.env, so a developer's keys never reach this test.
      OPENROUTER_API_KEY: "",
      XAI_API_KEY: "",
      GROK_CLI: "0",
      OCTOPARSE_ENABLED: "0",
      RESEND_API_KEY: "",
      SMTP_HOST: "",
      TWILIO_ACCOUNT_SID: "",
      TWILIO_AUTH_TOKEN: "",
      X_DM_ACCESS_TOKEN: "",
      PORT: String(port),
      PUBLIC_BASE_URL: `http://127.0.0.1:${port}`,
      SQLITE_PATH: path.join(dir, "e2e.sqlite"),
      DEMO_LOG_PATH: path.join(dir, "demo.log"),
      INVITE_SECRET: "e2e-secret",
      REVEAL_MS: "0",
      STAGE_TIMEOUT_MS: "500",
      SIM_DELAY_MS: "600",
      SIM_CHECKIN_MS: "600",
      DEMO_MODE: "simulated",
      HUMAN_TIMEOUT_MS: "1800000",
      ...overrides,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout?.on("data", (chunk: Buffer) => (log += chunk.toString("utf8")));
  child.stderr?.on("data", (chunk: Buffer) => (log += chunk.toString("utf8")));
  const base = `http://127.0.0.1:${port}`;
  const agent: Booted = {
    base,
    output: () => log,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 2000).unref();
      }),
  };
  booted.push(agent);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`agent exited early:\n${log}`);
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return agent;
    } catch {
      /* not listening yet */
    }
    await sleep(100);
  }
  throw new Error(`agent did not start:\n${log}`);
}

interface Resource {
  id: string;
  status: string;
  waiting: string | null;
  invite_url: string | null;
  pin: string | null;
  scout: { name: string } | null;
  helper: { name: string; company: string } | null;
  ledger: { party: string; amount_cents: number; simulated: boolean }[];
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function startRun(agent: Booted): Promise<string> {
  const response = await fetch(`${agent.base}/quests/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "I want an intro to a CEO", place: "Toronto", time: "this week", reward: 20, currency: "CAD" }),
  });
  assert.equal(response.status, 202);
  return (await json<{ id: string }>(response)).id;
}

async function getQuest(agent: Booted, id: string): Promise<Resource> {
  const response = await fetch(`${agent.base}/quests/${id}`);
  assert.equal(response.status, 200);
  return json<Resource>(response);
}

async function waitFor(agent: Booted, id: string, label: string, done: (quest: Resource) => boolean, ms = 15_000): Promise<Resource> {
  const until = Date.now() + ms;
  let last: Resource | null = null;
  while (Date.now() < until) {
    last = await getQuest(agent, id);
    if (done(last)) return last;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${label}; last status ${last?.status}\n${agent.output().slice(-1500)}`);
}

interface Frame {
  id: string;
  event: string;
  data: { stage?: string; evidence?: Record<string, unknown>; status?: string };
}

/** Reads the SSE stream until the end frame, or until `stopAfter` frames when set. */
async function readStream(
  agent: Booted,
  id: string,
  options: { lastEventId?: string; stopAfter?: number } = {},
): Promise<{ frames: Frame[]; ended: boolean }> {
  const controller = new AbortController();
  const response = await fetch(`${agent.base}/quests/${id}/events`, {
    headers: options.lastEventId ? { "Last-Event-ID": options.lastEventId } : {},
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const frames: Frame[] = [];
  const decoder = new TextDecoder();
  const reader = response.body!.getReader();
  let buffer = "";
  let ended = false;
  const deadline = setTimeout(() => controller.abort(), 20_000);
  try {
    while (!ended) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const raw = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        let eventId = "";
        let event = "message";
        let data = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith("id:")) eventId = line.slice(3).trim();
          else if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        if (!data) continue;
        frames.push({ id: eventId, event, data: JSON.parse(data) as Frame["data"] });
        if (event === "end") ended = true;
        if (options.stopAfter && frames.length >= options.stopAfter) {
          controller.abort();
          return { frames, ended };
        }
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(deadline);
  }
  return { frames, ended };
}

function stages(frames: Frame[]): string[] {
  return frames.filter((frame) => frame.event === "step").map((frame) => frame.data.stage ?? "");
}

function assertSplit(quest: Resource): void {
  assert.equal(quest.status, "COMPLETED");
  const byParty = Object.fromEntries(quest.ledger.map((row) => [row.party, row.amount_cents]));
  assert.deepEqual(byParty, { helper: 1600, scout: 400 });
  assert.equal(quest.ledger.every((row) => row.simulated), true);
}

test("simulated mode: the AI stand-ins accept and check in, and the quest completes with an 80/20 split", async () => {
  const agent = await boot({ DEMO_MODE: "simulated" });
  const health = await json<{ ok: boolean; mode: string }>(await fetch(`${agent.base}/health`));
  assert.deepEqual(health, { ok: true, mode: "simulated", voice: false });

  const id = await startRun(agent);
  const done = await waitFor(agent, id, "COMPLETED", (quest) => quest.status === "COMPLETED");
  assertSplit(done);
  assert.equal(done.scout?.name, "Liam Patel");
  assert.equal(done.helper?.name, "Sofia Reyes");
  assert.equal(done.helper?.company, "Northwind Labs");

  const { frames, ended } = await readStream(agent, id);
  assert.equal(ended, true);
  assert.deepEqual(stages(frames).filter((stage) => stage !== "discover" && stage !== "notify" && stage !== "delivery"), [
    "structure",
    "scouts",
    "helpers",
    "invite",
    "accept",
    "checkin",
    "reward",
    "summary",
  ]);
  const accept = frames.find((frame) => frame.data.stage === "accept");
  assert.equal(accept?.data.evidence?.actor, "model");
  assert.equal(accept?.data.evidence?.simulated, true);
  const invite = frames.find((frame) => frame.data.stage === "invite");
  assert.equal(invite?.data.evidence?.mode, "simulated");

  // Every hop says which tool acted. With no key they are recorded, and they say so.
  type Act = { id: string; tool: string; live: boolean; ms: number };
  const actsOf = (stage: string) => (frames.find((frame) => frame.data.stage === stage)?.data.evidence?.acts ?? []) as Act[];
  assert.deepEqual(actsOf("structure").map((act) => act.id), ["understand"]);
  assert.deepEqual(actsOf("scouts").map((act) => act.id), ["rank"]);
  assert.deepEqual(actsOf("helpers").map((act) => act.id), ["rank"]);
  assert.deepEqual(actsOf("invite").map((act) => act.id), ["draft", "channel"]);
  assert.deepEqual(actsOf("summary").map((act) => act.id), ["summary"]);
  assert.equal(actsOf("scouts")[0].live, false);
  // The Helper is ranked against the rest of the Scout's contacts, so the pick is a real choice.
  const ranked = frames.find((frame) => frame.data.stage === "helpers")?.data.evidence?.ranked as { name: string; reason: string }[];
  assert.equal(ranked[0].name, "Sofia Reyes");
  assert.ok(ranked.length >= 3);
  assert.ok(ranked.every((person) => person.reason.length > 0));
  // The drafted Helper message and the vouch reach the invite as text.
  assert.equal(typeof invite?.data.evidence?.message, "string");
  assert.equal(typeof invite?.data.evidence?.vouch, "string");

  // The summary ends the stream, ahead of the end frame, and /metrics counts every call.
  const summaryAt = frames.findIndex((frame) => frame.data.stage === "summary");
  assert.equal(frames[summaryAt + 1]?.event, "end");
  const metrics = await json<{ runs: { model_calls: number }[]; calls: { by_name: { name: string; count: number }[]; totals: { model_calls: number } } }>(
    await fetch(`${agent.base}/metrics`),
  );
  assert.ok(metrics.calls.totals.model_calls >= 5);
  assert.ok(metrics.calls.by_name.some((row) => row.name === "openrouter.rank" && row.count >= 2));
  assert.ok(metrics.runs[0].model_calls >= 5);
});

test("simulated mode: a phone that opens the link and taps yes takes over the Helper and checks in with the PIN", async () => {
  const agent = await boot({ DEMO_MODE: "simulated", SIM_DELAY_MS: "400", SIM_CHECKIN_MS: "400", SIM_OPEN_GRACE_MS: "6000" });
  const id = await startRun(agent);
  const nominated = await waitFor(agent, id, "an invite", (quest) => quest.status === "NOMINATED" && Boolean(quest.invite_url));
  const token = nominated.invite_url!.split("/").at(-1)!;

  // The phone has the page open. The plain window (400 ms) passes, and the stand-in still holds back.
  const opened = await fetch(`${agent.base}/invite/${token}/open`, { method: "POST" });
  assert.equal(opened.status, 204);
  await sleep(1500);
  assert.equal((await getQuest(agent, id)).status, "NOMINATED", "a stand-in overtook a person who had the link open");

  const accepted = await fetch(`${agent.base}/invite/${token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
  assert.equal(accepted.status, 200);
  assert.equal((await json<{ takeover: boolean }>(accepted)).takeover, true);
  // The same phone retrying after a lost answer is told the same thing.
  const retry = await fetch(`${agent.base}/invite/${token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
  assert.equal(retry.status, 409);
  assert.equal((await json<{ takeover: boolean }>(retry)).takeover, true);

  // No stand-in checks in for them: the quest waits for the PIN.
  await sleep(2500);
  const locked = await getQuest(agent, id);
  assert.equal(locked.status, "ACCEPTED");
  assert.equal(locked.waiting, "checkin");
  assert.deepEqual(locked.ledger, []);

  const checkin = (pin: string) =>
    fetch(`${agent.base}/invite/${token}/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ pin }),
    });
  assert.equal((await checkin(locked.pin === "000000" ? "111111" : "000000")).status, 401);
  assert.equal((await checkin(locked.pin!)).status, 200);
  assertSplit(await waitFor(agent, id, "COMPLETED", (quest) => quest.status === "COMPLETED"));

  const { frames, ended } = await readStream(agent, id);
  assert.equal(ended, true);
  const accept = frames.find((frame) => frame.data.stage === "accept");
  assert.equal(accept?.data.evidence?.actor, "phone");
  assert.equal(accept?.data.evidence?.pin, locked.pin);
  assert.equal(frames.some((frame) => JSON.stringify(frame.data).includes('"actor":"model"')), false, "no stand-in may speak for the Helper");
  assert.deepEqual(stages(frames).filter((stage) => ["accept", "checkin", "reward"].includes(stage)), ["accept", "checkin", "reward"]);
});

test("simulated mode: a link that was only opened still falls to the stand-in once the grace window closes", async () => {
  const agent = await boot({ DEMO_MODE: "simulated", SIM_DELAY_MS: "300", SIM_CHECKIN_MS: "300", SIM_OPEN_GRACE_MS: "1200" });
  const id = await startRun(agent);
  const nominated = await waitFor(agent, id, "an invite", (quest) => quest.status === "NOMINATED" && Boolean(quest.invite_url));
  await fetch(`${agent.base}/invite/${nominated.invite_url!.split("/").at(-1)}/open`, { method: "POST" });
  assertSplit(await waitFor(agent, id, "COMPLETED", (quest) => quest.status === "COMPLETED", 20_000));
  const { frames } = await readStream(agent, id);
  assert.equal(frames.find((frame) => frame.data.stage === "accept")?.data.evidence?.actor, "model");
});

test("a dictated ask with filler, a time and a reward becomes a clean quest", async () => {
  const agent = await boot({ DEMO_MODE: "simulated" });
  const response = await fetch(`${agent.base}/quests/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Um, so I need an intro to a CEO tomorrow afternoon, I'll pay thirty dollars, thanks" }),
  });
  assert.equal(response.status, 202);
  const { id } = await json<{ id: string }>(response);
  const quest = await waitFor(agent, id, "an invite", (row) => Boolean(row.invite_url));
  assert.equal((quest as unknown as { ask: { text: string; time: string } }).ask.time, "tomorrow afternoon");
  assert.equal((quest as unknown as { reward: { total_cents: number } }).reward.total_cents, 3000);
  assert.equal((quest as unknown as { ask: { text: string } }).ask.text.startsWith("Um"), false);
  const { frames } = await readStream(agent, id, { stopAfter: 1 });
  const evidence = frames[0].data.evidence as { heard: string; ask: { reward_cents: number; place: string } };
  assert.match(evidence.heard, /^Um, so/);
  assert.equal(evidence.ask.reward_cents, 3000);
  assert.equal(evidence.ask.place, "Toronto");
});

test("an event stream that drops resumes from Last-Event-ID without losing or repeating events", async () => {
  const agent = await boot({ DEMO_MODE: "simulated" });
  const id = await startRun(agent);
  await waitFor(agent, id, "COMPLETED", (quest) => quest.status === "COMPLETED");

  const everything = await readStream(agent, id);
  const steps = everything.frames.filter((frame) => frame.event === "step");
  assert.ok(steps.length >= 6);

  // The connection drops after three events. The client reconnects with the last id it saw.
  const first = await readStream(agent, id, { stopAfter: 3 });
  assert.equal(first.frames.length, 3);
  const resumed = await readStream(agent, id, { lastEventId: first.frames[2].id });
  assert.equal(resumed.ended, true);
  const stitched = [...first.frames, ...resumed.frames.filter((frame) => frame.event === "step")];
  assert.deepEqual(
    stitched.map((frame) => frame.id),
    steps.map((frame) => frame.id),
  );
});

test("human mode: nothing accepts or checks in until a phone does, then the quest completes with the same split", async () => {
  const agent = await boot({ DEMO_MODE: "human", SIM_DELAY_MS: "300", SIM_CHECKIN_MS: "300" });
  const health = await json<{ mode: string }>(await fetch(`${agent.base}/health`));
  assert.equal(health.mode, "human");

  const id = await startRun(agent);
  const nominated = await waitFor(agent, id, "an invite", (quest) => quest.status === "NOMINATED" && Boolean(quest.invite_url));
  assert.equal(nominated.waiting, "accept");
  assert.equal(nominated.helper?.name, "Sofia Reyes");

  // Long enough that a stand-in would have accepted ten times over.
  await sleep(3000);
  const waiting = await getQuest(agent, id);
  assert.equal(waiting.status, "NOMINATED", "no stand-in may accept in human mode");

  // The phone opens the link, then taps accept. This is the same call the web proxy makes.
  const token = nominated.invite_url!.split("/").at(-1)!;
  const page = await fetch(`${agent.base}/invite/${token}`);
  assert.equal(page.status, 200);
  const accepted = await fetch(`${agent.base}/invite/${token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
  assert.equal(accepted.status, 200);
  assert.equal((await json<Resource>(accepted)).status, "ACCEPTED");
  const second = await fetch(`${agent.base}/invite/${token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
  assert.equal(second.status, 409);

  await sleep(3000);
  const locked = await getQuest(agent, id);
  assert.equal(locked.status, "ACCEPTED", "no stand-in may check in in human mode");
  assert.equal(locked.waiting, "checkin");
  assert.deepEqual(locked.ledger, []);

  // A wrong PIN is refused. The right one, read out by the requester, completes the quest.
  const wrong = await fetch(`${agent.base}/invite/${token}/checkin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ pin: locked.pin === "000000" ? "111111" : "000000" }),
  });
  assert.equal(wrong.status, 401);
  assert.equal((await getQuest(agent, id)).status, "ACCEPTED");
  const checked = await fetch(`${agent.base}/invite/${token}/checkin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ pin: locked.pin }),
  });
  assert.equal(checked.status, 200);
  const done = await waitFor(agent, id, "COMPLETED", (quest) => quest.status === "COMPLETED");
  assertSplit(done);

  const { frames, ended } = await readStream(agent, id);
  assert.equal(ended, true);
  const accept = frames.find((frame) => frame.data.stage === "accept");
  assert.notEqual(accept?.data.evidence?.actor, "model");
  assert.equal(accept?.data.evidence?.simulated, undefined);
  const invite = frames.find((frame) => frame.data.stage === "invite");
  assert.equal(invite?.data.evidence?.mode, "human");
  assert.equal(frames.some((frame) => JSON.stringify(frame.data).includes('"actor":"model"')), false);
});

test("human mode: a quest nobody answers ends as EXPIRED and is never completed on anyone's behalf", async () => {
  const agent = await boot({ DEMO_MODE: "human", HUMAN_TIMEOUT_MS: "2500", SIM_DELAY_MS: "300", SIM_CHECKIN_MS: "300" });
  const id = await startRun(agent);
  const nominated = await waitFor(agent, id, "an invite", (quest) => quest.status === "NOMINATED");
  const expired = await waitFor(agent, id, "EXPIRED", (quest) => quest.status === "EXPIRED", 15_000);
  assert.deepEqual(expired.ledger, []);

  const { frames, ended } = await readStream(agent, id);
  assert.equal(ended, true);
  assert.equal(frames.at(-1)?.data.status, "EXPIRED");
  assert.ok(stages(frames).includes("expire"));
  assert.equal(stages(frames).includes("accept"), false);
  assert.equal(stages(frames).includes("reward"), false);

  // A late tap on the dead link is refused.
  const token = nominated.invite_url!.split("/").at(-1)!;
  const late = await fetch(`${agent.base}/invite/${token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
  assert.equal(late.status, 409);
  assert.equal((await getQuest(agent, id)).status, "EXPIRED");
});

test("human mode: an accepted quest whose PIN never arrives also expires", async () => {
  const agent = await boot({ DEMO_MODE: "human", HUMAN_TIMEOUT_MS: "2500", SIM_DELAY_MS: "300", SIM_CHECKIN_MS: "300" });
  const id = await startRun(agent);
  const nominated = await waitFor(agent, id, "an invite", (quest) => quest.status === "NOMINATED");
  const token = nominated.invite_url!.split("/").at(-1)!;
  const accepted = await fetch(`${agent.base}/invite/${token}/accept`, { method: "POST", headers: { Accept: "application/json" } });
  assert.equal(accepted.status, 200);
  const expired = await waitFor(agent, id, "EXPIRED", (quest) => quest.status === "EXPIRED", 15_000);
  assert.deepEqual(expired.ledger, []);
});
