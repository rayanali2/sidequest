// Shared plumbing for the browser rehearsals in this folder: boot the agent and the web server on free
// ports, open Chrome, and make the three actors (requester laptop, Scout phone, Helper phone).
// Node only; the one dependency is playwright-core, which drives the Chrome already on the machine.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
export const webRoot = path.resolve(here, "..");
export const agentRoot = path.resolve(webRoot, "../agent");

export const laptop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
/** An iPhone-shaped context: 390px wide, touch, mobile emulation, an iOS Safari user agent. */
export const phone = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
};

/** The first non-internal IPv4 address: phones reach the laptop there, so the rehearsal does too. */
export function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list ?? []) if (entry.family === "IPv4" && !entry.internal) return entry.address;
  }
  return "127.0.0.1";
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "0.0.0.0", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function waitFor(url, ms = 60000, okStatus = (status) => status < 500) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (okStatus(response.status)) return;
    } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`${url} did not come up in ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

function start(command, args, options, name, logs) {
  const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const keep = (chunk) => { logs.push(`[${name}] ${chunk}`); if (logs.length > 400) logs.shift(); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  return child;
}

function stop(child) {
  if (!child || child.exitCode !== null) return;
  try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
}

/**
 * Boot an agent (human or simulated mode, empty database, no model keys: stages use the recorded fixture)
 * and the production web build in front of it. Builds the web app first when there is no build yet.
 * Returns the web origin on the LAN address and a `close()`.
 */
export async function bootAgentStack({ mode = "human", extraEnv = {}, log = console.log } = {}) {
  const host = lanAddress();
  const logs = [];
  const scratch = mkdtempSync(path.join(os.tmpdir(), "oneaway-e2e-"));
  const agentPort = await freePort();
  const webPort = await freePort();

  if (!existsSync(path.join(webRoot, ".next", "BUILD_ID"))) {
    log("no web build yet: running `next build` (about a minute)");
    const build = spawnSync("npx", ["next", "build"], { cwd: webRoot, encoding: "utf8" });
    if (build.status !== 0) throw new Error("next build failed:\n" + build.stdout.slice(-2000) + build.stderr.slice(-2000));
  }

  const agentEnv = {
    ...process.env,
    SQLITE_PATH: path.join(scratch, "oneaway.sqlite"),
    DEMO_LOG_PATH: path.join(scratch, "demo.log"),
    DEMO_MODE: mode,
    PORT: String(agentPort),
    PUBLIC_BASE_URL: `http://${host}:${agentPort}`,
    HUMAN_TIMEOUT_MS: "600000",
    // No keys, no network: every model stage falls back to the recorded fixture, so a clean checkout passes.
    OPENROUTER_API_KEY: "",
    XAI_API_KEY: "",
    STRIPE_SECRET_KEY: "",
    ELEVENLABS_API_KEY: "",
    GROK_CLI: "0",
    REVEAL_MS: "700",
    ...extraEnv,
  };
  const agent = start("npx", ["tsx", "src/index.ts", "serve"], { cwd: agentRoot, env: agentEnv }, "agent", logs);
  const web = start("npx", ["next", "start", "--hostname", "0.0.0.0", "--port", String(webPort)], {
    cwd: webRoot,
    env: { ...process.env, ONEAWAY_AGENT_URL: `http://127.0.0.1:${agentPort}`, ONEAWAY_BACKEND: "agent" },
  }, "web", logs);

  const close = () => {
    stop(agent);
    stop(web);
    try { rmSync(scratch, { recursive: true, force: true }); } catch { /* best effort */ }
  };
  try {
    await waitFor(`http://127.0.0.1:${agentPort}/health`, 60000, (status) => status === 200);
    await waitFor(`http://127.0.0.1:${webPort}/`, 90000, (status) => status === 200);
  } catch (error) {
    close();
    throw new Error(`${error.message}\n${logs.join("")}`);
  }
  return { webOrigin: `http://${host}:${webPort}`, agentOrigin: `http://127.0.0.1:${agentPort}`, host, logs, close };
}

export async function launch() {
  const attempts = [{ channel: "chrome" }, {}];
  let last;
  for (const options of attempts) {
    try { return await chromium.launch({ headless: true, ...options }); } catch (error) { last = error; }
  }
  throw new Error("No Chrome or Chromium to drive. Install Google Chrome, or run `npx playwright-core install chromium`.\n" + last?.message);
}

/** A tiny timer: lap("accepted") returns milliseconds since the run began and remembers it. */
export function stopwatch() {
  const t0 = Date.now();
  const laps = [];
  return {
    lap(name) { const ms = Date.now() - t0; laps.push({ name, ms }); return ms; },
    laps,
    total() { return Date.now() - t0; },
  };
}

export function table(laps) {
  return laps.map(({ name, ms }) => `  ${(ms / 1000).toFixed(1).padStart(6)} s  ${name}`).join("\n");
}
