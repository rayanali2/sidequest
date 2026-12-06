// The stage demo: the real two-hop with all three people on one screen, as three phones (see DEMO.md, "Stage").
//
//   make stage-demo            (or: node scripts/stage-demo.mjs; STAGE_AI=rules for no model at all)
//
// Rayan asks in the iOS app (iPhone 17e simulator), the Requester's real client: he picks the reward and sees the
// split before the button. Adarsh, the Scout (iPhone 17), and Runbo, the Helper (iPhone Air), each see their own
// inbox: his email and his text arrive there, and the link opens their web page, as on their own phones.
// Everything runs on this Mac at 127.0.0.1, so venue Wi-Fi can't break it: texts and emails go to the local outbox,
// Stripe is the local stand-in, and the people are the seeded test personas. The "Stripe test mode" / "test money"
// wording is off (TEST_MODE_LABELS=off) in the app, the web and every message: everyone on screen is us. The
// ranking agent uses the model key in .env; without it, or offline, each AI step falls back to its rule.
// The website opens last, in its own window, as the pitch's opening shot; then the presenter switches to the phones.
// Ctrl-C stops everything (the simulators stay open).
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootRealStack, dotenvValues, repoRoot } from "./real-run-lib.mjs";

const RAYAN = { device: "iPhone 17e" };
const PEOPLE = [
  { name: "Adarsh", role: "Scout", to: ["adarsh.demo@example.com"], device: "iPhone 17", persona: "demo_adarsh" },
  { name: "Runbo", role: "Helper", to: ["+14165550101", "runbo.demo@example.com"], device: "iPhone Air" },
];
const DEVICEHUB = "/Applications/Xcode.app/Contents/Applications/DeviceHub.app";
const liveAI = process.env.STAGE_AI !== "rules";

// The opening website runs as its own Chrome instance with a throwaway profile, so closing it leaves the
// presenter's own Chrome alone.
const profile = mkdtempSync(path.join(os.tmpdir(), "oneaway-stage-chrome-"));
// The check-in PIN lasts 5 minutes here, not 60 s: on stage someone reads it out and types it on another phone.
// Real email (STAGE_SCOUT_EMAIL / STAGE_HELPER_EMAIL in the repo .env, git-ignored): Adarsh's and Runbo's emails are also
// sent for real, through Resend, to inboxes you read in Gmail on their phones; no texts, so Runbo's invite is an email
// too. Needs the internet. STAGE_EMAIL=local, or no addresses, keeps every message in the local outbox.
const real = dotenvValues(["STAGE_SCOUT_EMAIL", "STAGE_HELPER_EMAIL"]);
const realEmail = process.env.STAGE_EMAIL !== "local" && Boolean(real.STAGE_SCOUT_EMAIL && real.STAGE_HELPER_EMAIL);
const inboxFor = { Adarsh: real.STAGE_SCOUT_EMAIL, Runbo: real.STAGE_HELPER_EMAIL };
const forwardEmail = realEmail ? { "adarsh.demo@example.com": real.STAGE_SCOUT_EMAIL, "runbo.demo@example.com": real.STAGE_HELPER_EMAIL } : {};
const stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI, backendEnv: { CHECKIN_CODE_TTL_SECONDS: "300" },
  texts: !realEmail, forwardEmail });
