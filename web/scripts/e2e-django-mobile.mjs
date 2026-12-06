// Mobile reliability on the Django stack: the Scout page, the Helper page and the /c/<code> QR check-in, on an iPhone-shaped context.
//   DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django-mobile
// Needs the stack from scripts/e2e-django.mjs. Each test is its own quest.
import { laptop, launch, phone, phoneAudit, startDjangoQuest, stopwatch, throttle } from "./e2e-lib.mjs";

const origin = process.env.DJANGO_WEB_URL?.replace(/\/+$/, "");
if (!origin) {
  console.error("Set DJANGO_WEB_URL to the web origin running with ONEAWAY_BACKEND=django, for example http://192.168.1.20:3000");
  process.exit(2);
}
const results = [];
const numbers = {};
const expect = (ok, message) => { if (!ok) throw new Error(message); };
async function test(name, body) {
  if (process.env.E2E_ONLY && !new RegExp(process.env.E2E_ONLY, "i").test(name)) return;
  const clock = stopwatch();
  try {
    await body(clock);
    results.push({ name, ok: true });
    console.log(`PASS  ${name}  (${(clock.total() / 1000).toFixed(1)} s)`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`FAIL  ${name}  ${error.message.split("\n")[0]}`);
  }
}

const browser = await launch();
async function actors() {
  const make = async (options) => { const context = await browser.newContext(options); await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin }).catch(() => {}); return { context, page: await context.newPage() }; };
  const [requester, scout, helper, scanner] = await Promise.all([make(laptop), make(phone), make(phone), make(phone)]);
  return { requester: requester.page, scout: scout.page, helper: helper.page, scanner: scanner.page, contexts: { requester: requester.context, scout: scout.context, helper: helper.context, scanner: scanner.context } };
}
async function toAccepted(a) {
  const { helperHref } = await startDjangoQuest(a.requester, a.scout, origin);
  await a.helper.goto(helperHref, { waitUntil: "domcontentloaded" });
  const yes = a.helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor({ timeout: 30000 });
  await yes.tap();
  await a.helper.locator("#pin").waitFor({ timeout: 30000 });
  return helperHref;
}

