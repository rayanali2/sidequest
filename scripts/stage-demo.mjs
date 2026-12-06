// The stage demo: the real two-hop with all three people on one screen, as three phones (see DEMO.md, "Stage").
//
//   make stage-demo            (or: node scripts/stage-demo.mjs; STAGE_AI=rules for no model at all)
//
// The Requester asks in the iOS app (iPhone 17e simulator), the Requester's real client: they pick the reward and see the
// split before the button. The Scout (iPhone 17) and the Helper (iPhone Air), as seeded, each see their own
// inbox: his email and her text arrive there, and the link opens their web page, as on their own phones.
// Everything runs on this Mac at 127.0.0.1, so venue Wi-Fi can't break it: texts and emails go to the local outbox,
// Stripe is the local stand-in, and the people are the seeded test personas. The "Stripe test mode" / "test money"
// wording is off (TEST_MODE_LABELS=off) in the app, the web and every message: everyone on screen is us. The
// ranking agent uses the model key in .env; without it, or offline, each AI step falls back to its rule.
// The website opens last, in its own window, as the pitch's opening shot; then the presenter switches to the phones.
// Ctrl-C stops everything (the simulators stay open).
//
//   make stage-demo-ios        the same stage, but the Helper is a real iPhone (see "iOS stage" in DEMO.md)
//
// The iOS stage follows the web demo: the Requester's iOS app on one simulator, the Scout's inbox on a second, and
// the Helper on a real phone. No text can reach a real phone here, so the laptop shows the Helper's link as a QR
// (scripts/stage-console.mjs) on an address the phone can open: a cloudflared tunnel, else the Wi-Fi.
//
//   make judge-demo            Rayan in the app (signed in as demo_rayan); a judge holds one real phone and is the Scout,
//                              then the Helper. The laptop shows Adarsh's Scout link as a QR on the tunnel address the
//                              moment his email reaches the local outbox; his page's "Helper link" opens Runbo's page on
//                              the same phone. Local outbox only: no real email.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootRealStack, dotenvValues, outbox, repoRoot } from "./real-run-lib.mjs";
import { publicOrigin, startConsole, terminalQr } from "./stage-console.mjs";

if (process.argv.includes("--live")) {
  await import("./stage-live-ios.mjs");
  process.exit(0);
}

const ios = process.argv.includes("--ios") || process.env.STAGE_MODE === "ios";
const judge = process.argv.includes("--judge");
const DEVICEHUB = "/Applications/Xcode.app/Contents/Applications/DeviceHub.app";
const liveAI = process.env.STAGE_AI !== "rules";

// The opening website runs as its own Chrome instance with a throwaway profile, so closing it leaves the
// presenter's own Chrome alone.
const profile = mkdtempSync(path.join(os.tmpdir(), "oneaway-stage-chrome-"));
// The check-in PIN lasts 5 minutes here, not 60 s: on stage someone reads it out and types it on another phone.
// Real email (STAGE_SCOUT_EMAIL / STAGE_HELPER_EMAIL in the repo .env, git-ignored): the Scout's and the Helper's emails are also
// sent for real, through Resend, to inboxes you read in Gmail on their phones; no texts, so the Helper's invite is an email
// too. Needs the internet. STAGE_EMAIL=local, or no addresses, keeps every message in the local outbox.
const real = dotenvValues(["STAGE_SCOUT_EMAIL", "STAGE_HELPER_EMAIL"]);
const realEmail = !judge && process.env.STAGE_EMAIL !== "local" && Boolean(real.STAGE_SCOUT_EMAIL && real.STAGE_HELPER_EMAIL);
const forwardEmail = (cast) => (realEmail ? { [cast.scout.email]: real.STAGE_SCOUT_EMAIL, [cast.helper.email]: real.STAGE_HELPER_EMAIL } : {});
const stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI, backendEnv: { CHECKIN_CODE_TTL_SECONDS: "300" },
  texts: !realEmail, forwardEmail });
