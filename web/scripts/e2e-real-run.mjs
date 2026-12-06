// The genuine two-hop run, rehearsed with every message delivered to a local sink instead of a phone.
//
//   cd web && npm run e2e:real          (boots its own stack; needs uv, Python 3, Chrome, and a web build or a minute to make one)
//
// Emma (laptop) types the ask. Liam, the Scout, gets a text and is never handed a link by the requester's screen:
// his phone opens the link out of that text. He sets himself up first (his phone number, Sofia in his contacts, payouts),
// vouches for Sofia from his own contacts and taps "Send it for me". Sofia, the Helper, opens the link out of the text
// that sent. She says yes, checks in with the PIN, both confirm, and the reward is held, charged and sent to both of them.
// Nothing reaches a real person: Resend and Twilio are the sink in scripts/fake-delivery.py, Stripe is scripts/fake-stripe.py,
// and every name, number and address below is made up.
import { laptop, launch, phone, stopwatch, table } from "./e2e-lib.mjs";
import { bootRealStack, outbox, waitForLink } from "../../scripts/real-run-lib.mjs";

// 555-01xx numbers are reserved for fiction.
const LIAM_PHONE = "+14165550142";
const SOFIA_PHONE = "+14165550177";
const clock = stopwatch();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};
const mask = (text) => text.replace(/[A-Za-z0-9_-]{16,}/g, "…");