const stop = () => {
  spawnSync("pkill", ["-f", `--user-data-dir=${profile}`]);
  stack.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// Adarsh's payouts are connected before the show, so his share is sent at the end, not left waiting.
const asAdarsh = { "X-Dev-User": "demo_adarsh", "Content-Type": "application/json" };
const started = await (await fetch(`${stack.backend}/api/me/payouts`, { method: "POST", headers: asAdarsh, body: "{}" })).json();
if (started.onboarding_url) await fetch(started.onboarding_url, { redirect: "manual" });
const payouts = await (await fetch(`${stack.backend}/api/me/payouts`, { headers: asAdarsh })).json();

// Rayan: the iOS app, built against this backend with the labels off, signed in as Rayan (a minute the first time).
console.log("building Rayan's app for the iPhone 17e simulator...");
const app = spawnSync(path.join(repoRoot, "scripts", "ios-run.sh"), [stack.backend, RAYAN.device], {
  env: { ...process.env, TEST_MODE_LABELS: "off" },
  encoding: "utf8",
});
const appOk = app.status === 0;
if (!appOk) console.error((app.stdout + app.stderr).slice(-2000));

// Adarsh and Runbo: one simulator each, showing only their own messages.
const devices = JSON.parse(spawnSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" }).stdout).devices;
const udid = (name) => Object.values(devices).flat().find((d) => d.name === name)?.udid;
spawnSync("open", ["-a", DEVICEHUB]);
const inboxes = [];
for (const person of PEOPLE) {
  const id = udid(person.device);
  // Adarsh's inbox links to his setup page, signed in as him: the setup beat before the run.
  const setup = person.persona ? `&setup=${encodeURIComponent(`${stack.webOrigin}/onboarding?as=${person.persona}`)}` : "";
  const inbox = `${stack.sink}/outbox?to=${encodeURIComponent(person.to.join(","))}&name=${person.name}${setup}`;
  inboxes.push({ ...person, inbox, ok: Boolean(id) });
  if (!id) continue;
  spawnSync("xcrun", ["simctl", "boot", id]);  // already booted is fine
  spawnSync("xcrun", ["simctl", "openurl", id, inbox]);
  // Real email: a second tab with Gmail, searched to this person's own alias (sign in once on each phone).
  if (realEmail) spawnSync("xcrun", ["simctl", "openurl", id, `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`to:${inboxFor[person.name]}`)}`]);
}

// The opening shot: the website ("You're closer than you think"), in front, no address bar. Don't type in it:
// the quest is asked from Rayan's app.
spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run",
  "--no-default-browser-check", `--app=${stack.webOrigin}/`, "--window-position=0,0", "--window-size=1440,900"]);

console.log(`
OneAway stage demo ${liveAI ? "(live AI ranking)" : "(rules, no model)"}, ${realEmail ? "REAL email to Adarsh's and Runbo's Gmail" : "messages in the local outbox"}
  Opening shot       the website ${stack.webOrigin}/ in its own window (in front)
  Rayan (Requester)  ${appOk ? "iOS app on the iPhone 17e simulator, signed in as Rayan" : "THE APP DIDN'T BUILD: see above"}
${inboxes.map((p) => `  ${(p.name + " (" + p.role + ")").padEnd(17)}  ${p.ok ? p.device + " simulator" : "NO " + p.device + " simulator: open in a browser"}  ${p.inbox}`).join("\n")}
  Adarsh's payouts    ${payouts.status === "READY" ? "connected" : `not connected (${payouts.status})`}
  outbox (all)       ${stack.sink}/outbox
  backend            ${stack.backend}

The run (three phones: Rayan left, Adarsh middle, Runbo right)
  0. Open on the website ("You're closer than you think."). Full screen it if you like (green button);
     don't type in it. Then switch to the three phones (DeviceHub).
  Setup beat. Adarsh: tap "Your OneAway setup": his contacts (Runbo among them), "Let Rayan's quests come
     to me" on, payouts connected. Then Safari's back arrow to his messages.
  1. Rayan: New quest. Type "I want an intro to a CEO", Cash, 100 (the split shows), Find my person.
     Then "Hold $100.00 CAD". (Live AI: about 8 s while the agent picks Adarsh, then Runbo.)
  2. Adarsh: his email arrives. Open Scout link, Runbo is picked, write one line, Vouch, Send it for me.
  3. Runbo: his text arrives. Open Helper link, Yes, I'll help.
  4. Rayan: Show check-in code. Runbo types the PIN, Check in.
  5. It happened in Rayan's app and on Runbo's page. Runbo: Claim your reward, Back to your reward.
  6. Rayan: Receipt.

Don't tap "Not now" or "Cancel quest". Between runs: Ctrl-C and run it again for a clean database.
Ctrl-C stops everything (the simulators stay open).`);
setInterval(() => {}, 1 << 30);
