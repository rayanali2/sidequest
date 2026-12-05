// Shared plumbing for the browser rehearsals in this folder: boot the agent and the web server on free
// ports, open Chrome, and make the three actors (requester laptop, Scout phone, Helper phone).
// Node only; the one dependency is playwright-core, which drives the Chrome already on the machine.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

/**
 * Every credential-shaped variable the agent knows about (its .env.example lists them) plus any in this shell, set empty.
 * An empty value beats a value in agent/.env, so the run never reaches a live service. The names are read, not written here.
 */
function blankedCredentials() {
  const names = new Set(Object.keys(process.env));
  try {
    for (const line of readFileSync(path.join(agentRoot, ".env.example"), "utf8").split("\n")) {
      const name = line.match(/^([A-Z][A-Z0-9_]*)=/)?.[1];
      if (name) names.add(name);
    }
  } catch { /* no example file: the shell's own variables still get blanked */ }
  return Object.fromEntries([...names].filter((name) => /(KEY|SECRET|TOKEN|PASSWORD|AUTH)/.test(name)).map((name) => [name, ""]));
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
    ...blankedCredentials(),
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
    try { return await chromium.launch({ headless: true, args: ["--mute-audio"], ...options }); } catch (error) { last = error; }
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

/** Requester types the ask and sends it; resolves with the Helper link the invite produced (agent stack). */
export async function startAgentQuest(requester, origin, ask = "Need a camera operator for Saturday") {
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill(ask);
  await requester.getByRole("button", { name: "Start" }).click();
  const link = requester.getByRole("link", { name: /Helper link/ });
  await link.waitFor({ timeout: 120000 });
  return new URL(await link.getAttribute("href"), origin).toString();
}

/** What an iPhone Safari user would trip on, measured in the page: sideways scroll, small tap targets, inputs that make iOS zoom. */
export async function phoneAudit(page) {
  return page.evaluate(() => {
    const small = [];
    const zoomy = [];
    for (const el of document.querySelectorAll("a, button, input, textarea, select, [role=button]")) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (box.width === 0 || box.height === 0 || style.visibility === "hidden" || el.closest("[inert]")) continue;
      const label = `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || el.id || "").trim().slice(0, 24)}"`;
      // Inline links inside a sentence are exempt, as in WCAG 2.5.8; stand-alone controls need 44px.
      const inline = el.tagName === "A" && el.closest("p, li") && getComputedStyle(el).display === "inline";
      if (!inline && (box.height < 44 || box.width < 44)) small.push(`${label} ${Math.round(box.width)}x${Math.round(box.height)}`);
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && parseFloat(style.fontSize) < 16) zoomy.push(`${label} ${style.fontSize}`);
    }
    return {
      sideways: document.documentElement.scrollWidth - window.innerWidth,
      small,
      zoomy,
      viewportFit: /viewport-fit=cover/.test(document.querySelector("meta[name=viewport]")?.content ?? ""),
    };
  });
}

/** Chrome DevTools Protocol network throttling for one page: "slow-3g" is 400 kbit/s down and up with 400 ms of latency. */
export async function throttle(page, preset) {
  const client = await page.context().newCDPSession(page);
  const presets = { "slow-3g": { latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 }, none: { latency: 0, downloadThroughput: -1, uploadThroughput: -1 } };
  await client.send("Network.enable");
  await client.send("Network.emulateNetworkConditions", { offline: false, ...presets[preset] });
  return client;
}

/**
 * Django stack: the requester sends the ask, the Scout vouches and copies the Helper link. Resolves with the pages and the Helper link.
 * `scout` and `helper` are phone pages already created by the caller.
 */
export async function startDjangoQuest(requester, scout, origin, { scoutOnly = false } = {}) {
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill("Need a camera operator for Saturday");
  await requester.getByRole("button", { name: "Start" }).click();
  const handoff = requester.locator('aside[aria-label="Scout link"] a.handoff-link');
  await handoff.waitFor({ timeout: 120000 });
  const scoutHref = new URL(await handoff.getAttribute("href"), origin).toString();
  await scout.goto(scoutHref, { waitUntil: "domcontentloaded" });
  await scout.locator("#vouch").waitFor({ timeout: 30000 });
  if (scoutOnly) return { scoutHref };
  await scout.locator("#vouch").fill("Great at this, and he owes me one.");
  await scout.getByRole("button", { name: /^Vouch/ }).tap();
  await scout.getByRole("button", { name: /Copy the link/ }).waitFor({ timeout: 30000 });
  await scout.getByRole("button", { name: /Copy the link/ }).tap();
  await scout.getByRole("button", { name: /Link copied|Sent/ }).waitFor({ timeout: 15000 });
  let helperHref = await scout.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  if (!helperHref) helperHref = await scout.getByRole("link", { name: "Helper link" }).getAttribute("href");
  return { scoutHref, helperHref: origin + new URL(helperHref, origin).pathname };
}
