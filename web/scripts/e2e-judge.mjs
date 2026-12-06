// The judge demo (`make judge-demo`) rehearsed headless: one phone is the Scout, then the Helper. It never uses
// 127.0.0.1: the laptop's console shows the Scout's link as a QR on the address the phone can open, and the Scout
// page's "Helper link" takes the same phone on to the Helper's page.
//
//   cd web && npm run e2e:judge            (JUDGE_TUNNEL=on goes through a real cloudflared tunnel)
//
// The Requester is the web page here (the app's own taps are `make ios-ui-stage`); no model, so it runs offline.
import { laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";
import { bootRealStack, outbox } from "../../scripts/real-run-lib.mjs";
import { publicOrigin, startConsole } from "../../scripts/stage-console.mjs";

const TEST_WORDS = /test mode|test money|not real money|simulated|bank details|Stripe test/i;
const clock = stopwatch();
let checks = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
  checks++;
};

let stack;
let reach;
let shown;
let browser;
let failed = null;
try {
  stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI: false });
  const web = new URL(stack.webOrigin).port;
  reach = await publicOrigin(web, { env: { STAGE_TUNNEL: process.env.JUDGE_TUNNEL === "on" ? "" : "off" } });
  check("the phone gets an address that is not this Mac's loopback", reach.kind !== "given" && !reach.origin.includes("127.0.0.1") || reach.kind === "wifi", `${reach.kind}`);
  const { scout: scoutPerson, helper: helperPerson } = stack.cast;  // read from the seed
  shown = await startConsole({ outbox: () => outbox(stack.sink), name: `Scan to be ${scoutPerson.first}`, to: [scoutPerson.email],
    origin: reach.origin, kind: "s", waiting: "Waiting for the quest" });

  browser = await launch();
  const requester = await (await browser.newContext(laptop)).newPage();
  const console_ = await (await browser.newContext(laptop)).newPage();
  const judge = await browser.newContext({ ...phone });
  const scout = await judge.newPage();
  await console_.goto(shown.url, { waitUntil: "domcontentloaded" });
  check("before the quest, the console waits", await console_.getByText("Waiting for the quest").isVisible());

  await requester.goto(stack.webOrigin + "/", { waitUntil: "networkidle" });
  await requester.locator("#ask").fill("I want an intro to a CEO");
  await requester.getByRole("group", { name: "Reward" }).getByRole("button", { name: "$100" }).click();
  await requester.getByRole("button", { name: "Start" }).click();
  const hold = requester.locator('aside[aria-label="Hold the reward"]');
  await hold.waitFor({ timeout: 120000 });
  await hold.getByRole("button", { name: "Hold the reward" }).click();
  clock.lap("the reward is held");

  // The Scout's email reaches the local outbox; the console turns its link into a QR on the public address.
  await console_.locator("#qr svg").waitFor({ timeout: 60000 });
  const link = ((await console_.locator("#link").textContent()) ?? "").trim();
  check("the console shows the Scout's link as a QR, on the phone's address", link.startsWith(reach.origin + "/s/"), link.replace(/\/s\/.*/, "/s/…"));
  check("the console page says nothing about tests or AI", !TEST_WORDS.test(await console_.locator("body").innerText()));

  // The judge, as the Scout.
  await scout.goto(link, { waitUntil: "domcontentloaded" });
  await scout.locator("#vouch").waitFor({ timeout: 30000 });
  check("the Scout page opens on the phone's address", !scout.url().includes("127.0.0.1"));
  await scout.locator("#vouch").fill(`${helperPerson.first} is the person for this, and will make time for you.`);
  await scout.getByRole("button", { name: /^Vouch/ }).tap();
  await scout.getByRole("button", { name: /Copy the link/ }).tap();
  const helperLink = scout.getByRole("link", { name: /Helper link/ });
  await helperLink.waitFor({ timeout: 30000 });
  clock.lap("the judge vouched as the Scout");

  // The same phone, now the Helper: "Helper link" opens a new tab on the same address.
  const [helper] = await Promise.all([judge.waitForEvent("page"), helperLink.tap()]);
  await helper.waitForLoadState("domcontentloaded");
  check("the Helper page opens on the same phone and address", helper.url().startsWith(reach.origin + "/h/"), new URL(helper.url()).pathname.replace(/\/h\/.*/, "/h/…"));
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor({ timeout: 30000 });
  await yes.tap();
  await helper.locator("#pin").waitFor({ timeout: 30000 });
  const pin = ((await requester.locator(".pin-code").textContent({ timeout: 60000 })) ?? "").trim();
  check("the Requester shows a six-digit PIN", /^\d{6}$/.test(pin));
  await helper.locator("#pin").fill(pin);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  const happened = helper.getByRole("button", { name: /It happened/ });
  await happened.waitFor({ timeout: 30000 });
  const requesterHappened = requester.getByRole("button", { name: "It happened" });
  await requesterHappened.waitFor({ timeout: 30000 });
  await happened.tap();
  await requesterHappened.click();
  await helper.getByRole("heading", { name: "Thank you." }).waitFor({ timeout: 30000 });
  check("the phone ends on Thank you, with no test-money wording", !TEST_WORDS.test(await helper.locator("body").innerText()));
  await requester.getByRole("link", { name: /Receipt/ }).click();
  await requester.waitForURL(/\/receipt/);
  const receipt = await requester.locator("body").innerText();
  check("the receipt names the Scout and the Helper", receipt.includes(scoutPerson.name) && receipt.includes(helperPerson.name) && receipt.includes("$100.00"));
  clock.lap("checked in and confirmed on the phone");

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nJUDGE PASS: ${checks} checks, ${(clock.total() / 1000).toFixed(1)} s (${reach.kind})`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nJUDGE FAIL:", error.message);
  if (stack) console.error("\nlast log lines:\n" + stack.logs.slice(-40).join("").slice(-3000));
} finally {
  await browser?.close().catch(() => {});
  shown?.close();
  reach?.close();
  stack?.close();
}
process.exit(failed ? 1 : 0);
