// Real sign-in on the Django backend, against scripts/fake-supabase.py (no Supabase project needed):
// email and password (new account, wrong password, existing account), Google's redirect (PKCE), a session
// that outlives its access token, and sign-out.
//   python3 scripts/fake-supabase.py 54321          (FAKE_SUPABASE_TTL=20 makes access tokens short)
//   backend started with the signing secret that script prints in its header comment
//   web with ONEAWAY_BACKEND=django NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fake
//
//   DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django-signin
import { launch, phone, stopwatch, table } from "./e2e-lib.mjs";

const origin = process.env.DJANGO_WEB_URL?.replace(/\/+$/, "");
if (!origin) {
  console.error("Set DJANGO_WEB_URL to the web origin, for example http://192.168.1.20:3000");
  process.exit(2);
}
const ttl = Number(process.env.FAKE_SUPABASE_TTL ?? 0);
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
  const context = await browser.newContext({ ...phone });
  const page = await context.newPage();

  await page.goto(origin + "/friends", { waitUntil: "domcontentloaded" });
  const email = page.locator("#signin-email");
  if (!(await email.waitFor({ timeout: 30000 }).then(() => true, () => false))) throw new Error("No email sign-in on this stack (is the fake Supabase configured on the web?)");
  check("with real sign-in configured, no test personas are offered", (await page.getByRole("button", { name: /Continue as/ }).count()) === 0);
  check("only providers the project has switched on are offered (Google here, not Apple)", (await page.getByRole("link", { name: /Continue with Google/ }).count()) === 1 && (await page.getByRole("link", { name: /Continue with Apple/ }).count()) === 0);
  await page.goto(origin + "/auth/apple?next=/friends", { waitUntil: "domcontentloaded" });
  await page.getByText("Sign-in didn’t finish. Try again.").waitFor({ timeout: 30000 });
  check("a provider that is off goes back to the page, not to an error", new URL(page.url()).origin === origin);
  await page.goto(origin + "/friends", { waitUntil: "domcontentloaded" });
  await email.waitFor({ timeout: 30000 });

  // Email and password: a new account, then a wrong password, then the right one.
  const password = page.locator("#signin-password");
  const who = `nitya.demo.${Date.now()}@example.com`;
  await page.getByRole("button", { name: /New here\? Create an account/ }).tap();
  await page.locator("#signin-name").fill("Nitya Demo");
  await email.fill(who);
  await password.fill("123");
  await page.getByRole("button", { name: /^Create account/ }).tap();
  await page.getByText("Use at least 6 characters.").waitFor({ timeout: 30000 });
  await password.fill("correct horse 1");
  await page.getByRole("button", { name: /^Create account/ }).tap();
  await page.getByText(/Signed in as Nitya Demo/).waitFor({ timeout: 30000 });
  clock.lap("created an account");
  await page.getByRole("button", { name: "Sign out" }).tap();
  await email.waitFor({ timeout: 30000 });
  await email.fill(who);
  await password.fill("wrong password");
  await page.getByRole("button", { name: /^Sign in/ }).tap();
  await page.getByText("That email and password don’t match.").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: /New here\? Create an account/ }).tap();
  await page.locator("#signin-name").fill("Nitya Demo");
  await password.fill("correct horse 1");
  await page.getByRole("button", { name: /^Create account/ }).tap();
  await page.getByText("That email already has an account. Sign in instead.").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: /Have an account\? Sign in/ }).tap();
  await page.getByRole("button", { name: /^Sign in/ }).tap();
  await page.getByText(/Signed in as Nitya Demo/).waitFor({ timeout: 30000 });
  clock.lap("signed in with email and password");

  const cookies = await context.cookies();
  const session = cookies.filter((cookie) => cookie.name.startsWith("oneaway_"));
  check("the session is in httpOnly cookies", session.length >= 2 && session.every((cookie) => cookie.httpOnly), session.map((cookie) => cookie.name).join(", "));
  check("the page's own script can't read any token", !(await page.evaluate(() => document.cookie)).includes("oneaway_"));
  check("the backend accepts the session", (await page.request.get(origin + "/api/me/friends")).status() === 200);

  if (ttl > 0 && ttl <= 60) {
    // The access token runs out; the refresh token (used once, then replaced) keeps the person signed in.
    await page.waitForTimeout((ttl + 12) * 1000);
    check("still signed in after the access token expired", (await page.request.get(origin + "/api/me/friends")).status() === 200);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText(/Signed in as Nitya Demo/).waitFor({ timeout: 30000 });
    clock.lap("session refreshed");
  } else {
    console.log("SKIP  refresh after expiry (run the fake with FAKE_SUPABASE_TTL=20 and pass the same value here)");
  }

  await page.getByRole("button", { name: "Sign out" }).tap();
  await email.waitFor({ timeout: 30000 });
  check("signed out: the backend is closed again", (await page.request.get(origin + "/api/me/friends")).status() === 401);

  // Google: out to the provider and back with a one-time code, exchanged on the server.
  await page.getByRole("link", { name: /Continue with Google/ }).tap();
  await page.getByText(/Signed in as Google Person/).waitFor({ timeout: 30000 });
  clock.lap("signed in with Google");
  check("back on the page it started from, with no code left in the address", new URL(page.url()).pathname === "/friends" && !page.url().includes("code="), page.url());

  // A callback nobody started (no PKCE verifier) signs no one in.
  const other = await (await browser.newContext({ ...phone })).newPage();
  await other.goto(origin + "/auth/callback?code=made-up&next=/friends", { waitUntil: "domcontentloaded" });
  await other.getByText("Sign-in didn’t finish. Try again.").waitFor({ timeout: 30000 });
  check("a made-up callback signs no one in", (await other.request.get(origin + "/api/me/friends")).status() === 401);
  await other.goto(origin + "/auth/google?next=https://example.com/steal", { waitUntil: "domcontentloaded" });
  check("sign-in only ever returns to this site", new URL(other.url()).origin === origin, other.url());

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nSIGN-IN RUN PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nSIGN-IN RUN FAIL:", error.message);
} finally {
  await browser?.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
