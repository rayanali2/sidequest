// The stage demo: the real two-hop with all three people on one screen (see DEMO.md, "Stage").
//
//   make stage-demo            (or: node scripts/stage-demo.mjs; STAGE_AI=rules for no model at all)
//
// Rayan asks on the web's run screen (a Chrome window, left). Rythm, the Scout, and Runbo, the Helper, each have an
// iPhone simulator showing their own inbox: her email and his text arrive there, and the link opens their page.
// Everything runs on this Mac at 127.0.0.1, so venue Wi-Fi can't break it: texts and emails go to the local outbox,
// Stripe is the local stand-in, and the people are the seeded test personas. The "Stripe test mode" / "test money"
// wording is off (TEST_MODE_LABELS=off): everyone on screen is us. The ranking agent uses the model key in .env;
// without it, or offline, each AI step falls back to its rule. Ctrl-C stops everything.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootRealStack } from "./real-run-lib.mjs";

const PEOPLE = [
  { name: "Rythm", role: "Scout", to: ["rythm.demo@example.com"], device: "iPhone 17" },
  { name: "Runbo", role: "Helper", to: ["+14165550101", "runbo.demo@example.com"], device: "iPhone Air" },
];
const DEVICEHUB = "/Applications/Xcode.app/Contents/Applications/DeviceHub.app";
const liveAI = process.env.STAGE_AI !== "rules";

// Rayan's Chrome window runs as its own instance with a throwaway profile; closing that instance leaves the
// presenter's own Chrome alone.
const profile = mkdtempSync(path.join(os.tmpdir(), "oneaway-stage-chrome-"));
const stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI });
const stop = () => {
  spawnSync("pkill", ["-f", `--user-data-dir=${profile}`]);
  stack.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// Rythm's payouts are connected before the show, so her share is sent at the end, not left waiting.
const asRythm = { "X-Dev-User": "demo_rythm", "Content-Type": "application/json" };
const started = await (await fetch(`${stack.backend}/api/me/payouts`, { method: "POST", headers: asRythm, body: "{}" })).json();
if (started.onboarding_url) await fetch(started.onboarding_url, { redirect: "manual" });
const payouts = await (await fetch(`${stack.backend}/api/me/payouts`, { headers: asRythm })).json();

// Rayan: the run screen in its own Chrome window, with a fresh profile (no address bar, no old sign-in).
const chrome = spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run",
  "--no-default-browser-check", `--app=${stack.webOrigin}/`, "--window-position=0,0", "--window-size=1180,960"]);
if (chrome.status !== 0) spawnSync("open", [`${stack.webOrigin}/`]);

// Rythm and Runbo: one simulator each, showing only their own messages.
const devices = JSON.parse(spawnSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" }).stdout).devices;
const udid = (name) => Object.values(devices).flat().find((d) => d.name === name)?.udid;
spawnSync("open", ["-a", DEVICEHUB]);
const inboxes = [];
for (const person of PEOPLE) {
  const id = udid(person.device);
  const inbox = `${stack.sink}/outbox?to=${encodeURIComponent(person.to.join(","))}&name=${person.name}`;
  inboxes.push({ ...person, inbox, ok: Boolean(id) });
  if (!id) continue;
  spawnSync("xcrun", ["simctl", "boot", id]);  // already booted is fine
  spawnSync("xcrun", ["simctl", "openurl", id, inbox]);
}

console.log(`
OneAway stage demo ${liveAI ? "(live AI ranking)" : "(rules, no model)"}
  Rayan (Requester)  ${stack.webOrigin}/  in its own Chrome window
${inboxes.map((p) => `  ${(p.name + " (" + p.role + ")").padEnd(17)}  ${p.ok ? p.device + " simulator" : "NO " + p.device + " simulator: open in a browser"}  ${p.inbox}`).join("\n")}
  Rythm's payouts    ${payouts.status === "READY" ? "connected" : `not connected (${payouts.status})`}
  outbox (all)       ${stack.sink}/outbox
  backend            ${stack.backend}

The run
  1. Rayan: type "I want an intro to a CEO", Start. Then "Hold the reward".
     (Live AI: about 8 s while the agent picks Rythm, then Runbo.)
  2. Rythm: her email arrives. Open Scout link, Runbo is picked, write one line, Vouch, Send it for me.
  3. Runbo: his text arrives. Open Helper link, Yes, I'll help.
  4. Rayan's screen shows the PIN. Runbo types it, Check in.
  5. It happened on Rayan's screen and on Runbo's. Runbo: Claim your reward, Back to your reward.
  6. Rayan: Receipt.

Arrange: Rayan left, Rythm middle, Runbo right. Between runs: Ctrl-C and run it again for a clean database.
Ctrl-C stops everything (the simulators stay open).`);
setInterval(() => {}, 1 << 30);
