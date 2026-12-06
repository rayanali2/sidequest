// The stage demo (`make stage-demo`), rehearsed headless: Rayan on a laptop, Adarsh and Runbo on 390 px phones that
// read their own inbox page, the same stack the launcher boots (127.0.0.1, TEST_MODE_LABELS=off), but with no model
// so it runs offline and the same way every time.
//
//   cd web && npm run e2e:stage
//
// Besides the run itself, it checks that nothing anyone reads (every page, every message) says "test mode",
// "test money", "not real money", "simulated" or "bank details", and that each inbox shows only that person's messages.
import { laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";
import { bootRealStack, outbox } from "../../scripts/real-run-lib.mjs";

const TEST_WORDS = /test mode|test money|not real money|simulated|bank details|Stripe test/i;
const clock = stopwatch();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};
const seen = [];  // every text a person could read, checked at the end
const read = async (page, where) => { const text = await page.locator("body").innerText(); seen.push({ where, text }); return text; };

let stack;
let browser;
let failed = null;
try {
  stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI: false });
  const origin = stack.webOrigin;
  const inbox = (to, name) => `${stack.sink}/outbox?to=${encodeURIComponent(to)}&name=${name}`;
  // As the launcher does: Adarsh's payouts connected before the show.
  const asAdarsh = { "X-Dev-User": "demo_adarsh", "Content-Type": "application/json" };
  const started = await (await fetch(`${stack.backend}/api/me/payouts`, { method: "POST", headers: asAdarsh, body: "{}" })).json();
  await fetch(started.onboarding_url, { redirect: "manual" });
  const payouts = await (await fetch(`${stack.backend}/api/me/payouts`, { headers: asAdarsh })).json();
  check("Adarsh's payouts are connected before the show", payouts.status === "READY", payouts.status);

  browser = await launch();
  const requester = await (await browser.newContext(laptop)).newPage();
  const scout = await (await browser.newContext({ ...phone })).newPage();
  const helper = await (await browser.newContext({ ...phone })).newPage();
  await scout.goto(inbox("adarsh.demo@example.com", "Adarsh") + `&setup=${encodeURIComponent(`${origin}/onboarding?as=demo_adarsh`)}`, { waitUntil: "domcontentloaded" });
  await helper.goto(inbox("+14165550101,runbo.demo@example.com", "Runbo"), { waitUntil: "domcontentloaded" });
  check("each phone shows its own inbox", (await scout.locator("h1").innerText()) === "Adarsh’s messages" && (await helper.locator("h1").innerText()) === "Runbo’s messages");
  clock.lap("stack up");

  // --- The setup beat: from his inbox, Adarsh's setup page opens already signed in as him, then back. ---
  await scout.getByRole("link", { name: /Your OneAway setup/ }).tap();
  const consent = scout.getByRole("checkbox", { name: /Let Rayan.s quests come to me/ });
  await consent.waitFor({ timeout: 30000 });
  const setupText = await read(scout, "Adarsh's setup");
  check("Adarsh's setup page opens signed in, with his contacts, the consent on and payouts connected",
    /Signed in as Adarsh/.test(setupText) && (await consent.isChecked()) && /Stripe is connected/.test(setupText),
    setupText.match(/\d+ contacts?/)?.[0] ?? "");
  await scout.goBack({ waitUntil: "domcontentloaded" });
  await scout.locator("h1").filter({ hasText: "Adarsh’s messages" }).waitFor({ timeout: 10000 });
  clock.lap("setup beat");

  // --- Rayan asks and holds the reward. ---
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  check("the page is told the labels are off", (await requester.locator("html").getAttribute("data-labels")) === "off");
  await requester.locator("#ask").fill("I want an intro to a CEO");
  // The reward is Rayan's choice, with the split shown before Start.
  const reward = requester.getByRole("group", { name: "Reward" });
  await reward.getByRole("button", { name: "$100" }).click();
  check("the split shows before Start", /\$100\.00: \$80\.00 to the Helper, \$20\.00 to the Scout/.test(await reward.innerText()), (await reward.innerText()).replace(/\s+/g, " "));
  await requester.getByRole("button", { name: "Start" }).click();
  const hold = requester.locator('aside[aria-label="Hold the reward"]');
  await hold.waitFor({ timeout: 120000 });
  const holdText = await read(requester, "hold panel");
  check("the hold is for the $100 Rayan picked", /\$100\.00/.test(holdText));
  check("the hold panel has only the one-tap hold", !(await hold.getByRole("button", { name: /Enter a card|declined/ }).first().isVisible().catch(() => false)), holdText.replace(/\s+/g, " ").slice(0, 120));
  await hold.getByRole("button", { name: "Hold the reward" }).click();
  clock.lap("reward held");

  // --- Adarsh's email arrives in his inbox; his link opens his Scout page. ---
  const openScout = scout.getByRole("link", { name: "Open Scout link" });
  await openScout.waitFor({ timeout: 60000 });
  await read(scout, "Adarsh's inbox");
  check("Adarsh's inbox has only his messages", (await scout.locator("article").count()) === 1);
  await openScout.tap();
  await scout.locator("#vouch").waitFor({ timeout: 30000 });
  const offered = ((await scout.locator('.pick[aria-pressed="true"] .pick-name').textContent()) ?? "").trim();
  check("Adarsh is offered Runbo, from his own contacts", offered === "Runbo Li", offered);
  await read(scout, "Scout page");
  const vouchWords = "Runbo is the person for this, and he will make time for you.";
  await scout.locator("#vouch").fill(vouchWords);
  await scout.getByRole("button", { name: /^Vouch/ }).tap();
  await scout.getByRole("button", { name: /Send it for me/ }).tap();
  await scout.getByRole("button", { name: /^Sent/ }).waitFor({ timeout: 30000 });
  await read(scout, "Scout page, sent");
  clock.lap("Adarsh vouched and sent it");

  // --- Runbo's text arrives in his inbox; he says yes, checks in with the PIN, confirms, claims. ---
  const openHelper = helper.getByRole("link", { name: "Open Helper link" });
  await openHelper.waitFor({ timeout: 30000 });
  await read(helper, "Runbo's inbox");
  await openHelper.tap();
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor({ timeout: 30000 });
  check("Runbo sees Adarsh's own words", (await read(helper, "Helper page")).includes(vouchWords));
  await yes.tap();
  await helper.locator("#pin").waitFor({ timeout: 30000 });
  const pin = ((await requester.locator(".pin-code").textContent({ timeout: 60000 })) ?? "").trim();
  check("Rayan's screen shows a six-digit PIN", /^\d{6}$/.test(pin));
  await helper.locator("#pin").fill(pin);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  const happened = helper.getByRole("button", { name: /It happened/ });
  await happened.waitFor({ timeout: 30000 });
  const requesterHappened = requester.getByRole("button", { name: "It happened" });
  await requesterHappened.waitFor({ timeout: 30000 });
  await happened.tap();
  await requesterHappened.click();
  await helper.getByRole("heading", { name: "Thank you." }).waitFor({ timeout: 30000 });
  await read(helper, "Helper thank-you");
  clock.lap("both confirmed");
  await helper.getByRole("button", { name: /Claim your reward/ }).tap();
  await helper.waitForURL(/\/stripe\/return\?state=done/, { timeout: 45000 });
  await read(helper, "Stripe return");
  await helper.getByRole("link", { name: /Back to your reward/ }).tap();
  await helper.getByText(/Helper share: .* · sent/).waitFor({ timeout: 30000 });
  await read(helper, "Helper share sent");
  clock.lap("Runbo's share sent");

  // --- Rayan's receipt. ---
  await requester.getByRole("link", { name: /Receipt/ }).click();
  await requester.waitForURL(/\/receipt/);
  // The Transfers are written just after the quest completes: reload until both ids are there.
  for (let i = 0; i < 20 && (await requester.locator("dd[data-id]").count()) < 2; i++) {
    await requester.waitForTimeout(1000);
    await requester.reload({ waitUntil: "networkidle" });
  }
  const receipt = await read(requester, "receipt");
  check("the receipt names Adarsh and Runbo and Adarsh's own vouch", receipt.includes("Adarsh") && receipt.includes("Runbo Li") && receipt.includes(vouchWords));
  check("the receipt splits the $100: $80 to Runbo, $20 to Adarsh", /\$80\.00/.test(receipt) && /\$20\.00/.test(receipt));
  check("both people were paid by Stripe transfer", /Helper transfer\s*tr_/.test(receipt) && /Scout transfer\s*tr_/.test(receipt));

  // --- Nothing anyone read says it was test money. ---
  const messages = await outbox(stack.sink);
  for (const m of messages) seen.push({ where: `${m.channel} to ${m.to.replace(/.(?=.{4})/g, "*")}`, text: `${m.subject}\n${m.text}` });
  const leaks = seen.filter(({ text }) => TEST_WORDS.test(text));
  check(`no page or message mentions test money (${seen.length} checked, ${messages.length} messages)`, leaks.length === 0,
    leaks.map(({ where, text }) => `${where}: "${text.match(TEST_WORDS)[0]}"`).join("; "));

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nSTAGE DEMO PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nSTAGE DEMO FAIL:", error.message);
  if (stack) console.error("\nlast log lines:\n" + stack.logs.slice(-40).join("").slice(-3000));
} finally {
  await browser?.close().catch(() => {});
  stack?.close();
}
process.exit(failed ? 1 : 0);
