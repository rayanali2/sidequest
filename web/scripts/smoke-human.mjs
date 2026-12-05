// Human-mode smoke test, headless, on the agent stack: three browser contexts, every step a real click or tap.
//   requester  1280px laptop   types the ask, reads the PIN off the screen, watches the receipt
//   helper     390px iPhone    opens the Helper link, taps yes, types the PIN, taps Check in
//   scout      390px iPhone    follows the same quest on the stage view (in agent mode the Scout's vouch is an
//                              AI stand-in; the page a Scout answers on is Django-only, see e2e-django.mjs)
// Nothing is simulated: the agent runs DEMO_MODE=human, so it only completes when the Helper context does.
//
//   npm run smoke                      boots its own agent + web on free ports and the LAN address, then tears them down
//   SMOKE_WEB_URL=http://LAN:3000 npm run smoke     points at a stack you already started (agent must be DEMO_MODE=human)
import { bootAgentStack, laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";

const ask = "Need a camera operator for Saturday";
const budget = { search: 120000, accept: 30000, finish: 30000 };

const clock = stopwatch();
let stack;
let browser;
let failed = null;
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};

try {
  const external = process.env.SMOKE_WEB_URL?.replace(/\/+$/, "");
  stack = external ? { webOrigin: external, close() {} } : await bootAgentStack({ mode: "human" });
  const origin = stack.webOrigin;
  console.log(`stack: ${origin}${external ? " (existing)" : " (booted for this run)"}`);
  check("web origin is not localhost", !/\/\/(localhost|127\.)/.test(origin) || Boolean(external), origin);

  browser = await launch();
  const requester = await (await browser.newContext(laptop)).newPage();
  const helper = await (await browser.newContext(phone)).newPage();
  const scout = await (await browser.newContext(phone)).newPage();

  // 1. Requester types the ask and sends it.
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill(ask);
  await requester.getByRole("button", { name: "Start" }).click();
  clock.lap("requester sent the ask");

  // 2. The run names a Scout, then a Helper, then sends the invite: the Helper link appears in the header.
  const helperLink = requester.getByRole("link", { name: /Helper link/ });
  await helperLink.waitFor({ timeout: budget.search });
  clock.lap("invite sent (Helper link visible)");
  const helperHref = new URL(await helperLink.getAttribute("href"), origin).toString();
  check("Helper link is on the web origin with a token", helperHref.startsWith(origin + "/helper?") && helperHref.includes("token="));
  check("requester screen says Live run", await requester.getByText("Live run").isVisible());

  const stageHref = new URL(await requester.getByRole("link", { name: /^Stage/ }).getAttribute("href"), origin).toString();
  await scout.goto(stageHref, { waitUntil: "domcontentloaded" });
  clock.lap("scout phone on the stage view");

  // 3. The Helper phone opens the link and taps yes.
  await helper.goto(helperHref, { waitUntil: "domcontentloaded" });
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor();
  const yesBox = await yes.boundingBox();
  check("Yes button is a >=44px tap target", yesBox.height >= 44 && yesBox.width >= 44, `${Math.round(yesBox.width)}x${Math.round(yesBox.height)}`);
  await yes.tap();
  await helper.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: budget.accept });
  clock.lap("helper tapped yes");

  // 4. Nothing completes by itself: the requester is waiting on the PIN with the quest still open.
  const pinNode = requester.locator(".pin-code");
  await pinNode.waitFor({ timeout: budget.accept });
  const pin = ((await pinNode.textContent()) ?? "").trim();
  clock.lap("requester sees the PIN");
  check("PIN is six digits", /^\d{6}$/.test(pin), pin.replace(/\d/g, "•"));
  check("no receipt before the Helper checks in", (await requester.getByRole("link", { name: /Receipt/ }).count()) === 0);

  // 5. Wrong PIN first, then the right one, typed on the phone.
  const pinInput = helper.locator("#pin");
  await pinInput.waitFor();
  const wrong = pin === "000000" ? "111111" : "000000";
  await pinInput.fill(wrong);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  await helper.getByText("That PIN is wrong.").waitFor({ timeout: 10000 });
  clock.lap("wrong PIN refused");
  await pinInput.fill(pin);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  await helper.getByRole("button", { name: /Checked in/ }).waitFor({ timeout: budget.accept });
  clock.lap("helper checked in");

  // 6. The requester reaches the receipt with the 80/20 split (simulated cents: 1600 / 400 on a 20 dollar reward).
  const receipt = requester.getByRole("link", { name: /Receipt/ });
  await receipt.waitFor({ timeout: budget.finish });
  clock.lap("requester sees Receipt (quest completed)");
  await receipt.click();
  await requester.waitForURL(/\/receipt/);
  const text = await requester.locator("body").innerText();
  check("receipt shows the 80/20 split of 20.00", /Helper[^\n]*\n?[^\n]*\$16\.00/.test(text) && /Scout[^\n]*\n?[^\n]*\$4\.00/.test(text) && /\$20\.00/.test(text), text.replace(/\s+/g, " ").slice(0, 200));

  // The agent demo shows amounts and answers plainly: no AI mark, no test-money label, no simulated-run label.
  const labels = /test money|test mode|not a real|simulated|stand-in|\bAI\b/i;
  check("receipt carries no AI, simulated or test-money label", !labels.test(text));
  check("requester screen carries none either", !labels.test(await requester.locator("body").innerText()));

  // 7. The Scout phone's stage view reached the end too.
  await scout.locator('main.stage[data-done="true"]').waitFor({ timeout: budget.finish });
  check("scout stage view shows the finished quest", true);
  check("scout stage view carries no AI, simulated or test-money label", !labels.test(await scout.locator("body").innerText()));
  clock.lap("scout stage view checked");

  // 8. An ask nobody fits ends on one line, fast, with no invite sent.
  const nobody = await (await browser.newContext(laptop)).newPage();
  await nobody.goto(origin + "/", { waitUntil: "domcontentloaded" });
  const asked = Date.now();
  await nobody.getByRole("button", { name: "Pastry chef" }).click();
  await nobody.getByRole("heading", { name: "Nobody one away yet." }).waitFor({ timeout: 10000 });
  check("an ask nobody fits ends on the no-match line within 10 s", Date.now() - asked < 10000, `${Date.now() - asked} ms`);
  check("no Helper link after a no-match", (await nobody.getByRole("link", { name: /Helper link/ }).count()) === 0);
  clock.lap("no-match ask checked");

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nSMOKE PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nSMOKE FAIL:", error.message);
  if (stack?.logs) console.error("\n--- server logs ---\n" + stack.logs.slice(-60).join(""));
} finally {
  await browser?.close().catch(() => {});
  stack?.close();
}
process.exit(failed ? 1 : 0);
