// Mobile reliability rehearsal: what goes wrong on a phone at a venue, run against the agent stack in human mode.
//   double taps, a lost answer then a retry, offline then online, slow 3G, a requester that dropped off the network
//   and comes back, a tab returning from the background, the mic hidden when the browser has none, tap targets,
//   input zoom, sideways scroll.
//
//   SMOKE_WEB_URL=http://LAN_IP:3000 npm run e2e:mobile       an agent stack you started in DEMO_MODE=human
//   npm run e2e:mobile                                         boots its own
//
// Each test is its own quest. A failed test is reported and the rest still run.
import { bootAgentStack, laptop, launch, phone, phoneAudit, startAgentQuest, stopwatch, throttle } from "./e2e-lib.mjs";

const results = [];
const slow = {}; // numbers worth keeping for the evidence file

async function test(name, body) {
  if (process.env.E2E_ONLY && !new RegExp(process.env.E2E_ONLY, "i").test(name)) return;
  const clock = stopwatch();
  try {
    await body(clock);
    results.push({ name, ok: true, ms: clock.total() });
    console.log(`PASS  ${name}  (${(clock.total() / 1000).toFixed(1)} s)`);
  } catch (error) {
    results.push({ name, ok: false, ms: clock.total(), error: error.message });
    console.log(`FAIL  ${name}  ${error.message.split("\n")[0]}`);
  }
}
const expect = (ok, message) => { if (!ok) throw new Error(message); };

const external = process.env.SMOKE_WEB_URL?.replace(/\/+$/, "");
const stack = external ? { webOrigin: external, close() {} } : await bootAgentStack({ mode: "human" });
const origin = stack.webOrigin;
console.log(`stack: ${origin}${external ? " (existing)" : " (booted for this run)"}\n`);
const browser = await launch();

/** A fresh requester laptop and Helper phone, with the invite already on the requester's screen. */
async function actors({ helperOptions = {}, init } = {}) {
  const requesterContext = await browser.newContext(laptop);
  const helperContext = await browser.newContext({ ...phone, ...helperOptions });
  if (init) await helperContext.addInitScript(init);
  const requester = await requesterContext.newPage();
  const helper = await helperContext.newPage();
  const href = await startAgentQuest(requester, origin);
  return { requester, helper, requesterContext, helperContext, href, close: () => Promise.all([requesterContext.close(), helperContext.close()]) };
}
const pinOf = async (requester, timeout = 60000) => {
  const node = requester.locator(".pin-code");
  await node.waitFor({ timeout });
  return ((await node.textContent()) ?? "").trim();
};