// Who is on screen comes from the seed (the stack read it after seeding), so a cast change needs no edit here.
const { cast } = stack;
const RAYAN = { name: cast.requester.first, device: "iPhone 17e" };  // the Requester, in the iOS app
const PEOPLE = [
  { name: cast.scout.first, role: "Scout", to: [cast.scout.email], device: "iPhone 17", persona: cast.scout.username },
  { name: cast.helper.first, role: "Helper", to: [cast.helper.phone, cast.helper.email].filter(Boolean), device: "iPhone Air" },
];
const inboxFor = { [PEOPLE[0].name]: real.STAGE_SCOUT_EMAIL, [PEOPLE[1].name]: real.STAGE_HELPER_EMAIL };
const [SCOUT, HELPER] = PEOPLE;
let phoneLink = null;  // the iOS stage's real-phone side: { reach, console }
const stop = () => {
  spawnSync("pkill", ["-f", `--user-data-dir=${profile}`]);
  phoneLink?.console.close();
  phoneLink?.reach.close();
  stack.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// The Scout's payouts are connected before the show, so his share is sent at the end, not left waiting.
const asScout = { "X-Dev-User": SCOUT.persona, "Content-Type": "application/json" };
const started = await (await fetch(`${stack.backend}/api/me/payouts`, { method: "POST", headers: asScout, body: "{}" })).json();
if (started.onboarding_url) await fetch(started.onboarding_url, { redirect: "manual" });
const payouts = await (await fetch(`${stack.backend}/api/me/payouts`, { headers: asScout })).json();

const devices = JSON.parse(spawnSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" }).stdout).devices;
const udid = (name) => Object.values(devices).flat().find((d) => d.name === name)?.udid;
// The iOS stage names its two simulators the same way but takes another iPhone when one is missing (the 17e comes with
// newer Xcodes only), so the segment still runs; the summary says which simulator each person ended up on.
if (ios || judge) {
  const taken = new Set();
  for (const who of [RAYAN, SCOUT]) {
    who.device = [who.device, "iPhone 17e", "iPhone 17", "iPhone Air", "iPhone 17 Pro", "iPhone 16e"].find((n) => udid(n) && !taken.has(n)) ?? who.device;
    taken.add(who.device);
  }
}
// The Helper on the iOS stage is a real phone: no simulator, and the laptop shows the link as a QR.
// In the judge demo one real phone is both the Scout and the Helper: no simulator for either.
const people = judge ? [] : ios ? PEOPLE.filter((p) => p.role !== "Helper") : PEOPLE;
const helper = HELPER;
if (ios || judge) {
  const web = new URL(stack.webOrigin).port;
  phoneLink = { reach: await publicOrigin(web) };
  phoneLink.console = judge
    ? await startConsole({ outbox: () => outbox(stack.sink), name: `Scan to be ${SCOUT.name}, then ${helper.name}`, to: SCOUT.to,
      origin: phoneLink.reach.origin, kind: "s", waiting: `Waiting for ${RAYAN.name}'s quest to reach ${SCOUT.name}…` })
    : await startConsole({ outbox: () => outbox(stack.sink), name: helper.name, to: helper.to, origin: phoneLink.reach.origin });
  const whose = judge ? `${SCOUT.name}'s Scout link, for the judge's phone` : `${helper.name}'s link, for the real phone`;
  phoneLink.console.onLink(async (link) => console.log(`\n${whose}: ${link}\n${await terminalQr(link)}`));
}

// The Requester: the iOS app, built against this backend with the labels off, signed in as them (a minute the first time).
console.log(`building ${RAYAN.name}'s app for the ${RAYAN.device} simulator...`);
const app = spawnSync(path.join(repoRoot, "scripts", "ios-run.sh"), [stack.backend, RAYAN.device], {
  env: { ...process.env, TEST_MODE_LABELS: "off" },
  encoding: "utf8",
});
const appOk = app.status === 0;
if (!appOk) console.error((app.stdout + app.stderr).slice(-2000));

// The Scout (and, off the iOS stage, the Helper): one simulator each, showing only their own messages.
spawnSync("open", ["-a", DEVICEHUB]);
const inboxes = [];
for (const person of people) {
  const id = udid(person.device);
  // The Scout's inbox links to his setup page, signed in as him: the setup beat before the run.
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
// the quest is asked from the Requester's app.
const chrome = (url, position, size) => spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run",
  "--no-default-browser-check", `--app=${url}`, `--window-position=${position}`, `--window-size=${size}`]);
chrome(`${stack.webOrigin}/`, "0,0", "1440,900");
// The iOS stage's real-phone page: the Helper's QR, in its own window next to the website's.
if (ios || judge) chrome(phoneLink.console.url, "0,0", "700,900");

const mode = realEmail ? `REAL email to ${PEOPLE[0].name}'s and ${helper.name}'s Gmail` : "messages in the local outbox";
const where = (p) => `${(p.name + " (" + p.role + ")").padEnd(17)}  ${p.ok ? p.device + " simulator" : "NO " + p.device + " simulator: open in a browser"}  ${p.inbox}`;
if (judge) {
  const reach = { given: "the address you gave", tunnel: "a cloudflared tunnel", wifi: "the Wi-Fi (the phone must be on the same network)" }[phoneLink.reach.kind];
  console.log(`
OneAway judge demo ${liveAI ? "(live AI ranking)" : "(rules, no model)"}, messages in the local outbox
  ${RAYAN.name} (Requester)  ${appOk ? `iOS app on the ${RAYAN.device} simulator, signed in as ${RAYAN.name}` : "THE APP DIDN'T BUILD: see above"}
  The judge          one real phone: ${SCOUT.name} (Scout), then ${helper.name} (Helper). The QR window: ${phoneLink.console.url}
  The phone reaches  ${phoneLink.reach.origin} through ${reach}
  ${SCOUT.name}'s payouts    ${payouts.status === "READY" ? "connected" : `not connected (${payouts.status})`}
  outbox (all)       ${stack.sink}/outbox
  backend            ${stack.backend}

The run (${RAYAN.name} on the simulator, the judge on the phone)
  1. ${RAYAN.name}: New quest. Type "I want an intro to a CEO", Cash, 100 (the split shows), Find my person.
     Then "Hold $100.00 CAD". (Live AI: about 8 s while the agent picks ${SCOUT.name}.)
  2. The QR window shows ${SCOUT.name}'s Scout link as soon as his email is sent. The judge scans it.
  3. Judge, as ${SCOUT.name}: ${helper.name} is picked from his contacts. One line, Vouch, Copy the link, then "Helper link".
  4. Judge, now ${helper.name}: Yes, I'll help.
  5. ${RAYAN.name}: Show check-in code. The judge types the PIN, Check in. It happened on both.
     (Leave "Claim your reward": it needs Stripe's local stand-in, which the phone can't reach.)
  6. ${RAYAN.name}: Receipt.

Don't tap "Not now" or "Cancel quest". Between runs: Ctrl-C and run it again for a clean database.
Ctrl-C stops everything (the simulators stay open).`);
} else if (ios) {
  const reach = { given: "the address you gave", tunnel: "a cloudflared tunnel", wifi: "the Wi-Fi (the phone must be on the same network)" }[phoneLink.reach.kind];
  const scout = inboxes[0];
  console.log(`
OneAway iOS stage ${liveAI ? "(live AI ranking)" : "(rules, no model)"}, ${mode}
  Opening shot       the website ${stack.webOrigin}/ in its own window (the web demo plays first)
  ${RAYAN.name} (Requester)  ${appOk ? `iOS app on the ${RAYAN.device} simulator, signed in as ${RAYAN.name}` : "THE APP DIDN'T BUILD: see above"}
  ${where(scout)}
  ${helper.name} (Helper)   the real iPhone: scan the QR on ${phoneLink.console.url} (appears when ${scout.name} sends)
  The phone reaches  ${phoneLink.reach.origin} through ${reach}
  ${scout.name}'s payouts    ${payouts.status === "READY" ? "connected" : `not connected (${payouts.status})`}
  outbox (all)       ${stack.sink}/outbox
  backend            ${stack.backend}

The run (left to right: ${RAYAN.name} simulator, ${scout.name} simulator, ${helper.name} real phone)
  0. The web demo has just played. Switch to the simulators (DeviceHub); the QR window waits behind them.
  Setup beat. ${scout.name}: tap "Your OneAway setup": his contacts (${helper.name} among them), "Let ${RAYAN.name}'s quests come
     to me" on, payouts connected. Then Safari's back arrow to his messages.
  1. ${RAYAN.name}: New quest. Type "I want an intro to a CEO", Cash, 100 (the split shows), Find my person.
     Then "Hold $100.00 CAD".
  2. ${scout.name}: his email arrives. Open Scout link, ${helper.name} is picked, write one line, Vouch, Send it for me.
  3. ${helper.name}: the QR window now shows his link. Scan it with the real iPhone: Yes, I'll help.
  4. ${RAYAN.name}: Show check-in code. ${helper.name} types the PIN on the phone, Check in.
  5. It happened on ${RAYAN.name}'s app and on the phone: Thank you. (Claim your reward needs Stripe's stand-in, which
     the phone can't reach: leave it. The receipt on ${RAYAN.name}'s app is the finish.)
  6. ${RAYAN.name}: Receipt.

Don't tap "Not now" or "Cancel quest". Between runs: Ctrl-C and run it again for a clean database.
Ctrl-C stops everything (the simulators stay open).`);
} else {
  console.log(`
OneAway stage demo ${liveAI ? "(live AI ranking)" : "(rules, no model)"}, ${mode}
  Opening shot       the website ${stack.webOrigin}/ in its own window (in front)
  ${(RAYAN.name + " (Requester)").padEnd(17)}  ${appOk ? `iOS app on the ${RAYAN.device} simulator, signed in as ${RAYAN.name}` : "THE APP DIDN'T BUILD: see above"}
${inboxes.map((p) => "  " + where(p)).join("\n")}
  ${(SCOUT.name + "'s payouts").padEnd(17)} ${payouts.status === "READY" ? "connected" : `not connected (${payouts.status})`}
  outbox (all)       ${stack.sink}/outbox
  backend            ${stack.backend}

The run (three phones: ${RAYAN.name} left, ${SCOUT.name} middle, ${HELPER.name} right)
  0. Open on the website ("You're closer than you think."). Full screen it if you like (green button);
     don't type in it. Then switch to the three phones (DeviceHub).
  Setup beat. ${SCOUT.name}: tap "Your OneAway setup": his contacts (${HELPER.name} among them), "Let ${RAYAN.name}'s quests come
     to me" on, payouts connected. Then Safari's back arrow to his messages.
  1. ${RAYAN.name}: New quest. Type "I want an intro to a CEO", Cash, 100 (the split shows), Find my person.
     Then "Hold $100.00 CAD". (Live AI: about 8 s while the agent picks ${SCOUT.name}, then ${HELPER.name}.)
  2. ${SCOUT.name}: his email arrives. Open Scout link, ${HELPER.name} is picked, write one line, Vouch, Send it for me.
  3. ${HELPER.name}: the text arrives. Open Helper link, Yes, I'll help.
  4. ${RAYAN.name}: Show check-in code. ${HELPER.name} types the PIN, Check in.
  5. It happened in ${RAYAN.name}'s app and on ${HELPER.name}'s page. ${HELPER.name}: Claim your reward, Back to your reward.
  6. ${RAYAN.name}: Receipt.

Don't tap "Not now" or "Cancel quest". Between runs: Ctrl-C and run it again for a clean database.
Ctrl-C stops everything (the simulators stay open).`);
}
setInterval(() => {}, 1 << 30);
