// "I just met someone", headless, on the agent stack in SIMULATED mode (the stage demo's mode), with no keys (recorded fixtures).
//   operator    390px iPhone    opens /meet with the operator code, adds a person with one line, sees them listed
//   requester   1280px laptop   on http://localhost (never the LAN address), asks for exactly that kind of person
//   judge       390px iPhone    scans nothing: opens the Helper link the QR carries, taps yes, types the PIN
// Checks the three things this change promises:
//   1. the QR points at ONEAWAY_PUBLIC_ORIGIN, on the requester screen and on /stage, while the laptop's own pages never call it;
//   2. the person is routed to by name, the vouch is the typed line word for word, and nobody answers for them;
//   3. the page is built for a thumb, is a 404 without the code, and a reset takes the person out again.
//
//   npm run smoke:meet            (MEET_WAIT_MS=60000 is how long nobody taps; shorten it for a quick look)
import { bootAgentStack, laptop, launch, phone, phoneAudit, stopwatch, table } from "./e2e-lib.mjs";

const CODE = "stage-code-for-the-smoke";
const PUBLIC = "https://oneaway-room.example.test";
const WAIT_MS = Number(process.env.MEET_WAIT_MS || 60000);
const ask = "I need a robotics founder to look at my prototype";
const VOUCH = "Priya built the robot arm I told you about, and she is the one to ask.";

// The stack's web server reads these when it starts. The agent never sees them.
process.env.ONEAWAY_OPERATOR_CODE = CODE;
process.env.ONEAWAY_PUBLIC_ORIGIN = PUBLIC;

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

/** The agent's events for one quest as far as they have arrived: the stream is read for a moment, then dropped. */
async function agentEvents(agentOrigin, id) {
  const events = [];
  const response = await fetch(`${agentOrigin}/quests/${id}/events`, { signal: AbortSignal.timeout(2500) }).catch(() => null);
  if (!response?.body) return events;
  let text = "";
  try {
    for await (const chunk of response.body) text += Buffer.from(chunk).toString("utf8");
  } catch { /* the read window closed */ }
  for (const block of text.split("\n\n")) {
    const data = block.split("\n").find((line) => line.startsWith("data: "));
    if (data) { try { events.push(JSON.parse(data.slice(6))); } catch { /* a cut-off frame */ } }
  }
  return events;
}

