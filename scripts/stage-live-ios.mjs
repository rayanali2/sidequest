// The deployed stage uses normal sign-in and the Scout's normal copy-link action.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { repoRoot } from "./real-run-lib.mjs";
import { terminalQr } from "./stage-console.mjs";
import { liveHelperLink } from "./live-helper-link.mjs";

const api = process.env.STAGE_API_ORIGIN || "https://api.34-122-232-9.sslip.io";
const web = process.env.STAGE_WEB_ORIGIN || "https://34-122-232-9.sslip.io";
const devicesResult = spawnSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" });
if (devicesResult.status !== 0) throw new Error("Could not list available iOS simulators");
const devices = Object.values(JSON.parse(devicesResult.stdout).devices).flat();
const selected = [];
for (const preferred of ["iPhone 17e", "iPhone 17"]) {
  const device = [preferred, "iPhone 17e", "iPhone 17", "iPhone Air", "iPhone 17 Pro", "iPhone 16e"]
    .map((name) => devices.find((d) => d.name === name && !selected.includes(d))).find(Boolean);
  if (!device) throw new Error("Two available iPhone simulators are required");
  selected.push(device);
}
const [requester, scout] = selected;
const result = spawnSync(path.join(repoRoot, "scripts", "ios-run.sh"), [api, requester.name], {
  env: { ...process.env, IOS_AUTH_MODE: "live", TEST_MODE_LABELS: "off" }, stdio: "inherit",
});
if (result.status !== 0) throw new Error("Requester app build failed");
spawnSync("xcrun", ["simctl", "boot", scout.udid], { stdio: "ignore" });
spawnSync("xcrun", ["simctl", "openurl", scout.udid, web], { stdio: "ignore" });
// Discard a previous rehearsal link before listening for the next copy.
spawnSync("xcrun", ["simctl", "pbcopy", scout.udid], { input: "", stdio: ["pipe", "ignore", "ignore"] });
console.log(`\nRequester: ${requester.name}; Scout: ${scout.name}. Sign in normally.\nOpen the Scout link in Safari, vouch, and tap Copy the link. The Helper QR appears here.\n`);
let previous = "";
const tick = async () => {
  const paste = spawnSync("xcrun", ["simctl", "pbpaste", scout.udid], { encoding: "utf8" });
  const link = liveHelperLink(paste.stdout ?? "", web);
  if (!link || link === previous) return;
  previous = link;
  console.log(`\nHelper: scan this code with the phone\n${await terminalQr(link)}`);
};
const timer = setInterval(() => void tick(), 1000);
process.on("SIGINT", () => { clearInterval(timer); process.exit(0); });
process.on("SIGTERM", () => { clearInterval(timer); process.exit(0); });
await new Promise(() => {});
