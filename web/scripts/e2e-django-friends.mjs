// Friends on the Django backend, in two phone browsers: one person shares their invite link, the other
// opens it, signs in and says yes, the first confirms, and consent is switched on. Every step a real tap.
// Uses the seeded test personas, so it needs a stack with no Supabase configured on the web:
//   make migrate seed && make backend-offline, then in web/: ONEAWAY_BACKEND=django npm run start -- --hostname 0.0.0.0
//
//   DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django-friends
//
// It ends by removing the friendship again, so it can be run repeatedly on the same database.
import { launch, phone, stopwatch, table } from "./e2e-lib.mjs";

const origin = process.env.DJANGO_WEB_URL?.replace(/\/+$/, "");
if (!origin) {
  console.error("Set DJANGO_WEB_URL to the web origin running with ONEAWAY_BACKEND=django, for example http://192.168.1.20:3000");
  process.exit(2);
}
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
  const inviterContext = await browser.newContext({ ...phone });
  const friendContext = await browser.newContext({ ...phone });
  const strangerContext = await browser.newContext({ ...phone });
  await inviterContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin }).catch(() => {});
  const inviter = await inviterContext.newPage();
  const friend = await friendContext.newPage();
  const stranger = await strangerContext.newPage();

  // Nobody signed in: the visitor's own API says so, and only what is listed can be asked at all.
  check("signed out: friends are not readable", (await stranger.request.get(origin + "/api/me/friends")).status() === 401);
  check("the visitor API only forwards what it lists", (await stranger.request.get(origin + "/api/me/quests")).status() === 404);
  await stranger.goto(origin + "/invite/not-a-real-link", { waitUntil: "domcontentloaded" });
  await stranger.getByRole("heading", { name: "This invite link isn’t valid." }).waitFor({ timeout: 30000 });

  // Adarsh signs in and gets their invite link.
  await inviter.goto(origin + "/friends", { waitUntil: "domcontentloaded" });
  const asAdarsh = inviter.getByRole("button", { name: /Continue as Adarsh/ });
  if (!(await asAdarsh.waitFor({ timeout: 30000 }).then(() => true, () => false))) throw new Error("No test personas on this stack (is Supabase configured on the web?)");
  await asAdarsh.tap();
  const linkText = inviter.locator(".invite-link");
  await linkText.waitFor({ timeout: 30000 });
  const link = "http://" + ((await linkText.textContent()) ?? "").trim();
  clock.lap("inviter signed in and has a link");
  check("invite link is /invite/<token> on the web origin", link.startsWith(origin + "/invite/"), link.replace(/[A-Za-z0-9_-]{12,}/, "…"));
  // A friendship left over from an earlier run is removed first, so this run starts clean.
  const leftover = inviter.locator("li.friend", { hasText: "Jimmy" }).getByRole("button", { name: /Remove|Not a friend/ });
  if (await leftover.count()) { await leftover.first().tap(); await inviter.locator("li.friend", { hasText: "Jimmy" }).waitFor({ state: "detached", timeout: 15000 }); }

  // Their own link does nothing for them.
  await inviter.goto(link, { waitUntil: "domcontentloaded" });
  await inviter.getByText("This is your own invite link.").waitFor({ timeout: 30000 });

  // Jimmy opens it: sees who sent it before signing in, and nothing private.
  await friend.goto(link, { waitUntil: "domcontentloaded" });
  await friend.getByRole("heading", { name: "Adarsh invited you." }).waitFor({ timeout: 30000 });
  const landing = await friend.locator("main").innerText();
  check("the landing page shows no email or phone", !/@|\+?\d{7,}/.test(landing));
  check("no yes button before signing in", (await friend.getByRole("button", { name: /Yes, we.re friends/ }).count()) === 0);
  await friend.getByRole("button", { name: /Continue as Jimmy/ }).tap();
  const yes = friend.getByRole("button", { name: /Yes, we.re friends/ });
  await yes.waitFor({ timeout: 30000 });
  const box = await yes.boundingBox();
  check("Yes button is a >=44px tap target", box.height >= 44, `${Math.round(box.height)}px`);
  await yes.evaluate((el) => { el.click(); el.click(); }); // a double tap
  await friend.getByRole("heading", { name: "Waiting for Adarsh." }).waitFor({ timeout: 30000 });
  clock.lap("friend said yes");

  // One yes is not a friendship: the inviter's quests can't reach Jimmy yet, and consent starts off.
  const routing = friend.getByRole("checkbox", { name: /Let Adarsh.s quests come to me/ });
  const mention = friend.getByRole("checkbox", { name: /Invites may say I referred them/ });
  await routing.waitFor({ timeout: 30000 });
  check("consent starts switched off", !(await routing.isChecked()) && !(await mention.isChecked()));
  check("naming can't be allowed before routing", await mention.isDisabled());
  await routing.check();
  await friend.reload({ waitUntil: "domcontentloaded" });
  await friend.getByRole("heading", { name: "Waiting for Adarsh." }).waitFor({ timeout: 30000 });
  check("a reload comes back to the same place with consent kept", await friend.getByRole("checkbox", { name: /Let Adarsh.s quests come to me/ }).isChecked());

  // Adarsh confirms it is really Jimmy.
  await inviter.goto(origin + "/friends", { waitUntil: "domcontentloaded" });
  const pending = inviter.locator('section[aria-label="Waiting for you"] li.friend', { hasText: "Jimmy" });
  await pending.waitFor({ timeout: 30000 });
  check("not listed as a friend before the inviter confirms", (await inviter.locator('section[aria-label="Friends"] li.friend', { hasText: "Jimmy" }).count()) === 0);
  await pending.getByRole("button", { name: "Confirm" }).tap();
  const confirmed = inviter.locator('section[aria-label="Friends"] li.friend', { hasText: "Jimmy" });
  await confirmed.waitFor({ timeout: 30000 });
  clock.lap("inviter confirmed");
  check("the inviter sees their quests can go to Jimmy", /Your quests can go to Jimmy/.test(await confirmed.innerText()));
  check("no email or phone on the friends page", !/@|\+?\d{7,}/.test((await inviter.locator("main").innerText()).replace(/\S+\/invite\/\S+/, "")));

  await friend.reload({ waitUntil: "domcontentloaded" });
  await friend.getByRole("heading", { name: "You and Adarsh are friends." }).waitFor({ timeout: 30000 });
  // Switching consent off again is one tap and holds.
  await friend.getByRole("checkbox", { name: /Let Adarsh.s quests come to me/ }).uncheck();
  await inviter.reload({ waitUntil: "domcontentloaded" });
  await inviter.locator('section[aria-label="Friends"] li.friend', { hasText: "Jimmy" }).getByText(/hasn.t opened their network/).waitFor({ timeout: 30000 });
  check("consent switched off is seen by the other side", true);

  // A signed-in person's quest is their own: started from this browser, followed from it, and closed to everyone else.
  const statusOf = (page, path, init) => page.evaluate(async ([url, options]) => {
    const stop = new AbortController();
    const response = await fetch(url, { ...options, signal: stop.signal });
    const json = response.headers.get("content-type")?.includes("application/json") ? await response.json().catch(() => null) : null;
    const seen = { status: response.status, quest: response.headers.get("X-Quest-Id") ?? json?.quest ?? "" };
    stop.abort(); // a live stream stays open; the headers are all this needs
    return seen;
  }, [path, init ?? {}]);
  await stranger.goto(origin + "/friends", { waitUntil: "domcontentloaded" });
  let mine = await statusOf(friend, "/api/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ask: "Need a camera operator for Saturday" }) });
  if (mine.status === 402 && mine.quest) {
    // This stack holds the reward on a card first (Stripe test mode): hold it, then press the button.
    await statusOf(friend, `/api/quests/${mine.quest}/hold`, { method: "POST" });
    mine = { status: (await statusOf(friend, `/api/quests/${mine.quest}/run`, { method: "POST" })).status, quest: mine.quest };
  }
  check("a signed-in person can start a quest on the web", mine.status === 200 && /^q_[0-9a-f]{16}$/.test(mine.quest), `status ${mine.status}`);
  check("they can follow their own quest", (await statusOf(friend, `/api/quests/${mine.quest}/events`)).status === 200);
  check("someone not signed in cannot follow it", (await statusOf(stranger, `/api/quests/${mine.quest}/events`)).status !== 200);
  check("nor can another signed-in person", (await statusOf(inviter, `/api/quests/${mine.quest}/events`)).status !== 200);
  check("nor cancel it: to them it does not exist", (await statusOf(inviter, `/api/quests/${mine.quest}/cancel`, { method: "POST" })).status === 404);
  // To its owner it does exist: cancelled now, or already over (409) when nobody could be asked.
  const cancelled = (await statusOf(friend, `/api/quests/${mine.quest}/cancel`, { method: "POST" })).status;
  check("its owner can act on it", cancelled === 200 || cancelled === 409, `status ${cancelled}`);

  // The invite page has a way out that shares nothing.
  await stranger.goto(link, { waitUntil: "domcontentloaded" });
  await stranger.getByRole("button", { name: /I don.t know Adarsh/ }).tap();
  await stranger.getByRole("heading", { name: "No problem." }).waitFor({ timeout: 30000 });

  // Sign out really signs out.
  await friend.getByRole("button", { name: "Sign out" }).tap();
  await friend.getByRole("button", { name: /Continue as Jimmy/ }).waitFor({ timeout: 30000 });
  check("after sign-out the visitor API is closed again", (await friend.request.get(origin + "/api/me/friends")).status() === 401);

  // Leave the database as it was.
  await inviter.locator('section[aria-label="Friends"] li.friend', { hasText: "Jimmy" }).getByRole("button", { name: "Remove" }).tap();
  await inviter.locator("li.friend", { hasText: "Jimmy" }).waitFor({ state: "detached", timeout: 15000 });
  check("removed friend is gone from the list", true);

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nFRIENDS RUN PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nFRIENDS RUN FAIL:", error.message);
} finally {
  await browser?.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