try {
  await test("double tap on Yes lands once, reload keeps the Helper in", async () => {
    const a = await actors();
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    const yes = a.helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.waitFor();
    await yes.evaluate((el) => { el.click(); el.click(); });
    await a.helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
    expect((await a.helper.getByText("Already taken or expired.").count()) === 0, "double tap showed 'Already taken'");
    await a.helper.reload({ waitUntil: "domcontentloaded" });
    await a.helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
    await a.helper.locator("#pin").waitFor({ timeout: 15000 });
    await a.close();
  });

  await test("a lost accept answer, then a second tap, still gets the Helper in", async () => {
    const a = await actors();
    await a.helper.route("**/api/invite/*", async (route) => {
      if (route.request().method() !== "POST" || route.request().url().endsWith("/checkin")) return route.continue();
      await route.fetch(); // the agent gets the yes ...
      await route.abort("connectionreset"); // ... the phone never hears back
    });
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    const yes = a.helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.tap();
    await a.helper.getByText(/Didn.t go through/).waitFor({ timeout: 10000 });
    await a.helper.unroute("**/api/invite/*");
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
    expect((await a.helper.getByText("Already taken or expired.").count()) === 0, "retry after a lost answer showed 'Already taken'");
    await a.close();
  });

  await test("a different phone opening a taken link is told it is taken", async () => {
    const a = await actors();
    const other = await (await browser.newContext(phone)).newPage();
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
    await other.goto(a.href, { waitUntil: "domcontentloaded" });
    await other.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await other.getByText("Already taken or expired.").waitFor({ timeout: 10000 });
    await a.close();
  });

  await test("offline PIN entry fails softly, comes back online, double tap checks in once", async () => {
    const a = await actors();
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.locator("#pin").waitFor({ timeout: 15000 });
    const pin = await pinOf(a.requester);
    await a.helper.locator("#pin").fill(pin);
    await a.helperContext.setOffline(true);
    await a.helper.getByRole("button", { name: /^Check in/ }).tap();
    await a.helper.getByText(/Didn.t go through/).waitFor({ timeout: 10000 });
    expect(await a.helper.locator("#pin").inputValue() === pin, "the PIN was cleared by the failure");
    await a.helperContext.setOffline(false);
    await a.helper.getByRole("button", { name: /^Check in/ }).evaluate((el) => { el.click(); el.click(); });
    await a.helper.getByRole("button", { name: /Checked in/ }).waitFor({ timeout: 15000 });
    await a.requester.getByRole("link", { name: /Receipt/ }).waitFor({ timeout: 30000 });
    await a.close();
  });

  await test("a second check-in after the first one went through is a yes, not an error", async () => {
    const a = await actors();
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    const pin = await pinOf(a.requester);
    // The first check-in goes straight to the agent; the phone's own tap then finds the quest already checked in.
    const first = await a.helper.evaluate(async ({ href, pin }) => {
      const token = new URL(href).searchParams.get("token");
      const response = await fetch(`/api/invite/${token}/checkin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
      return response.status;
    }, { href: a.href, pin });
    expect(first === 204, `first check-in answered ${first}`);
    await a.helper.locator("#pin").fill(pin);
    await a.helper.getByRole("button", { name: /^Check in/ }).tap();
    await a.helper.getByRole("button", { name: /Checked in/ }).waitFor({ timeout: 15000 });
    await a.close();
  });

  await test("requester drops off Wi-Fi while the Helper says yes, then returns: state rebuilds from history", async (clock) => {
    const a = await actors();
    await a.requesterContext.setOffline(true);
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.locator("#pin").waitFor({ timeout: 15000 });
    await new Promise((resolve) => setTimeout(resolve, 6000));
    clock.lap("back online");
    await a.requesterContext.setOffline(false);
    const pin = await pinOf(a.requester, 60000);
    slow.requesterReturn = clock.lap("PIN back on the requester") - clock.laps[0].ms;
    await a.helper.locator("#pin").fill(pin);
    await a.helper.getByRole("button", { name: /^Check in/ }).tap();
    await a.requester.getByRole("link", { name: /Receipt/ }).waitFor({ timeout: 30000 });
    await a.close();
  });

  await test("tab returns from the background: the requester reopens its stream at once", async () => {
    const a = await actors();
    let reopened = 0;
    a.requester.on("request", (request) => { if (/\/api\/quests\/q_[0-9a-f]{16}\/events/.test(request.url())) reopened++; });
    await a.requester.waitForTimeout(500);
    const before = reopened;
    await a.requester.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await a.requester.waitForTimeout(500);
    await a.requester.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await a.requester.waitForTimeout(3000);
    expect(reopened > before, "the stream was not reopened after the tab became visible");
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    const pin = await pinOf(a.requester);
    await a.helper.locator("#pin").fill(pin);
    await a.helper.getByRole("button", { name: /^Check in/ }).tap();
    await a.requester.getByRole("link", { name: /Receipt/ }).waitFor({ timeout: 30000 });
    await a.close();
  });

  await test("slow 3G on the Helper phone: opens, says yes, checks in", async (clock) => {
    const a = await actors();
    await throttle(a.helper, "slow-3g");
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded", timeout: 90000 });
    const yes = a.helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.waitFor({ timeout: 90000 });
    slow.helperLoad3g = clock.lap("Yes visible");
    await yes.tap();
    await a.helper.locator("#pin").waitFor({ timeout: 60000 });
    slow.helperYes3g = clock.lap("PIN box") - slow.helperLoad3g;
    const pin = await pinOf(a.requester);
    await a.helper.locator("#pin").fill(pin);
    await a.helper.getByRole("button", { name: /^Check in/ }).tap();
    await a.helper.getByRole("button", { name: /Checked in/ }).waitFor({ timeout: 60000 });
    await a.requester.getByRole("link", { name: /Receipt/ }).waitFor({ timeout: 60000 });
    await a.close();
  });

  await test("Helper and requester screens: no sideways scroll, 44px taps, 16px inputs, viewport-fit=cover", async () => {
    const a = await actors();
    await a.helper.goto(a.href, { waitUntil: "networkidle" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.locator("#pin").waitFor({ timeout: 15000 });
    const helperAudit = await phoneAudit(a.helper);
    const phoneRequester = await (await browser.newContext(phone)).newPage();
    await phoneRequester.goto(origin + "/", { waitUntil: "networkidle" });
    const requesterAudit = await phoneAudit(phoneRequester);
    const bad = [];
    for (const [who, audit] of [["helper", helperAudit], ["requester on a phone", requesterAudit]]) {
      if (audit.sideways > 0) bad.push(`${who}: scrolls sideways by ${audit.sideways}px`);
      for (const item of audit.small) bad.push(`${who}: small tap target ${item}`);
      for (const item of audit.zoomy) bad.push(`${who}: iOS would zoom on ${item}`);
      if (!audit.viewportFit) bad.push(`${who}: no viewport-fit=cover`);
    }
    expect(bad.length === 0, bad.join("; "));
    await a.close();
  });

  await test("no wakeLock (plain http): a hidden looping video keeps the Helper's screen on until check-in", async () => {
    const a = await actors({ init: () => Object.defineProperty(navigator, "wakeLock", { value: undefined, configurable: true }) });
    await a.helper.goto(a.href, { waitUntil: "domcontentloaded" });
    expect((await a.helper.locator("video").count()) === 0, "a video was added before the yes");
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
    const playing = () => a.helper.evaluate(() => { const v = document.querySelector("video"); return !!v && !v.paused && v.muted && v.loop && v.currentTime > 0; });
    await a.helper.waitForFunction(() => { const v = document.querySelector("video"); return !!v && !v.paused && v.currentTime > 0; }, null, { timeout: 8000 });
    expect(await playing(), "the keep-awake video is not playing while the Helper waits for the PIN");
    const pin = await pinOf(a.requester);
    await a.helper.locator("#pin").fill(pin);
    await a.helper.getByRole("button", { name: /Check in/ }).tap();
    await a.helper.waitForFunction(() => document.querySelector("video") === null, null, { timeout: 8000 });
    await a.close();
  });

  await test("no Web Speech API (iPhone Safari in some modes): the mic is hidden, typing still works", async () => {
    const context = await browser.newContext(phone);
    await context.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; Object.defineProperty(navigator, "wakeLock", { value: undefined, configurable: true }); });
    const page = await context.newPage();
    await page.goto(origin + "/", { waitUntil: "networkidle" });
    expect((await page.locator('.orb[data-kind="mic"]').count()) === 0, "mic button is shown without a recogniser");
    await page.locator("#ask").fill("Need a camera operator");
    expect(await page.getByRole("button", { name: "Start" }).isVisible(), "Start is not reachable without the mic");
    await context.close();
  });
} finally {
  await browser.close().catch(() => {});
  stack.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (Object.keys(slow).length) console.log("numbers:", JSON.stringify(slow));
for (const result of failed) console.log(`  FAIL ${result.name}: ${result.error}`);
process.exit(failed.length ? 1 : 0);
