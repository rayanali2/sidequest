// The judge demo: you ask in the iOS app; the judge holds one real phone and is both the Scout and the Helper.
//
//   make judge-demo-reset REQUESTER=you@example.com    once before the demo, and between runs (on the deployed server)
//   make judge-demo                                    (SIM="iPhone 17e")
//
// Everything runs on the deployed server, so the judge's phone needs only the internet: no app, no sign-in.
// The app (a simulator, demo wording off) signs in with your real account. When you tap "Send Adarsh their link" and
// choose Copy, this script sees the Scout link on the simulator's clipboard and shows it as a QR, in the terminal and
// in a browser window. The judge scans it, vouches as Adarsh, taps "Copy the link", then "Helper link" to become Runbo.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { repoRoot } from "./real-run-lib.mjs";
import { liveScoutLink } from "./live-helper-link.mjs";

const QRCode = createRequire(path.join(repoRoot, "web", "package.json"))("qrcode");
const api = process.env.STAGE_API_ORIGIN || "https://api.34-122-232-9.sslip.io";
const web = process.env.STAGE_WEB_ORIGIN || "https://34-122-232-9.sslip.io";
const sim = process.env.SIM || "iPhone 17e";

const devices = Object.values(JSON.parse(spawnSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" }).stdout).devices).flat();
const requester = devices.find((d) => d.name === sim);
if (!requester) throw new Error(`No simulator named "${sim}". Pick one from: xcrun simctl list devices available`);

const built = spawnSync(path.join(repoRoot, "scripts", "ios-run.sh"), [api, sim], {
  env: { ...process.env, IOS_AUTH_MODE: "live", TEST_MODE_LABELS: "off" }, stdio: "inherit",
});
if (built.status !== 0) throw new Error("The Requester's app didn't build or launch.");
// Forget a link from an earlier run, so only this run's Scout link becomes a QR.
spawnSync("xcrun", ["simctl", "pbcopy", requester.udid], { input: "", stdio: ["pipe", "ignore", "ignore"] });

const page = path.join(mkdtempSync(path.join(os.tmpdir(), "oneaway-judge-")), "scout.html");
console.log(`
OneAway judge demo on ${web}
  You (Requester)   the app on the ${sim} simulator. Sign in with your account.
  The judge         one real phone with the internet: Scout (Adarsh), then Helper (Runbo). No app, no sign-in.

The run
  1. You: New quest. "I want an intro to a CEO", Cash, an amount (the split shows), Find my person, hold it.
  2. You: when Adarsh is picked, tap "Send Adarsh their link", then Copy. The QR appears here and in a browser window.
  3. Judge: scan it. Runbo is picked; write one line, Vouch, then "Copy the link", then "Helper link".
  4. Judge (now Runbo): Yes, I'll help.
  5. You: Show check-in code. Judge types the PIN, Check in. "It happened" on both, then your Receipt.
Between runs: Ctrl-C, \`make judge-demo-reset REQUESTER=...\`, then \`make judge-demo\` again.
`);

let previous = "";
const tick = async () => {
  const paste = spawnSync("xcrun", ["simctl", "pbpaste", requester.udid], { encoding: "utf8" });
  const link = liveScoutLink(paste.stdout ?? "", web);
  if (!link || link === previous) return;
  previous = link;
  console.log(`\nJudge: scan this to be Adarsh, the Scout\n${await QRCode.toString(link, { type: "terminal", small: true })}`);
  const svg = await QRCode.toString(link, { type: "svg", margin: 2 });
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>Scan to be the Scout</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0a0b09;color:#f4f1e8;font:600 28px system-ui">
<div style="text-align:center"><div style="width:min(70vh,80vw);background:#fff;padding:16px;border-radius:16px">${svg}</div>
<p>Scan to be Adarsh, the Scout</p></div></body>`);
  spawnSync("open", [page]);
};
const timer = setInterval(() => void tick(), 1000);
const stop = () => { clearInterval(timer); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await new Promise(() => {});
