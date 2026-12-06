// The iOS stage's real-phone side (`make stage-demo-ios`), rehearsed headless: the Helper is a phone that does NOT use
// 127.0.0.1. Her text never reaches it, so the laptop's console page shows the link as a QR on the address the phone
// can open (here the Wi-Fi address; with cloudflared it is the tunnel's). The phone opens exactly that link.
//
//   cd web && npm run e2e:stage-ios
//
// The Requester is the web page here (the app's own taps are `make ios-ui-stage`); no model, so it runs offline.
import { laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";
import { bootRealStack, outbox } from "../../scripts/real-run-lib.mjs";
import { publicOrigin, startConsole } from "../../scripts/stage-console.mjs";

const TEST_WORDS = /test mode|test money|not real money|simulated|bank details|Stripe test/i;
const clock = stopwatch();
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
  checks++;
};
let checks = 0;

let stack;
let reach;
let shown;
let browser;
let failed = null;
try {
  stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI: false });
  const web = new URL(stack.webOrigin).port;
  reach = await publicOrigin(web, { env: { STAGE_TUNNEL: "off" } });
  check("with no tunnel the phone is sent to the Wi-Fi address", reach.kind === "wifi" && reach.origin.endsWith(`:${web}`) && !reach.origin.includes("127.0.0.1") || reach.origin.startsWith("http://127.0.0.1"), reach.origin);
  const { requester: who, scout: scoutPerson, helper: helperPerson } = stack.cast;  // read from the seed
  const helperTo = [helperPerson.phone, helperPerson.email].filter(Boolean);
  shown = await startConsole({ outbox: () => outbox(stack.sink), name: helperPerson.first, to: helperTo, origin: reach.origin });

  browser = await launch();
  const requester = await (await browser.newContext(laptop)).newPage();
  const scout = await (await browser.newContext({ ...phone })).newPage();
  const console_ = await (await browser.newContext(laptop)).newPage();
  const helper = await (await browser.newContext({ ...phone })).newPage();
  await console_.goto(shown.url, { waitUntil: "domcontentloaded" });
  check("before the Scout sends, the console waits", await console_.getByText("Waiting for the text").isVisible());

  await scout.goto(`${stack.sink}/outbox?to=${encodeURIComponent(scoutPerson.email)}&name=${scoutPerson.first}`, { waitUntil: "domcontentloaded" });
  await requester.goto(stack.webOrigin + "/", { waitUntil: "networkidle" });
  await requester.locator("#ask").fill("I want an intro to a CEO");
  await requester.getByRole("group", { name: "Reward" }).getByRole("button", { name: "$100" }).click();
  await requester.getByRole("button", { name: "Start" }).click();
  const hold = requester.locator('aside[aria-label="Hold the reward"]');
  await hold.waitFor({ timeout: 120000 });
  await hold.getByRole("button", { name: "Hold the reward" }).click();
  clock.lap("the reward is held");

  const openScout = scout.getByRole("link", { name: "Open Scout link" });
  await openScout.waitFor({ timeout: 60000 });
  await openScout.tap();
  await scout.locator("#vouch").waitFor({ timeout: 30000 });
  await scout.locator("#vouch").fill(`${helperPerson.first} is the person for this, and will make time for you.`);
  await scout.getByRole("button", { name: /^Vouch/ }).tap();
  await scout.getByRole("button", { name: /Send it for me/ }).tap();
  await scout.getByRole("button", { name: /^Sent/ }).waitFor({ timeout: 30000 });
  clock.lap("the Scout vouched and sent it");

  // The QR appears on the laptop; the "phone" opens the link the console carries, not the local inbox.
  await console_.locator("#qr svg").waitFor({ timeout: 30000 });
  const link = ((await console_.locator("#link").textContent()) ?? "").trim();
  check("the console shows a QR and the link, on the public address", link.startsWith(reach.origin + "/h/"), link.replace(/\/h\/.*/, "/h/…"));
  check("the console page says nothing about tests or AI", !TEST_WORDS.test(await console_.locator("body").innerText()));
  await helper.goto(link, { waitUntil: "domcontentloaded" });
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor({ timeout: 30000 });
  check("the phone's page is served from that address, not 127.0.0.1", !helper.url().includes("127.0.0.1"), new URL(helper.url()).host.replace(/[\d.]+(?=:)/, "<lan>"));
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
  check("the phone ends on Thank you", true);
  const thanks = await helper.locator("body").innerText();
  check("nothing on the phone says test money", !TEST_WORDS.test(thanks));
  await requester.getByRole("link", { name: /Receipt/ }).click();
  await requester.waitForURL(/\/receipt/);
  const receipt = await requester.locator("body").innerText();
  check("the Requester's receipt names the Scout and the Helper from the seed", receipt.includes(scoutPerson.name) && receipt.includes(helperPerson.name) && receipt.includes("$100.00"), `${who.first} -> ${scoutPerson.first} -> ${helperPerson.first}`);
  clock.lap("checked in and confirmed on the phone");

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nSTAGE IOS PASS: ${checks} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nSTAGE IOS FAIL:", error.message);
  if (stack) console.error("\nlast log lines:\n" + stack.logs.slice(-40).join("").slice(-3000));
} finally {
  await browser?.close().catch(() => {});
  shown?.close();
  reach?.close();
  stack?.close();
}
process.exit(failed ? 1 : 0);
