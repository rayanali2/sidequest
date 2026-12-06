// The laptop's side of `make stage-demo-ios`: what a real iPhone needs that a simulator does not.
//
// A simulator opens its inbox at 127.0.0.1. A real phone can't, and no text can reach it without Twilio, so:
//   1. publicOrigin(): an address the phone can open: STAGE_PUBLIC_ORIGIN, else a cloudflared tunnel to the web
//      port (no account), else this Mac's address on the Wi-Fi.
//   2. startConsole(): a page on the laptop that waits for the Helper's text to reach the local outbox, then shows
//      its link as a QR on that public address. The presenter scans it with the real phone (or reads it out).
// The link's path and token are the ones Django sent; only the origin is swapped, so the same page serves both.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";
import path from "node:path";
import { lanAddress, webRoot } from "../web/scripts/e2e-lib.mjs";

const QRCode = createRequire(path.join(webRoot, "package.json"))("qrcode");

/** A tunnel address cloudflared printed, or null. */
export function tunnelAddress(output) {
  return output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null;
}

/**
 * Where the real phone reaches the web server. Resolves { origin, kind: "given" | "tunnel" | "wifi", close }.
 * STAGE_TUNNEL=off skips the tunnel even when cloudflared is installed.
 */
export async function publicOrigin(webPort, { env = process.env, spawnTunnel = spawn, wait = 25000 } = {}) {
  const given = env.STAGE_PUBLIC_ORIGIN?.trim().replace(/\/+$/, "");
  if (given) {
    if (!/^https?:\/\/[^\s/]+$/.test(given)) throw new Error("STAGE_PUBLIC_ORIGIN must be an origin like https://name.trycloudflare.com");
    return { origin: given, kind: "given", close() {} };
  }
  if (env.STAGE_TUNNEL !== "off") {
    const child = spawnTunnel("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${webPort}`], { stdio: ["ignore", "pipe", "pipe"], detached: true });
    const found = await new Promise((resolve) => {
      let seen = "";
      const timer = setTimeout(() => resolve(null), wait);
      const read = (chunk) => {
        seen += chunk;
        const address = tunnelAddress(seen);
        if (address) { clearTimeout(timer); resolve(address); }
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.on("error", () => { clearTimeout(timer); resolve(null); });  // not installed
      child.on("exit", () => { clearTimeout(timer); resolve(null); });
    });
    // The tunnel runs in its own process group, so it is stopped by group (never by a missing pid: kill(0) is our own group).
    const stop = () => { if (child.pid > 0) { try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ } } };
    if (found) return { origin: found, kind: "tunnel", close: stop };
    stop();
  }
  return { origin: `http://${lanAddress()}:${webPort}`, kind: "wifi", close() {} };
}

/** The newest link path of one kind ("/h/<token>" Helper, "/s/<token>" Scout) sent to `to`, or null until it arrives. */
export function linkPath(messages, to, kind = "h") {
  const pattern = new RegExp(`https?:\\/\\/[^\\s]+(\\/${kind}\\/[A-Za-z0-9_-]+)`);
  for (const m of [...messages].reverse()) {
    if (!to.includes(m.to)) continue;
    const found = m.text.match(pattern);
    if (found) return found[1];
  }
  return null;
}

/** The Helper's link path ("/h/<token>") in the outbox, or null until the Scout has sent it. */
export const helperPath = (messages, to) => linkPath(messages, to, "h");

const page = (name, waiting) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title><style>
:root{color-scheme:light dark;--bg:#fff;--fg:#111;--mute:#6b6b6b}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0b;--fg:#f4f4f4;--mute:#9a9a9a}}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:16px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
main{min-height:100%;display:grid;place-content:center;justify-items:center;gap:20px;padding:24px;text-align:center}
h1{margin:0;font-size:28px;font-weight:600;letter-spacing:-.01em}
p{margin:0;color:var(--mute)}
#qr{width:min(70vh,70vw);aspect-ratio:1;background:#fff;border-radius:16px;padding:12px;box-sizing:border-box;display:grid;place-content:center}
#qr svg{width:100%;height:100%}
#wait{width:min(70vh,70vw);aspect-ratio:1;border:1px dashed var(--mute);border-radius:16px;display:grid;place-content:center;color:var(--mute)}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--mute);word-break:break-all;max-width:80vw}
[hidden]{display:none!important}
</style></head><body><main>
<h1>${name}</h1>
<div id="wait">${waiting}</div>
<div id="qr" hidden role="img" aria-label="${name}’s link as a QR code"></div>
<p id="hint" hidden>Scan with the camera</p>
<code id="link" hidden></code>
</main><script>
let shown = "";
async function tick() {
  try {
    const s = await (await fetch("state", { cache: "no-store" })).json();
    if (s.link && s.link !== shown) {
      shown = s.link;
      document.getElementById("qr").innerHTML = s.svg;
      document.getElementById("link").textContent = s.link;
      for (const id of ["qr", "hint", "link"]) document.getElementById(id).hidden = false;
      document.getElementById("wait").hidden = true;
    }
  } catch { /* the console is local: try again */ }
  setTimeout(tick, 1000);
}
tick();
</script></body></html>`;

/**
 * The console page for the person on the real phone. `outbox` returns the local outbox's messages.
 * Resolves { url, close, onLink } where onLink(cb) calls cb(link) once, when the text first arrives.
 * `kind` "s" shows the Scout's link instead of the Helper's (the judge demo).
 */
export async function startConsole({ outbox, name, to, origin, port = 0, kind = "h", waiting = "Waiting for the text…" }) {
  let link = null;
  let svg = "";
  const listeners = [];
  const refresh = async () => {
    if (link) return;
    let messages;
    try { messages = await outbox(); } catch { return; }
    const found = linkPath(messages, to, kind);
    if (!found) return;
    link = origin + found;
    svg = await QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    for (const cb of listeners.splice(0)) cb(link);
  };
  const server = http.createServer(async (req, res) => {
    const route = new URL(req.url, "http://x").pathname;
    if (route === "/state") {
      await refresh();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ link, svg }));
    }
    res.writeHead(route === "/" ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(route === "/" ? page(name, waiting) : "");
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const timer = setInterval(refresh, 1000);  // the terminal learns of the link even if nobody has the page open
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    onLink: (cb) => (link ? cb(link) : listeners.push(cb)),
    close() { clearInterval(timer); server.close(); },
  };
}

/** The same QR as text, for the terminal. */
export const terminalQr = (link) => QRCode.toString(link, { type: "terminal", small: true });
