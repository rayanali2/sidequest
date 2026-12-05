// Phone Helper takeover, headless, on the agent stack in SIMULATED mode (the stage demo's mode).
// Two runs, each on its own agent + web, with no keys (recorded fixtures):
//   takeover     a 390px iPhone context opens the Helper link, waits past the plain stand-in window, taps yes and
//                checks in with the PIN. No stand-in may accept or check in for the Helper.
//   no takeover  nobody touches the link. The AI stand-in answers and the run ends at the receipt as it always did.
//
//   npm run smoke:takeover
import { bootAgentStack, laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";

const ask = "Need a camera operator for Saturday";
// The plain window is short; the grace (only while a phone has the link open) is long. The phone opens the link inside the
// window, then taps after it has closed, so the tap only lands if the open page held the stand-in back.
// The requester screen shows the link about 11 s after the invite exists (its reveal pacing), so the window must be longer than that.
const WINDOW_MS = 25000;
const standIn = { SIM_DELAY_MS: String(WINDOW_MS), SIM_CHECKIN_MS: "1000", SIM_OPEN_GRACE_MS: "90000" };

const clock = stopwatch();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};

let browser;
let failed = null;
const stacks = [];

async function takeover() {
  const stack = await bootAgentStack({ mode: "simulated", extraEnv: standIn });
  stacks.push(stack);
  const origin = stack.webOrigin;
  console.log(`takeover stack: ${origin}`);
  check("web origin is not localhost", !/\/\/(localhost|127\.)/.test(origin), origin);

  const requester = await (await browser.newContext(laptop)).newPage();
  const helper = await (await browser.newContext(phone)).newPage();
  const room = await (await browser.newContext(laptop)).newPage();

  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill(ask);
  await requester.getByRole("button", { name: "Start" }).click();
  const helperLink = requester.getByRole("link", { name: /Helper link/ });
  await helperLink.waitFor({ timeout: 120000 });
  const helperHref = new URL(await helperLink.getAttribute("href"), origin).toString();
  clock.lap("takeover: Helper link visible");

  // The phone opens the link first, inside the window, so the stand-in knows a person is there.
  await helper.goto(helperHref, { waitUntil: "domcontentloaded" });
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor();
  clock.lap("takeover: phone opened the link");

  // The code to scan is on the requester screen and on /stage while the Helper has not answered.
  await requester.locator(".qr-dock .invite-qr-code").waitFor({ timeout: 15000 });
  check("requester screen shows the Helper QR", true);
  const stageHref = new URL(await requester.getByRole("link", { name: /^Stage/ }).getAttribute("href"), origin).toString();
  await room.goto(stageHref, { waitUntil: "domcontentloaded" });
  await room.locator(".stage-qr .invite-qr-code").waitFor({ timeout: 30000 });
  check("/stage shows the Helper QR", true);

  // The phone sits on the open page until the whole window has closed, then taps.
  await helper.waitForTimeout(WINDOW_MS + 2000);
  check("a stand-in did not overtake the open page", (await yes.isEnabled()) && (await requester.getByRole("link", { name: /Receipt/ }).count()) === 0);
  await yes.tap();
  await helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
  clock.lap("takeover: phone tapped yes");

  // The phone is the Helper: the PIN box is there, the requester reads the PIN, and nothing checks in by itself.
  await helper.locator("#pin").waitFor({ timeout: 15000 });
  const pinNode = requester.locator(".pin-code");
  await pinNode.waitFor({ timeout: 30000 });
  const pin = ((await pinNode.textContent()) ?? "").trim();
  check("PIN is six digits", /^\d{6}$/.test(pin), pin.replace(/\d/g, "•"));
  await requester.waitForTimeout(4000);
  check("no stand-in check-in: still no receipt", (await requester.getByRole("link", { name: /Receipt/ }).count()) === 0 && (await pinNode.isVisible()));

  const wrong = pin === "000000" ? "111111" : "000000";
  await helper.locator("#pin").fill(wrong);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  await helper.getByText("That PIN is wrong.").waitFor({ timeout: 10000 });
  await helper.locator("#pin").fill(pin);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  await helper.getByRole("button", { name: /Checked in/ }).waitFor({ timeout: 15000 });
  clock.lap("takeover: phone checked in");

  const receipt = requester.getByRole("link", { name: /Receipt/ });
  await receipt.waitFor({ timeout: 30000 });
  await receipt.click();
  await requester.waitForURL(/\/receipt/);
  const text = await requester.locator("body").innerText();
  check("receipt shows the 80/20 split of 20.00", /\$16\.00/.test(text) && /\$4\.00/.test(text) && /\$20\.00/.test(text), text.replace(/\s+/g, " ").slice(0, 160));
  await room.locator('main.stage[data-done="true"]').waitFor({ timeout: 30000 });
  check("/stage shows the finished quest", true);
  clock.lap("takeover: receipt");
}

async function noTakeover() {
  const stack = await bootAgentStack({ mode: "simulated", extraEnv: { SIM_DELAY_MS: "2500", SIM_CHECKIN_MS: "1500", SIM_OPEN_GRACE_MS: "90000" } });
  stacks.push(stack);
  const origin = stack.webOrigin;
  console.log(`no-takeover stack: ${origin}`);
  const requester = await (await browser.newContext(laptop)).newPage();
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill(ask);
  await requester.getByRole("button", { name: "Start" }).click();
  const receipt = requester.getByRole("link", { name: /Receipt/ });
  await receipt.waitFor({ timeout: 120000 });
  clock.lap("no takeover: receipt");
  check("with no phone, the stand-in answers and the run reaches the receipt", true);
  check("no PIN was asked of anyone", (await requester.locator(".pin-code").count()) === 0);
}

try {
  browser = await launch();
  await takeover();
  await noTakeover();
  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nTAKEOVER SMOKE PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nTAKEOVER SMOKE FAIL:", error.message);
  for (const stack of stacks) if (stack?.logs) console.error("\n--- server logs ---\n" + stack.logs.slice(-40).join(""));
} finally {
  await browser?.close().catch(() => {});
  for (const stack of stacks) stack.close();
}
process.exit(failed ? 1 : 0);
