#!/usr/bin/env python3
"""A local stand-in for Resend and Twilio, so a rehearsal can deliver every message to a sink instead of a phone.
Development only: nothing here reaches a real inbox or phone, and nothing is written to disk.

    python3 scripts/fake-delivery.py 12112
    FAKE_DELIVERY_BASE=http://127.0.0.1:12112 PYTHONPATH=scripts/fake-delivery-shim \\
      RESEND_API_KEY=re_fake RESEND_FROM=oneaway@example.com \\
      TWILIO_ACCOUNT_SID=ACfake TWILIO_AUTH_TOKEN=fake TWILIO_FROM=+15005550006 TWILIO_VERIFIED_NUMBERS='*' make backend

The backend posts to the two providers' fixed URLs (backend/core/messaging.py). The shim in
scripts/fake-delivery-shim/ points those two URLs here when FAKE_DELIVERY_BASE is set; with it unset
the backend is untouched. This server keeps what it was sent in memory:

    GET    /outbox          every message so far, oldest first: {"messages": [{id, channel, to, subject, text}]}
                            (a browser, which asks for text/html, gets a readable inbox instead; ?format=json forces JSON)
    DELETE /outbox          forget them
    POST   /emails          what Resend's API takes  -> {"id": "re_fake..."}
    POST   /2010-04-01/Accounts/<sid>/Messages.json   what Twilio's takes (form) -> {"sid": "SM..."}

A rehearsal reads the Scout link and the Helper link out of /outbox, as a person reads them off a phone.
The console shows only channel, subject and a message number: never an address, a number or a link.
"""

import itertools
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl

LOCK = threading.Lock()
COUNT = itertools.count(1)
MESSAGES: list[dict] = []