try {
  await test("QR check-in: /c/<code> on another phone, double tap checks in once, the same code again is a yes", async () => {
    const a = await actors();
    const codeResponse = a.requester.waitForResponse((r) => /\/checkin-code$/.test(r.url()) && r.ok(), { timeout: 120000 });
    await toAccepted(a);
    const scanUrl = (await (await codeResponse).json()).url;
    expect(typeof scanUrl === "string" && /\/c\/[^/]+$/.test(scanUrl), "the requester got no /c/<code> link");
    const target = origin + new URL(scanUrl).pathname;
    await a.scanner.goto(target, { waitUntil: "domcontentloaded" });
    const button = a.scanner.getByRole("button", { name: /^Check in/ });
    await button.waitFor();
    expect((await a.scanner.getByText("You’re checked in.").count()) === 0, "opening the page checked in without a tap");
    await button.evaluate((el) => { el.click(); el.click(); });
    await a.scanner.getByRole("heading", { name: /checked in/i }).waitFor({ timeout: 15000 });
    await a.scanner.reload({ waitUntil: "domcontentloaded" });
    await a.scanner.getByRole("button", { name: /^Check in/ }).tap();
    await a.scanner.getByRole("heading", { name: /checked in/i }).waitFor({ timeout: 15000 });
    await a.helper.getByRole("button", { name: /It happened/ }).waitFor({ timeout: 15000 });
    await a.requester.getByRole("button", { name: "It happened" }).waitFor({ timeout: 30000 });
  });

  await test("Helper phone offline during a check-in, then back: the page rebuilds from the server on return", async (clock) => {
    const a = await actors();
    const codeResponse = a.requester.waitForResponse((r) => /\/checkin-code$/.test(r.url()) && r.ok(), { timeout: 120000 });
    await toAccepted(a);
    const scanUrl = (await (await codeResponse).json()).url;
    await a.contexts.helper.setOffline(true);
    await a.scanner.goto(origin + new URL(scanUrl).pathname, { waitUntil: "domcontentloaded" });
    await a.scanner.getByRole("button", { name: /^Check in/ }).tap();
    await a.scanner.getByRole("heading", { name: /checked in/i }).waitFor({ timeout: 15000 });
    await a.helper.waitForTimeout(4000);
    expect((await a.helper.getByRole("button", { name: /It happened/ }).count()) === 0, "an offline phone cannot have heard");
    await a.contexts.helper.setOffline(false);
    const back = clock.lap("online again");
    await a.helper.getByRole("button", { name: /It happened/ }).waitFor({ timeout: 6000 });
    numbers.helperCatchUpMs = clock.lap("Helper page current") - back;
  });

  await test("Scout page: double tap on Vouch and on Copy goes out once", async () => {
    const a = await actors();
    await startDjangoQuest(a.requester, a.scout, origin, { scoutOnly: true });
    await a.scout.locator("#vouch").fill("Great at this.");
    await a.scout.getByRole("button", { name: /^Vouch/ }).evaluate((el) => { el.click(); el.click(); });
    const copy = a.scout.getByRole("button", { name: /Copy the link/ });
    await copy.waitFor({ timeout: 15000 });
    expect((await a.scout.getByText(/Didn.t go through/).count()) === 0, "a second Vouch tap showed an error");
    await copy.evaluate((el) => { el.click(); el.click(); });
    await a.scout.getByRole("button", { name: /Link copied|Sent/ }).waitFor({ timeout: 15000 });
    expect((await a.scout.getByText(/Didn.t go through/).count()) === 0, "a second Copy tap showed an error");
  });

  await test("Scout page: pick someone else from their own contacts", async () => {
    const a = await actors();
    await startDjangoQuest(a.requester, a.scout, origin, { scoutOnly: true });
    const suggested = await a.scout.locator('ul[aria-label="Who could help"] .pick-name').allTextContents();
    await a.scout.getByRole("button", { name: "Someone else I know" }).tap();
    await a.scout.locator("#contact-search").fill("a");
    const found = a.scout.locator('ul[aria-label="Your contacts"] .pick');
    await found.first().waitFor({ timeout: 15000 });
    const name = ((await found.first().locator(".pick-name").textContent()) ?? "").trim();
    expect(name && !suggested.includes(name), `search offered ${name || "nothing"}, already a suggestion`);
    const shown = await a.scout.locator(".stub").innerText();
    expect(!/@|\+?\d{7,}/.test(shown), "the Scout page shows an email or a phone number");
    await found.first().tap();
    expect((await a.scout.locator('.pick[aria-pressed="true"] .pick-name').textContent())?.trim() === name, "the found contact is not the pick");
    await a.scout.locator("#vouch").fill("Knows this cold.");
    await a.scout.getByRole("button", { name: /^Vouch/ }).tap();
    await a.scout.getByRole("button", { name: /Copy the link/ }).waitFor({ timeout: 15000 });
    // The requester's screen names the person the Scout chose, not the first suggestion.
    await a.requester.getByText(new RegExp(name.split(" ")[0])).first().waitFor({ timeout: 30000 });
  });

  await test("Scout page: someone not in their contacts", async () => {
    const a = await actors();
    await startDjangoQuest(a.requester, a.scout, origin, { scoutOnly: true });
    await a.scout.getByRole("button", { name: "Not in my contacts" }).tap();
    const vouch = a.scout.getByRole("button", { name: /^Vouch/ });
    await a.scout.locator("#vouch").fill("My old co-founder, perfect for this.");
    expect(await vouch.isDisabled(), "Vouch is enabled before a name and a way to reach them");
    await a.scout.locator("#new-name").fill("Morgan Vale");
    await a.scout.locator("#new-reach").fill("not-an-address");
    await vouch.tap();
    await a.scout.getByText("Give a name and a valid email or phone.").waitFor({ timeout: 15000 });
    await a.scout.locator("#new-reach").fill("morgan.vale@example.com");
    await vouch.tap();
    await a.scout.getByRole("button", { name: /Copy the link/ }).waitFor({ timeout: 15000 });
    await a.requester.getByText(/Morgan/).first().waitFor({ timeout: 30000 });
    const seen = await a.requester.locator("body").innerText();
    expect(!seen.includes("morgan.vale@example.com"), "the requester's screen shows the new person's email");
  });

  await test("Scout passes: the requester's screen moves on and shows the next Scout's link", async () => {
    const a = await actors();
    // A second Scout for the requester: Jimmy (a seeded friend) adds one contact and lets Rayan's quests come to him.
    const api = (path, method = "GET", data) => a.scanner.request.fetch(origin + path, { method, data, headers: data ? { "Content-Type": "application/json" } : undefined });
    const signedIn = await api("/api/session", "POST", { persona: "demo_jimmy" });
    if (!signedIn.ok()) throw new Error("No test personas on this stack (is Supabase configured on the web?)");
    const rayan = (await (await api("/api/me/consents")).json()).find((row) => row.requester.display_name === "Rayan")?.requester.id;
    expect(Boolean(rayan), "Jimmy and Rayan are not friends in this seed");
    await api("/api/me/contacts", "POST", { name: "Dana Park", email: "dana.park@example.com", title: "Camera operator" });
    await api(`/api/me/consents/${rayan}`, "PATCH", { routing_allowed: true });
    try {
      await startDjangoQuest(a.requester, a.scout, origin, { scoutOnly: true });
      const title = a.requester.locator('aside[aria-label="Scout link"] .handoff-title');
      const link = a.requester.locator('aside[aria-label="Scout link"] a.handoff-link');
      const first = { title: await title.innerText(), href: await link.getAttribute("href") };
      await a.scout.getByRole("button", { name: "Can’t help" }).tap();
      await a.scout.getByText("Thanks. We’ll try someone else.").waitFor({ timeout: 15000 });
      await title.filter({ hasText: /Trying someone else\. Send this to Jimmy/ }).waitFor({ timeout: 30000 });
      const second = await link.getAttribute("href");
      expect(second && second !== first.href, "the link on screen is still the first Scout's");
      // The new link opens the second Scout's own page; the first Scout's link has moved on.
      await a.helper.goto(origin + second, { waitUntil: "domcontentloaded" });
      await a.helper.locator("#vouch").waitFor({ timeout: 30000 });
      await a.scout.reload({ waitUntil: "domcontentloaded" });
      await a.scout.getByText(/moved on/).waitFor({ timeout: 30000 });
      expect(!/can.t help|declined|passed/i.test(await a.requester.locator("main").innerText()), "the requester's screen says why the first Scout passed");
    } finally {
      // Leave the seed as it was.
      await api(`/api/me/consents/${rayan}`, "PATCH", { routing_allowed: false });
      await api("/api/me/contacts", "DELETE");
      await api("/api/session", "DELETE");
    }
  });

  await test("Requester changes the place, then cancels: the Scout's page follows both", async () => {
    const a = await actors();
    await startDjangoQuest(a.requester, a.scout, origin, { scoutOnly: true });
    await a.requester.getByRole("button", { name: "Change time or place" }).click();
    const save = a.requester.getByRole("button", { name: "Save" });
    expect(await save.isDisabled(), "Save is enabled with nothing to change");
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    await a.requester.locator("#new-when").fill(local);
    await a.requester.locator("#new-place").fill("Stan HQ lobby");
    await save.click();
    await a.requester.getByText("Changed. Anyone already asked was told.").waitFor({ timeout: 15000 });
    await a.scout.reload({ waitUntil: "domcontentloaded" });
    await a.scout.locator("#vouch").waitFor({ timeout: 30000 });
    const card = await a.scout.locator(".stub-detail").innerText();
    expect(/Stan HQ lobby/.test(card) && !/This week/.test(card), `the Scout's page does not show the new time and place: ${card.replace(/\s+/g, " ")}`);

    await a.requester.getByRole("button", { name: "Cancel quest" }).click();
    expect(await a.requester.getByText("Cancel for everyone?").isVisible(), "cancelling does not ask first");
    await a.requester.getByRole("button", { name: "Yes, cancel" }).click();
    await a.requester.getByRole("heading", { name: "Quest cancelled." }).waitFor({ timeout: 30000 });
    await a.scout.reload({ waitUntil: "domcontentloaded" });
    await a.scout.getByText(/moved on/).waitFor({ timeout: 30000 });
  });

  await test("Free quest: no money anywhere, from the Scout's page to the receipt", async () => {
    const a = await actors();
    // Created over the backend's API as the requester (the web's run screen always makes a cash quest).
    const backend = (process.env.DJANGO_API_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
    const api = async (path, method = "GET", data) => {
      const response = await a.scanner.request.fetch(backend + path, { method, data, headers: { "X-Dev-User": "demo_rayan", ...(data ? { "Content-Type": "application/json" } : {}) } });
      expect(response.ok(), `${method} ${path} -> ${response.status()}`);
      return response.json();
    };
    const quest = await api("/api/quests", "POST", { ask: "A 5-minute intro chat with a founder, at Stan HQ today", mode: "IRL", duration_minutes: 5, reward_type: "FREE" });
    await api(`/api/quests/${quest.id}/run`, "POST");
    let scoutLink = "";
    for (let i = 0; i < 20 && !scoutLink; i++) {
      const got = await a.scanner.request.fetch(`${backend}/api/quests/${quest.id}/scout-link`, { method: "POST", headers: { "X-Dev-User": "demo_rayan" } });
      if (got.ok()) scoutLink = (await got.json()).scout_link;
      else await a.scanner.waitForTimeout(500);
    }
    const money = /\$\d|test money|CAD/;

    await a.scout.goto(origin + new URL(scoutLink).pathname, { waitUntil: "domcontentloaded" });
    await a.scout.locator("#vouch").waitFor({ timeout: 30000 });
    const scoutPage = await a.scout.locator("main").innerText();
    expect(!money.test(scoutPage), `the Scout's page shows money: ${scoutPage.replace(/\s+/g, " ").slice(0, 200)}`);
    await a.scout.locator("#vouch").fill("Great at this.");
    await a.scout.getByRole("button", { name: /^Vouch/ }).tap();
    await a.scout.getByRole("button", { name: /Copy the link/ }).tap();
    await a.scout.getByRole("button", { name: /Link copied|Sent/ }).waitFor({ timeout: 15000 });
    const helperHref = await a.scout.getByRole("link", { name: "Helper link" }).getAttribute("href");

    await a.helper.goto(origin + new URL(helperHref, origin).pathname, { waitUntil: "domcontentloaded" });
    const yes = a.helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.waitFor({ timeout: 30000 });
    const helperCard = await a.helper.locator("main").innerText();
    expect(!money.test(helperCard), `the Helper's page shows money: ${helperCard.replace(/\s+/g, " ").slice(0, 200)}`);
    await yes.tap();
    await a.helper.locator("#pin").waitFor({ timeout: 30000 });
    const { pin } = await api(`/api/quests/${quest.id}/checkin-code`, "POST");
    await a.helper.locator("#pin").fill(pin);
    await a.helper.getByRole("button", { name: /^Check in/ }).tap();
    await a.helper.getByRole("button", { name: /It happened/ }).tap();
    await api(`/api/quests/${quest.id}/confirm`, "POST", { done: true });
    await a.helper.getByRole("heading", { name: "Thank you." }).waitFor({ timeout: 30000 });
    const thanks = await a.helper.locator("main").innerText();
    expect(!money.test(thanks) && !/Claim/.test(thanks), `the Helper's thank-you shows money or a claim: ${thanks.replace(/\s+/g, " ").slice(0, 200)}`);

    const webId = "q_" + quest.id.replace(/-/g, "").slice(0, 16);
    await a.requester.goto(`${origin}/receipt?quest=${webId}`, { waitUntil: "networkidle" });
    const receipt = await a.requester.locator("main").innerText();
    expect(/One hop away/.test(receipt), `the receipt didn't load: ${receipt.slice(0, 120)}`);
    expect(!money.test(receipt), `the receipt shows money: ${receipt.replace(/\s+/g, " ").slice(0, 300)}`);
  });

  await test("slow 3G: Scout page and Helper page open and work", async (clock) => {
    const a = await actors();
    await throttle(a.scout, "slow-3g");
    const { scoutHref } = await startDjangoQuest(a.requester, a.helper, origin, { scoutOnly: true }).then(async (r) => r);
    // startDjangoQuest opened the Scout page on `a.helper` (unthrottled); open it again on the throttled phone to time it.
    const began = Date.now();
    await a.scout.goto(scoutHref, { waitUntil: "domcontentloaded", timeout: 90000 });
    await a.scout.locator("#vouch").waitFor({ timeout: 90000 });
    numbers.scoutOpen3gMs = Date.now() - began;
    await a.scout.locator("#vouch").fill("Great at this.");
    await a.scout.getByRole("button", { name: /^Vouch/ }).tap();
    await a.scout.getByRole("button", { name: /Copy the link/ }).waitFor({ timeout: 60000 });
    clock.lap("Scout vouched on 3G");
  });

  await test("Scout, Helper and /c pages: no sideways scroll, 44px taps, 16px inputs", async () => {
    const a = await actors();
    const bad = [];
    const check = async (who, page) => {
      const audit = await phoneAudit(page);
      if (audit.sideways > 0) bad.push(`${who}: scrolls sideways by ${audit.sideways}px`);
      for (const item of audit.small) bad.push(`${who}: small tap target ${item}`);
      for (const item of audit.zoomy) bad.push(`${who}: iOS would zoom on ${item}`);
      if (!audit.viewportFit) bad.push(`${who}: no viewport-fit=cover`);
    };
    const codeResponse = a.requester.waitForResponse((r) => /\/checkin-code$/.test(r.url()) && r.ok(), { timeout: 120000 });
    const { helperHref } = await startDjangoQuest(a.requester, a.scout, origin);
    await check("scout (vouched)", a.scout);
    await a.helper.goto(helperHref, { waitUntil: "networkidle" });
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).waitFor({ timeout: 30000 });
    await check("helper (invite)", a.helper);
    await a.helper.getByRole("button", { name: /Yes, I.ll help/ }).tap();
    await a.helper.locator("#pin").waitFor({ timeout: 30000 });
    await check("helper (PIN)", a.helper);
    const scanUrl = (await (await codeResponse).json()).url;
    await a.scanner.goto(origin + new URL(scanUrl).pathname, { waitUntil: "networkidle" });
    await a.scanner.getByRole("button", { name: /^Check in/ }).waitFor();
    await check("/c/<code>", a.scanner);
    expect(bad.length === 0, bad.join("; "));
  });
} finally {
  await browser.close().catch(() => {});
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (Object.keys(numbers).length) console.log("numbers:", JSON.stringify(numbers));
for (const r of failed) console.log(`  FAIL ${r.name}: ${r.error}`);
process.exit(failed.length ? 1 : 0);
