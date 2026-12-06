// Human-driven run on the Django backend: requester (1280), Scout and Helper (390 iPhone), every step a real click or tap.
// Needs a stack you started yourself (see submission/test-evidence.md for the exact commands):
//   make migrate seed && make backend-offline, then in web/: ONEAWAY_BACKEND=django npm run start -- --hostname 0.0.0.0
//
//   DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django
//
// The Scout hands the Helper link over by "Copy the link" (the clipboard is read back, like pasting it into a message).
import { laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";

const origin = process.env.DJANGO_WEB_URL?.replace(/\/+$/, "");
if (!origin) {
  console.error("Set DJANGO_WEB_URL to the web origin running with ONEAWAY_BACKEND=django, for example http://192.168.1.20:3000");
  process.exit(2);
}
// With recorded model answers any ask plays the same run. Against a live model, set E2E_ASK to one the
// seeded contacts can really help with, e.g. "A 5-minute intro chat with a founder or CEO, at Stan HQ today".
const ask = process.env.E2E_ASK?.trim() || "Need a camera operator for Saturday";
const clock = stopwatch();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};

let browser;
let failed = null;
try {
  console.log(`stack: ${origin}`);
  browser = await launch();
  const requesterContext = await browser.newContext(laptop);
  const scoutContext = await browser.newContext({ ...phone });
  const helperContext = await browser.newContext({ ...phone });
  await scoutContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin }).catch(() => {});
  const requester = await requesterContext.newPage();
  if (process.env.E2E_TRACE) {
    // Tee the requester's event stream so each frame is stamped when the browser receives it.
    await requester.exposeFunction("__frame", (text) => console.log(`  ${(clock.total() / 1000).toFixed(1).padStart(6)} s  requester SSE ${text}`));
    await requester.addInitScript(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        const url = String(args[0]);
        if (/\/(events|api\/run)/.test(url) && response.body) {
          const [a, b] = response.body.tee();
          const reader = b.getReader();
          const decoder = new TextDecoder();
          (async () => { for (;;) { const { done, value } = await reader.read(); if (done) break; const t = decoder.decode(value); const m = [...t.matchAll(/event: (\S+)/g)].map((x) => x[1]).join(","); window.__frame(m || t.trim().slice(0, 20)); } })();
          return new Response(a, { status: response.status, headers: response.headers });
        }
        return response;
      };
    });
  }
  const scout = await scoutContext.newPage();
  const helper = await helperContext.newPage();
  if (process.env.E2E_TRACE) {
    for (const [name, page] of [["requester", requester], ["scout", scout], ["helper", helper]]) {
      page.on("response", (response) => {
        const url = new URL(response.url());
        if (url.pathname.startsWith("/api/") && !/\/events$/.test(url.pathname)) response.json().catch(() => null).then((body) => console.log(`  ${(clock.total() / 1000).toFixed(1).padStart(6)} s  ${name.padEnd(9)} ${response.request().method()} ${url.pathname.replace(/[A-Za-z0-9_-]{20,}/g, "…")} ${response.status()}${body?.status ? " " + body.status : ""}`));
      });
    }
  }

  // Requester sends the ask.
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill(ask);
  await requester.getByRole("button", { name: "Start" }).click();
  clock.lap("requester sent the ask");
  await requester.getByText("Live run").waitFor();

  // With Stripe on and no stage card set, the reward is held on a test card before anyone is asked.
  const handoff = requester.locator('aside[aria-label="Scout link"] a.handoff-link');
  const holdPanel = requester.locator('aside[aria-label="Hold the reward"]');
  await handoff.or(holdPanel).first().waitFor({ timeout: 120000 });
  if (await holdPanel.isVisible()) {
    clock.lap("requester asked to hold the reward");
    const panel = await holdPanel.innerText();
    check("hold panel shows the amount, the split and that it is test mode", /\$20\.00 CAD/.test(panel) && /\$16\.00/.test(panel) && /\$4\.00/.test(panel) && /test mode/i.test(panel), panel.replace(/\s+/g, " ").slice(0, 140));
    check("nobody is asked before the hold", (await handoff.count()) === 0);
    await holdPanel.getByRole("button", { name: "Try a declined card" }).click();
    await holdPanel.getByRole("alert").waitFor({ timeout: 30000 });
    check("a declined card says so and holds nothing", /declined.*Nothing was held/i.test(await holdPanel.getByRole("alert").innerText()));
    await holdPanel.getByRole("button", { name: "Hold the reward" }).click();
    clock.lap("reward held");
  } else {
    console.log("SKIP  card hold (Stripe is off, or a stage card is set on this stack)");
  }

  // The Scout link appears under the requester's screen.
  await handoff.waitFor({ timeout: 120000 });
  const scoutHref = new URL(await handoff.getAttribute("href"), origin).toString();
  clock.lap("Scout link shown to the requester");
  check("Scout link is on the web origin", scoutHref.startsWith(origin + "/s/"));
  if (process.env.PARITY_SCREENSHOT_DIR) await requester.screenshot({ path: `${process.env.PARITY_SCREENSHOT_DIR}/parity-django-run.png` });

  // Scout phone: open, pick the first suggestion, vouch, copy the Helper link.
  await scout.goto(scoutHref, { waitUntil: "domcontentloaded" });
  await scout.locator("#vouch").waitFor({ timeout: 30000 });
  clock.lap("Scout page loaded");
  // Whoever is suggested first (recorded answers: Runbo Li; a live model decides for itself).
  const pickedHelper = ((await scout.locator('.pick[aria-pressed="true"] .pick-name').textContent()) ?? "").trim();
  check("the Scout is offered someone from their own contacts", pickedHelper.length > 0, pickedHelper);
  const vouch = scout.getByRole("button", { name: /^Vouch/ });
  await scout.locator("#vouch").fill("Great at this, and he owes me one.");
  const vouchBox = await vouch.boundingBox();
  check("Vouch button is a >=44px tap target", vouchBox.height >= 44, `${Math.round(vouchBox.height)}px`);
  await vouch.tap();
  const copy = scout.getByRole("button", { name: /Copy the link/ });
  // A live model may ask the Scout one question about the vouch. A second tap always goes through.
  const asked = scout.locator('p.helper-text[role="status"]');
  await copy.or(asked).first().waitFor({ timeout: 60000 });
  if (!(await copy.isVisible())) {
    console.log(`NOTE  QuestMaster asked the Scout: ${(await asked.first().innerText()).slice(0, 120)}`);
    await vouch.tap();
    await copy.waitFor({ timeout: 60000 });
  }
  clock.lap("Scout vouched");
  await copy.tap();
  await scout.getByRole("button", { name: /Link copied|Sent/ }).waitFor({ timeout: 15000 });
  let helperHref = await scout.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  if (!helperHref) helperHref = await scout.getByRole("link", { name: "Helper link" }).getAttribute("href");
  helperHref = new URL(helperHref, origin);
  helperHref = origin + helperHref.pathname;
  clock.lap("Scout copied the Helper link");
  check("Helper link is /h/<token>", /\/h\/[^/]+$/.test(helperHref), helperHref.replace(/[A-Za-z0-9_-]{12,}/, "…"));

  // The Scout explicitly supplies the same copied link to the stage; no Helper token is in the quest stream.
  const stage = await requesterContext.newPage();
  const stagePath = await requester.getByRole("link", { name: "Stage view" }).getAttribute("href");
  await stage.goto(origin + stagePath, { waitUntil: "domcontentloaded" });
  await stage.getByText("Show Helper QR").waitFor({ timeout: 30000 });
  await stage.getByText("Show Helper QR").click();
  await stage.getByLabel("Paste the link the Scout copied").fill(helperHref);
  await stage.getByRole("button", { name: "Show QR" }).click();
  const stageCode = stage.locator('.stage-qr [role="img"]');
  await stageCode.waitFor({ timeout: 30000 });
  check("stage QR carries the Scout's Helper link", await stageCode.getAttribute("data-href") === helperHref);
  if (process.env.PARITY_SCREENSHOT_DIR) await stage.screenshot({ path: `${process.env.PARITY_SCREENSHOT_DIR}/parity-django-stage.png` });

  // Helper phone: open it, double tap yes (a second tap must not break it).
  await helper.goto(helperHref, { waitUntil: "domcontentloaded" });
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor({ timeout: 30000 });
  const yesBox = await yes.boundingBox();
  check("Yes button is a >=44px tap target", yesBox.height >= 44, `${Math.round(yesBox.height)}px`);
  await yes.evaluate((el) => { el.click(); el.click(); }); // a double tap: two clicks before the page can redraw
  await helper.locator("#pin").waitFor({ timeout: 30000 });
  clock.lap("Helper said yes");
  await stageCode.waitFor({ state: "hidden", timeout: 30000 });
  check("stage QR disappears after the Helper answers", true);
  check("double tap on Yes still lands on the PIN step", (await helper.getByText("Already taken or expired.").count()) === 0);

  // Requester reads the PIN; Helper types it (wrong first, then right, then a double tap).
  const pinNode = requester.locator(".pin-code");
  await pinNode.waitFor({ timeout: 60000 });
  const pin = ((await pinNode.textContent()) ?? "").trim();
  clock.lap("requester sees the PIN");
  check("PIN is six digits", /^\d{6}$/.test(pin));
  const wrong = pin === "000000" ? "111111" : "000000";
  await helper.locator("#pin").fill(wrong);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  await helper.getByText("That PIN is wrong.").waitFor({ timeout: 10000 });
  clock.lap("wrong PIN refused");
  await helper.locator("#pin").fill(pin);
  const checkIn = helper.getByRole("button", { name: /^Check in/ });
  await checkIn.evaluate((el) => { el.click(); el.click(); });
  const happened = helper.getByRole("button", { name: /It happened/ });
  await happened.waitFor({ timeout: 30000 });
  clock.lap("Helper checked in");

  // Both confirm; the quest completes and the receipt shows up.
  const requesterHappened = requester.getByRole("button", { name: "It happened" });
  await requesterHappened.waitFor({ timeout: 30000 });
  clock.lap("requester sees 'It happened'");
  await happened.tap();
  await requesterHappened.click();
  clock.lap("both confirmed");
  await helper.getByRole("heading", { name: "Thank you." }).waitFor({ timeout: 30000 });
  clock.lap("Helper sees Thank you");
  const receipt = requester.getByRole("link", { name: /Receipt/ });
  await receipt.waitFor({ timeout: 30000 });
  clock.lap("requester sees Receipt (quest completed)");
  await receipt.click();
  await requester.waitForURL(/\/receipt/);
  const text = await requester.locator("body").innerText();
  check("receipt shows a split", /\$\d+\.\d\d/.test(text), text.replace(/\s+/g, " ").slice(0, 160));
  // The receipt is the backend's own record of this quest, not values carried in the link.
  check("receipt is read from the backend by quest id", /\/receipt\?quest=q_[0-9a-f]{16}$/.test(requester.url()), requester.url());
  check("receipt names the real Scout and the Helper they picked", text.includes("Adarsh") && text.includes(pickedHelper), pickedHelper);
  if (process.env.PARITY_SCREENSHOT_DIR) await requester.screenshot({ path: `${process.env.PARITY_SCREENSHOT_DIR}/parity-django-receipt.png` });
  check("receipt shows the Scout's own vouch", text.includes("Great at this, and he owes me one."));
  check("receipt shows the check-in and both confirmations", /Checked in \(PIN\)/.test(text) && (text.match(/confirmed/g) ?? []).length >= 2);
  check("receipt marks every amount as test money", (text.match(/test money/gi) ?? []).length >= 3);
  check("no AI stand-in mark on a run people answered", (await requester.locator(".stand-in").count()) === 0);
  check("the Helper's thank-you marks the share as test money", /test money/i.test(await helper.locator("body").innerText()));

  // With Stripe on (test keys, or scripts/fake-stripe.py), the Helper claims the share from the same link.
  const claim = helper.getByRole("button", { name: /Claim your reward/ });
  if (await claim.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
    // Right after both confirm the share reads "on its way" while the card is charged; with no account to send it to, it then waits.
    await helper.getByText(/Helper share: .* · unclaimed/).waitFor({ timeout: 30000 });
    check("before claiming, the share is shown as unclaimed", true);
    await claim.tap();
    // The local fake finishes onboarding in one redirect. Real Stripe shows its own hosted form, which a person fills in.
    const where = await Promise.race([
      helper.waitForURL(/\/stripe\/return\?state=done/, { timeout: 45000 }).then(() => "returned"),
      helper.waitForURL(/^https:\/\/[\w.-]*stripe\.com\//, { timeout: 45000 }).then(() => "stripe"),
    ]);
    if (where === "stripe") {
      clock.lap("Helper on Stripe's hosted onboarding");
      check("the claim opens Stripe's own onboarding (test mode)", new URL(helper.url()).hostname.endsWith("stripe.com"), new URL(helper.url()).hostname);
      console.log("SKIP  finishing the claim (Stripe's hosted form is filled in by a person)");
    } else {
      clock.lap("Helper back from Stripe onboarding");
      await helper.getByRole("link", { name: /Back to your reward/ }).tap();
      await helper.getByText(/Helper share: .* · sent/).waitFor({ timeout: 30000 });
      clock.lap("Helper's share sent");
      check("after claiming, no claim button is left", (await helper.getByRole("button", { name: /Claim|Finish claiming/ }).count()) === 0);
      await requester.reload({ waitUntil: "networkidle" });
      check("receipt shows the Helper's Stripe test transfer", /Helper transfer \(Stripe test\)\s*tr_/.test(await requester.locator("body").innerText()));
    }
  } else if (/Helper share: .* · sent/.test(await helper.locator("body").innerText())) {
    console.log("SKIP  Helper claim (this Helper already connected Stripe: the share was sent without a claim)");
  } else {
    console.log("SKIP  Helper claim (Stripe is off on this stack)");
  }

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nDJANGO RUN PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nDJANGO RUN FAIL:", error.message);
} finally {
  await browser?.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