let stack;
let browser;
let failed = null;
try {
  stack = await bootRealStack();
  const origin = stack.webOrigin;
  console.log(`stack: ${origin}`);
  browser = await launch();
  const requester = await (await browser.newContext(laptop)).newPage();
  const scout = await (await browser.newContext({ ...phone })).newPage();
  const helper = await (await browser.newContext({ ...phone })).newPage();
  clock.lap("stack up");

  // --- Liam's setup, on his phone: his number, Sofia among his contacts, payouts. ---
  await scout.goto(origin + "/onboarding", { waitUntil: "domcontentloaded" });
  await scout.getByRole("button", { name: /Continue as Liam/ }).tap();
  const state = (step) => scout.locator(`section[aria-labelledby="step-${step}"] .setup-state`);
  await state("contacts").filter({ hasText: /contact|None yet/ }).waitFor({ timeout: 30000 });
  // Start from an empty address book, then add Sofia by hand, the way he would on his own phone.
  await scout.getByRole("button", { name: "Delete my contacts" }).tap();
  await scout.getByRole("button", { name: "Yes, delete" }).tap();
  await state("contacts").filter({ hasText: "None yet." }).waitFor({ timeout: 30000 });
  await scout.getByRole("button", { name: /Add someone by hand/ }).tap();
  await scout.locator("#contact-name").fill("Sofia Reyes");
  await scout.locator("#contact-reach").fill(SOFIA_PHONE);
  await scout.locator("#contact-also").fill("sofia.rehearsal@example.com");
  await scout.locator("#contact-title").fill("CEO");
  await scout.locator("#contact-company").fill("Northwind Labs");
  await scout.getByRole("button", { name: /^Add/ }).last().tap();
  await scout.getByText("Added Sofia Reyes.").waitFor({ timeout: 30000 });
  // Her name is what the texts say; an emailed-code sign-in would have named her after her address.
  await scout.locator("#my-name").fill("Liam P");
  await scout.getByRole("button", { name: /Save name/ }).tap();
  await scout.getByText(/Signed in as Liam P\./).waitFor({ timeout: 30000 });
  await scout.locator("#my-name").fill("Liam Patel");
  await scout.getByRole("button", { name: /Save name/ }).tap();
  await scout.getByText(/Signed in as Liam Patel\./).waitFor({ timeout: 30000 });
  await scout.locator("#my-phone").fill(LIAM_PHONE);
  await scout.getByRole("button", { name: /Save number/ }).tap();
  await scout.getByText("Saved.").waitFor({ timeout: 30000 });
  const connect = scout.getByRole("button", { name: /Connect Stripe|Finish connecting Stripe/ });
  await connect.tap();
  await scout.waitForURL(/\/stripe\/return\?state=done/, { timeout: 45000 });
  await scout.getByRole("link", { name: /Back to your setup/ }).tap();
  await state("payouts").filter({ hasText: "Stripe is connected." }).waitFor({ timeout: 30000 });
  check("Liam is set up: Sofia in his contacts, his number saved, payouts connected", true);
  clock.lap("Liam set up");
  // The consent that lets Emma's quests reach him is switched on in the seeded state; say so out loud.
  await scout.reload({ waitUntil: "domcontentloaded" });
  check("Liam lets Emma's quests come to him", await scout.getByRole("checkbox", { name: /Let Emma.s quests come to me/ }).isChecked());

  // --- Emma types the ask. ---
  await requester.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill("An intro to a founder or CEO, for a short chat");
  await requester.getByRole("button", { name: "Start" }).click();
  clock.lap("requester sent the ask");
  await requester.getByText("Live run").waitFor();

  // With Stripe on, the reward is held on a test card before anyone is asked.
  const holdPanel = requester.locator('aside[aria-label="Hold the reward"]');
  await holdPanel.waitFor({ timeout: 120000 });
  check("nobody is texted before the hold", (await outbox(stack.sink)).filter((m) => /\/s\//.test(m.text)).length === 0);
  await holdPanel.getByRole("button", { name: "Hold the reward" }).click();
  clock.lap("reward held");

  // --- Liam gets the text. The link comes out of the message, not out of Emma's screen. ---
  const scoutText = await waitForLink(stack.sink, { to: LIAM_PHONE, kind: "s" });
  clock.lap("Scout text delivered");
  check("the Scout link went to Liam's phone by text", scoutText.message.channel === "SMS");
  check("the text names Emma and the ask", /Emma/.test(scoutText.message.text) && /founder or CEO/i.test(scoutText.message.text));
  check("the Scout was texted once", (await outbox(stack.sink)).filter((m) => /\/s\//.test(m.text)).length === 1);

  await scout.goto(origin + scoutText.path, { waitUntil: "domcontentloaded" });
  await scout.locator("#vouch").waitFor({ timeout: 30000 });
  const offered = ((await scout.locator('.pick[aria-pressed="true"] .pick-name').textContent()) ?? "").trim();
  check("Liam is offered Sofia, from his own contacts", offered === "Sofia Reyes", offered);
  const vouchWords = "Sofia is the person for this, and she will make time for you.";
  await scout.locator("#vouch").fill(vouchWords);
  await scout.getByRole("button", { name: /^Vouch/ }).tap();
  const sendForMe = scout.getByRole("button", { name: /Send it for me/ });
  await sendForMe.waitFor({ timeout: 60000 });
  clock.lap("Liam vouched");
  await sendForMe.tap();
  await scout.getByRole("button", { name: /^Sent/ }).waitFor({ timeout: 30000 });
  clock.lap("Liam sent it");

  // --- Sofia gets the invite on her phone and opens it. ---
  const invite = await waitForLink(stack.sink, { to: SOFIA_PHONE, kind: "h" });
  clock.lap("Helper text delivered");
  check("Sofia's invite went to her phone by text", invite.message.channel === "SMS");
  check("it says who referred her and for whom", /Liam/.test(invite.message.text) && /Emma/.test(invite.message.text));
  check("it carries no one's number or address", !/@|\+?\d{10,}/.test(invite.message.text.replace(/https?:\/\/\S+/g, "")));
  check("it says Stripe test mode next to the amount, or has no amount", !/\$\d/.test(invite.message.text) || /test mode/i.test(invite.message.text));

  await helper.goto(origin + invite.path, { waitUntil: "domcontentloaded" });
  const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor({ timeout: 30000 });
  check("Sofia sees Liam's own words", (await helper.locator("body").innerText()).includes(vouchWords));
  await yes.tap();
  await helper.locator("#pin").waitFor({ timeout: 30000 });
  clock.lap("Sofia said yes");

  // --- They check in, both confirm. ---
  const pinNode = requester.locator(".pin-code");
  await pinNode.waitFor({ timeout: 60000 });
  const pin = ((await pinNode.textContent()) ?? "").trim();
  check("Emma's screen shows a six-digit PIN", /^\d{6}$/.test(pin));
  await helper.locator("#pin").fill(pin);
  await helper.getByRole("button", { name: /^Check in/ }).tap();
  const happened = helper.getByRole("button", { name: /It happened/ });
  await happened.waitFor({ timeout: 30000 });
  clock.lap("Sofia checked in");
  const requesterHappened = requester.getByRole("button", { name: "It happened" });
  await requesterHappened.waitFor({ timeout: 30000 });
  await happened.tap();
  await requesterHappened.click();
  clock.lap("both confirmed");
  await helper.getByRole("heading", { name: "Thank you." }).waitFor({ timeout: 30000 });

  // --- The split pays out: Sofia claims from her link, Liam's share goes to his connected account. ---
  const claim = helper.getByRole("button", { name: /Claim your reward/ });
  await claim.waitFor({ timeout: 30000 });
  await helper.getByText(/Helper share: .* · unclaimed/).waitFor({ timeout: 30000 });
  await claim.tap();
  await helper.waitForURL(/\/stripe\/return\?state=done/, { timeout: 45000 });
  await helper.getByRole("link", { name: /Back to your reward/ }).tap();
  await helper.getByText(/Helper share: .* · sent/).waitFor({ timeout: 30000 });
  clock.lap("Sofia's share sent");

  const receipt = requester.getByRole("link", { name: /Receipt/ });
  await receipt.waitFor({ timeout: 30000 });
  await receipt.click();
  await requester.waitForURL(/\/receipt/);
  await requester.getByText(/Helper transfer \(Stripe test\)\s*tr_/).waitFor({ timeout: 45000 }).catch(() => {});
  await requester.reload({ waitUntil: "networkidle" });
  const text = await requester.locator("body").innerText();
  check("the receipt names Liam and Sofia and Liam's own vouch", text.includes("Liam Patel") && text.includes("Sofia Reyes") && text.includes(vouchWords));
  check("both people were paid by Stripe test transfer", /Helper transfer \(Stripe test\)\s*tr_/.test(text) && /Scout transfer \(Stripe test\)\s*tr_/.test(text));
  check("no AI stand-in anywhere on a run people answered", (await requester.locator(".stand-in").count()) === 0 && !/AI stand-in/i.test(text));
  check("every amount is marked test money", (text.match(/test money/gi) ?? []).length >= 3);

  const sent = await outbox(stack.sink);
  console.log(`\nmessages through the sink: ${sent.map((m) => `${m.channel} "${mask(m.text).slice(0, 60)}…"`).join("; ")}`);
  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nREAL RUN (LOCAL SINK) PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nREAL RUN FAIL:", error.message);
  if (stack) console.error("\nlast log lines:\n" + stack.logs.slice(-40).join("").slice(-3000));
} finally {
  await browser?.close().catch(() => {});
  stack?.close();
}
process.exit(failed ? 1 : 0);