async function meet() {
  const stack = await bootAgentStack({ mode: "simulated", extraEnv: { SIM_DELAY_MS: "3000", SIM_CHECKIN_MS: "1500", SIM_OPEN_GRACE_MS: "5000" } });
  stacks.push(stack);
  const lan = stack.webOrigin;
  const local = `http://localhost:${new URL(lan).port}`;
  console.log(`meet stack: ${lan}, the requester on ${local}`);

  const operator = await (await browser.newContext(phone)).newPage();
  const requester = await (await browser.newContext(laptop)).newPage();
  const room = await (await browser.newContext(laptop)).newPage();
  const judge = await (await browser.newContext(phone)).newPage();

  // The laptop's own pages must not depend on the tunnel: no request of theirs may go to the public address.
  const toPublic = [];
  for (const page of [requester, room]) page.on("request", (request) => { if (request.url().startsWith(PUBLIC)) toPublic.push(request.url()); });

  // 1. The page does not exist without the code.
  const wrong = await operator.goto(`${lan}/meet?code=nope`, { waitUntil: "domcontentloaded" });
  check("/meet with a wrong code is a 404", wrong.status() === 404);
  const bare = await operator.goto(`${lan}/meet`, { waitUntil: "domcontentloaded" });
  check("/meet with no code is a 404", bare.status() === 404);
  check("/api/meet with no code is a 404", (await fetch(`${lan}/api/meet`)).status === 404);
  check("/api/meet with a wrong code is a 404", (await fetch(`${lan}/api/meet`, { headers: { "x-operator-code": "nope" } })).status === 404);
  const mode = await (await fetch(`${lan}/api/mode`)).json();
  check("/api/mode names the public origin", mode.publicOrigin === PUBLIC, JSON.stringify(mode));

  // 2. The operator adds the person from a phone.
  await operator.goto(`${lan}/meet?code=${CODE}`, { waitUntil: "domcontentloaded" });
  await operator.locator("#meet-name").waitFor();
  await operator.locator('#meet-scout option').first().waitFor({ state: "attached", timeout: 15000 });
  check("the Scout picker starts on Jimmy Chung", (await operator.locator("#meet-scout option:checked").textContent()) === "Jimmy Chung");
  const audit = await phoneAudit(operator);
  check("one screen: no sideways scroll", audit.sideways <= 0, String(audit.sideways));
  check("every control is 44 px or more", audit.small.length === 0, audit.small.join(", "));
  check("every input is 16 px or more", audit.zoomy.length === 0, audit.zoomy.join(", "));
  await operator.locator("#meet-name").fill("Priya Raman");
  await operator.locator("#meet-role").fill("robotics founder");
  await operator.locator("#meet-vouch").fill(VOUCH);
  await operator.getByRole("button", { name: "Add" }).tap();
  await operator.getByText("Priya Raman is in.").waitFor({ timeout: 10000 });
  await operator.getByRole("button", { name: "Remove Priya Raman" }).waitFor();
  check("the person is listed with Remove", true);
  clock.lap("meet: person added");

  // 3. The requester asks for exactly that kind of person, on localhost.
  await requester.goto(local + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill(ask);
  await requester.getByRole("button", { name: "Start" }).click();
  const helperLink = requester.getByRole("link", { name: /Helper link/ });
  await helperLink.waitFor({ timeout: 120000 });
  const helperHref = new URL(await helperLink.getAttribute("href"), local);
  clock.lap("meet: Helper link visible");
  const stageHref = new URL(await requester.getByRole("link", { name: /^Stage/ }).getAttribute("href"), local);
  const questId = stageHref.pathname.split("/").at(-1);

  await requester.locator(".qr-dock .invite-qr-code").waitFor({ timeout: 30000 });
  const encoded = await requester.locator(".qr-dock .invite-qr-code").getAttribute("data-href");
  check("the requester's QR encodes the public origin and the same query", encoded === `${PUBLIC}${helperHref.pathname}${helperHref.search}`, encoded);
  clock.lap("meet: QR up");
  await room.goto(stageHref.toString(), { waitUntil: "domcontentloaded" });
  await room.locator(".stage-qr .invite-qr-code").waitFor({ timeout: 30000 });
  // The stage builds its link with fewer terms than the requester screen (no share, place or time), as it always has.
  const onStage = new URL((await room.locator(".stage-qr .invite-qr-code").getAttribute("data-href")) ?? "");
  check("/stage encodes the public origin and the same invite", onStage.origin === PUBLIC && onStage.pathname === "/helper" && onStage.searchParams.get("token") === helperHref.searchParams.get("token"), onStage.origin + onStage.pathname);

  const body = await requester.locator("body").innerText();
  check("the route names the person", /Jimmy/.test(body) && /Priya/.test(body), body.replace(/\s+/g, " ").slice(0, 120));
  await requester.locator(".draft-vouch").filter({ hasText: VOUCH }).waitFor({ timeout: 15000 });
  check("the vouch shown is the typed line, word for word", true);
  check("the typed vouch carries no AI mark", (await requester.locator(".draft-vouch .stand-in").count()) === 0);
  check("the stage names who it is waiting for", /Waiting for Priya/.test(await room.locator(".stage-headline").innerText()));
  check("the stage's quote carries no AI mark", (await room.locator(".stage-detail .stand-in").count()) === 0);

  // 4. Nobody taps: nobody answers for them.
  await requester.waitForTimeout(WAIT_MS);
  const quest = await (await fetch(`${stack.agentOrigin}/quests/${questId}`)).json();
  check(`still waiting after ${WAIT_MS / 1000} s`, quest.status === "NOMINATED", quest.status);
  const events = await agentEvents(stack.agentOrigin, questId);
  const invite = events.find((event) => event.stage === "invite");
  check("the invite says a person answers", invite?.evidence?.mode === "human" && invite?.evidence?.vouch_by === "scout");
  check("no stand-in accepted", !events.some((event) => event.stage === "accept"));
  check("no PIN and no receipt on the requester", (await requester.locator(".pin-code").count()) === 0 && (await requester.getByRole("link", { name: /Receipt/ }).count()) === 0);

  // 5. The judge's phone opens the link the QR carries, says yes, and types the PIN.
  await judge.goto(`${lan}${helperHref.pathname}${helperHref.search}`, { waitUntil: "domcontentloaded" });
  const yes = judge.getByRole("button", { name: /Yes, I.ll help/ });
  await yes.waitFor();
  await yes.tap();
  await judge.getByRole("button", { name: /You.re in/ }).waitFor({ timeout: 15000 });
  clock.lap("meet: phone tapped yes");
  const pinNode = requester.locator(".pin-code");
  await pinNode.waitFor({ timeout: 30000 });
  const pin = ((await pinNode.textContent()) ?? "").trim();
  check("PIN is six digits, shown only after the yes", /^\d{6}$/.test(pin), pin.replace(/\d/g, "•"));
  check("the room's headline carries the name", /Priya/.test(await room.locator(".stage-headline").innerText()));
  await judge.locator("#pin").fill(pin);
  await judge.getByRole("button", { name: /^Check in/ }).tap();
  await judge.getByRole("button", { name: /Checked in/ }).waitFor({ timeout: 15000 });
  const receipt = requester.getByRole("link", { name: /Receipt/ });
  await receipt.waitFor({ timeout: 30000 });
  await receipt.click();
  await requester.waitForURL(/\/receipt/);
  const text = await requester.locator("body").innerText();
  check("the receipt carries their name and the 80/20 split", /Priya/.test(text) && /\$16\.00/.test(text) && /\$4\.00/.test(text), text.replace(/\s+/g, " ").slice(0, 160));
  await room.locator('main.stage[data-done="true"]').waitFor({ timeout: 30000 });
  check("/stage shows the finished quest", true);
  clock.lap("meet: receipt");
  check("the laptop's own pages made no request to the public address", toPublic.length === 0, toPublic.join(", "));

  // 6. Remove one person by hand, then reset takes the rest.
  await operator.goto(`${lan}/meet?code=${CODE}`, { waitUntil: "domcontentloaded" });
  await operator.getByRole("button", { name: "Remove Priya Raman" }).waitFor();
  await operator.getByRole("button", { name: "Remove Priya Raman" }).tap();
  await operator.getByText("Nobody added yet.").waitFor({ timeout: 10000 });
  check("Remove takes the person out", true);
  await operator.locator("#meet-name").fill("Temp Guest");
  await operator.locator("#meet-role").fill("welder");
  await operator.getByRole("button", { name: "Add" }).tap();
  await operator.getByRole("button", { name: "Remove Temp Guest" }).waitFor({ timeout: 10000 });
  const reset = await fetch(`${stack.agentOrigin}/demo/reset`, { method: "POST" });
  check("reset succeeds", reset.ok);
  const after = await (await fetch(`${lan}/api/meet`, { headers: { "x-operator-code": CODE } })).json();
  check("after reset nobody is left in the room", after.people.length === 0, JSON.stringify(after.people));
  clock.lap("meet: reset");
}

async function unset() {
  // The same stack with no public origin: a page on localhost is not reachable from a phone, so it offers no code, as before.
  delete process.env.ONEAWAY_PUBLIC_ORIGIN;
  delete process.env.ONEAWAY_OPERATOR_CODE;
  const stack = await bootAgentStack({ mode: "simulated", extraEnv: { SIM_DELAY_MS: "30000" } });
  stacks.push(stack);
  const local = `http://localhost:${new URL(stack.webOrigin).port}`;
  check("/api/mode has no publicOrigin when none is set", !("publicOrigin" in (await (await fetch(`${local}/api/mode`)).json())));
  check("/meet is a 404 when no code is set", (await fetch(`${local}/meet?code=anything`)).status === 404);
  const requester = await (await browser.newContext(laptop)).newPage();
  await requester.goto(local + "/", { waitUntil: "domcontentloaded" });
  await requester.locator("#ask").fill("Need a camera operator for Saturday");
  await requester.getByRole("button", { name: "Start" }).click();
  await requester.getByRole("link", { name: /Helper link/ }).waitFor({ timeout: 120000 });
  await requester.waitForTimeout(4000);
  check("on localhost with no public origin there is still no QR", (await requester.locator(".invite-qr-code").count()) === 0);
}

try {
  browser = await launch();
  await meet();
  await unset();
  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nMEET SMOKE PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nMEET SMOKE FAIL:", error.message);
  for (const stack of stacks) if (stack?.logs) console.error("\n--- server logs ---\n" + stack.logs.slice(-40).join(""));
} finally {
  await browser?.close().catch(() => {});
  for (const stack of stacks) stack.close();
}
process.exit(failed ? 1 : 0);