# The inbox a person reads in a browser: newest first, updated every second and a half, each OneAway link
# as a button to open it or copy it (Runbo's link goes in a different browser from Rythm's). Built with
# textContent only, so a message can't inject markup.
# `?to=a,b&name=Rythm` turns it into one person's phone inbox for the stage demo (`make stage-demo`): only the
# messages sent to those addresses or numbers, "Rythm's messages", and each link opens right there.
PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Outbox</title>
<style>
:root { color-scheme: light dark; --bg: #f6f6f3; --card: #fff; --ink: #1b1b18; --muted: #6b6b63; --line: #e3e3dc;
  --accent: #2f6b2f; --accent-ink: #fff; --sms: #e7f0e2; --sms-ink: #2f5b22; --email: #e5ecf5; --email-ink: #2b4a75; --new: #fff6d6; }
@media (prefers-color-scheme: dark) { :root { --bg: #111210; --card: #1b1c19; --ink: #ecece6; --muted: #9a9a90; --line: #2c2d29;
  --accent: #cfe89a; --accent-ink: #162010; --sms: #22301c; --sms-ink: #bfe0a6; --email: #1d2733; --email-ink: #a9c4e8; --new: #2e2a17; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
main { max-width: 760px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 26px; margin: 0 0 4px; }
.lede { color: var(--muted); margin: 0 0 20px; }
.empty { border: 1px dashed var(--line); border-radius: 12px; padding: 28px; text-align: center; color: var(--muted); }
article { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin: 0 0 12px; transition: background 1.5s; }
article.fresh { background: var(--new); }
header { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; margin-bottom: 8px; }
.badge { font-size: 12px; font-weight: 600; border-radius: 999px; padding: 2px 10px; }
.SMS { background: var(--sms); color: var(--sms-ink); }
.EMAIL { background: var(--email); color: var(--email-ink); }
.to { font-weight: 600; overflow-wrap: anywhere; }
.num { margin-left: auto; color: var(--muted); font-size: 13px; }
.subject { font-weight: 600; margin: 0 0 6px; }
.text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; color: var(--ink); }
.text a { color: inherit; }
.links { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.link { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.link a.open { background: var(--accent); color: var(--accent-ink); text-decoration: none; font-weight: 600; border-radius: 8px; padding: 8px 14px; }
.link button { font: inherit; background: none; color: var(--ink); border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; cursor: pointer; }
.link code { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
/* One person's phone inbox matches OneAway's own pages: always dark. */
body.person { font-size: 16px; color-scheme: dark; --bg: #0a0b09; --card: #161714; --ink: #ecece6; --muted: #9a9a90;
  --line: #2a2b27; --accent: #d6f29a; --accent-ink: #10140b; --sms: #22301c; --sms-ink: #bfe0a6; --email: #1d2733;
  --email-ink: #a9c4e8; --new: #2a2c1c; }
body.person main { padding-top: 20px; }
body.person :is(.lede, .num, .link button, .link code) { display: none; }
.setup { display: none; margin: 0 0 16px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px;
  color: var(--ink); text-decoration: none; font-weight: 600; }
body.person .setup[href] { display: block; }
body.person .link a.open { display: block; text-align: center; padding: 12px 14px; }
</style></head>
<body><main>
<h1>Outbox</h1>
<a class="setup" id="setup">Your OneAway setup &rarr;</a>
<p class="lede">Every text and email this local stack sent. Nothing left this Mac. Newest first, updates by itself.</p>
<div id="list"><p class="empty">Nothing sent yet.</p></div>
</main>
<script>
const KINDS = { s: "Scout link", h: "Helper link", c: "Check-in", invite: "Friend invite", stripe: "Stripe" };
const params = new URLSearchParams(location.search);
const wanted = (params.get("to") || "").split(",").map((v) => v.trim()).filter(Boolean);
const person = wanted.length > 0;
// Phone numbers compare by their digits, emails without case.
const norm = (v) => (/^[\\d\\s()+-]+$/.test(v) ? v.replace(/\\D/g, "") : v.toLowerCase());
const mine = (m) => !person || m.to.split(",").some((to) => wanted.map(norm).includes(norm(to.trim())));
if (person) {
  const name = params.get("name");
  document.title = name ? name + "\u2019s messages" : "Messages";
  document.querySelector("h1").textContent = document.title;
  document.body.classList.add("person");
  // `&setup=<url>`: a link to this person's OneAway setup page (the stage shows Rythm's before the run).
  const setup = params.get("setup");
  if (setup && /^https?:/.test(setup)) document.getElementById("setup").href = setup;
}
const seen = new Set();
let first = true;
function kind(url) {
  try { const part = new URL(url).pathname.split("/")[1]; return KINDS[part] || "Link"; } catch { return "Link"; }
}
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
function render(all) {
  const messages = all.filter(mine);
  const list = document.getElementById("list");
  if (!messages.length) { list.replaceChildren(el("p", "empty", person ? "No messages yet." : "Nothing sent yet.")); return; }
  const cards = messages.slice().reverse().map((m) => {
    const card = el("article");
    if (!first && !seen.has(m.id)) card.className = "fresh";
    const head = el("header");
    head.append(el("span", "badge " + m.channel, m.channel === "SMS" ? "Text" : "Email"), el("span", "to", person ? "OneAway" : "to " + m.to), el("span", "num", "#" + m.id));
    card.append(head);
    if (m.subject) card.append(el("p", "subject", m.subject));
    const body = el("p", "text");
    const urls = [];
    for (const piece of m.text.split(/(https?:\\/\\/\\S+)/)) {
      if (/^https?:\\/\\//.test(piece)) {
        const url = piece.replace(/[).,]+$/, "");
        urls.push(url);
        const a = el("a", null, url); a.href = url; if (!person) { a.target = "_blank"; a.rel = "noopener"; }
        body.append(a, piece.slice(url.length));
      } else body.append(piece);
    }
    card.append(body);
    if (urls.length) {
      const links = el("div", "links");
      for (const url of urls) {
        const row = el("div", "link");
        const open = el("a", "open", "Open " + kind(url)); open.href = url; if (!person) { open.target = "_blank"; open.rel = "noopener"; }
        const copy = el("button", null, "Copy link");
        copy.type = "button";
        copy.onclick = async () => { try { await navigator.clipboard.writeText(url); copy.textContent = "Copied"; } catch { copy.textContent = "Copy failed"; } setTimeout(() => (copy.textContent = "Copy link"), 1500); };
        row.append(open, copy, el("code", null, url));
        links.append(row);
      }
      card.append(links);
    }
    return card;
  });
  list.replaceChildren(...cards);
  messages.forEach((m) => seen.add(m.id));
  first = false;
}
let last = "";
async function poll() {
  try {
    const raw = await (await fetch("/outbox?format=json", { cache: "no-store" })).text();
    if (raw !== last) { last = raw; render(JSON.parse(raw).messages); }
  } catch { /* the stack stopped; keep what is on screen */ }
}
poll();
setInterval(poll, 1500);
</script>
</body></html>
"""


def store(channel: str, to: str, subject: str, text: str) -> dict:
    with LOCK:
        number = next(COUNT)
        message = {"id": number, "channel": channel, "to": to, "subject": subject, "text": text}
        MESSAGES.append(message)
    print(f"message {number}: {channel}" + (f", subject {subject!r}" if subject else ""), flush=True)
    return message


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # the default log line carries the path, which can carry an account id
        pass

    def reply(self, status: int, body: dict) -> None:
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def body(self) -> bytes:
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == "/outbox":
            if "text/html" in (self.headers.get("Accept") or "") and "format=json" not in query:
                raw = PAGE.encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                return self.wfile.write(raw)
            with LOCK:
                return self.reply(200, {"messages": list(MESSAGES)})
        if self.path == "/health":
            return self.reply(200, {"status": "ok"})
        self.reply(404, {"error": "not found"})

    def do_DELETE(self):
        if self.path == "/outbox":
            with LOCK:
                MESSAGES.clear()
            return self.reply(200, {"messages": []})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        raw = self.body()
        if self.path == "/emails":
            try:
                data = json.loads(raw or b"{}")
            except ValueError:
                return self.reply(422, {"name": "validation_error", "message": "bad json"})
            recipients = data.get("to") or []
            if not data.get("from") or not recipients:
                return self.reply(422, {"name": "validation_error", "message": "from and to are required"})
            message = store("EMAIL", ", ".join(recipients), data.get("subject", ""), data.get("text", ""))
            return self.reply(200, {"id": f"re_fake{message['id']:06d}"})
        if re.fullmatch(r"/2010-04-01/Accounts/[A-Za-z0-9]+/Messages\.json", self.path):
            form = dict(parse_qsl(raw.decode()))
            if not (form.get("To") and form.get("From") and form.get("Body")):
                return self.reply(400, {"code": 21604, "message": "To, From and Body are required"})
            message = store("SMS", form["To"], "", form["Body"])
            return self.reply(201, {"sid": f"SMfake{message['id']:06d}", "status": "queued"})
        self.reply(404, {"error": "not found"})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 12112
    print(f"fake Resend and Twilio on http://127.0.0.1:{port} (development only, nothing is delivered)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
