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
import os
import re
import ssl
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import urllib.error
import urllib.request
from urllib.parse import parse_qsl

LOCK = threading.Lock()
COUNT = itertools.count(1)
MESSAGES: list[dict] = []


# The inbox a person reads in a browser: newest first, updated every second and a half, each OneAway link
# as a button to open it or copy it (Runbo's link goes in a different browser from Adarsh's). Built with
# textContent only, so a message can't inject markup.
# `?to=a,b&name=Adarsh` turns it into one person's phone inbox for the stage demo (`make stage-demo`): only the
# messages sent to those addresses or numbers, "Adarsh's messages", and each link opens right there.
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
/* One person's texts, as an iMessage conversation with OneAway (the stage demo's Helper phone). */
body.chatting { background: #000; font: 17px/1.3 -apple-system, BlinkMacSystemFont, sans-serif; padding-bottom: 72px; }
body.chatting main { padding: 8px 12px 24px; }
body.chatting > main > :is(h1, .lede, .setup) { display: none; }
.chat-head { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 0 10px; border-bottom: 1px solid #1c1c1e; margin: 0 -12px 8px; }
.chat-avatar { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; background: linear-gradient(#6b6b70, #48484c);
  color: #fff; font: 600 22px/1 -apple-system, sans-serif; }
.chat-name { color: #fff; font-size: 12px; }
.chat-when { text-align: center; color: #8e8e93; font-size: 11px; margin: 10px 0 6px; }
.chat-when b { font-weight: 600; }
.bubble { max-width: 78%; width: fit-content; margin: 2px 0; padding: 8px 13px; border-radius: 19px; background: #26252a; color: #fff;
  white-space: pre-wrap; overflow-wrap: anywhere; }
.bubble.last { border-bottom-left-radius: 6px; }
.preview { display: block; max-width: 78%; margin: 2px 0; border-radius: 19px; overflow: hidden; background: #26252a; color: #fff; text-decoration: none; }
.preview-art { display: grid; place-items: center; height: 120px; background: radial-gradient(circle at 30% 30%, #2a3320, #0c0e0a 70%);
  color: #d6f29a; font: 600 26px/1 -apple-system, sans-serif; letter-spacing: -0.5px; }
.preview-meta { display: block; padding: 9px 13px 11px; }
.preview-meta b { display: block; font-size: 15px; font-weight: 600; }
.preview-meta span { display: block; color: #8e8e93; font-size: 13px; }
.chat .pop { animation: pop 260ms ease-out; }
@keyframes pop { from { opacity: 0; transform: translateY(8px) scale(0.98); } to { opacity: 1; transform: none; } }
.chat-mail { margin-top: 20px; }
.compose { display: none; }
body.chatting .compose { display: flex; position: fixed; left: 0; right: 0; bottom: 0; gap: 10px; align-items: center; padding: 8px 12px 14px; background: #000; }
.compose-plus { width: 34px; height: 34px; border-radius: 50%; background: #1c1c1e; color: #8e8e93; display: grid; place-items: center; font-size: 22px; }
.compose-field { flex: 1; height: 36px; border-radius: 18px; border: 1px solid #3a3a3c; color: #636366; display: flex; align-items: center; padding: 0 14px; }
</style></head>
<body><main>
<h1>Outbox</h1>
<a class="setup" id="setup">Your OneAway setup &rarr;</a>
<p class="lede">Every text and email this local stack sent. Nothing left this Mac. Newest first, updates by itself.</p>
<div id="list"><p class="empty">Nothing sent yet.</p></div>
</main>
<div class="compose" aria-hidden="true"><span class="compose-plus">+</span><span class="compose-field">iMessage</span></div>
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
  // `&setup=<url>`: a link to this person's OneAway setup page (the stage shows Adarsh's before the run).
  const setup = params.get("setup");
  if (setup && /^https?:/.test(setup)) document.getElementById("setup").href = setup;
}
const seen = new Set();
let first = true;
function kind(url) {
  try { const part = new URL(url).pathname.split("/")[1]; return KINDS[part] || "Link"; } catch { return "Link"; }
}
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
const TITLES = { s: "Pick someone and vouch", h: "You\u2019ve been referred", c: "Check in", invite: "Be friends on OneAway" };
function title(url) {
  try { return TITLES[new URL(url).pathname.split("/")[1]] || "OneAway"; } catch { return "OneAway"; }
}
function when(at) {
  const d = at ? new Date(at * 1000) : new Date();
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
// A person's texts as an iMessage thread with OneAway: grey bubbles, the link as a preview card, oldest first.
function thread(texts) {
  const chat = el("section", "chat");
  chat.setAttribute("aria-label", "Messages from OneAway");
  const head = el("div", "chat-head");
  head.append(el("span", "chat-avatar", "O"), el("span", "chat-name", "OneAway \u203a"));
  const stamp = el("p", "chat-when");
  stamp.append(el("b", null, "iMessage"), " \u00b7 Today " + when(texts[0].at));
  chat.append(head, stamp);
  for (const m of texts) {
    const fresh = !first && !seen.has(m.id);
    const urls = (m.text.match(/https?:\\/\\/\\S+/g) || []).map((u) => u.replace(/[).,]+$/, ""));
    const words = m.text.replace(/\\s*https?:\\/\\/\\S+/g, "").trim();
    const bubble = el("div", "bubble" + (urls.length ? "" : " last") + (fresh ? " pop" : ""), words);
    chat.append(bubble);
    for (const url of urls) {
      const card = el("a", "preview" + (fresh ? " pop" : ""));
      card.href = url;
      card.setAttribute("aria-label", "Open " + kind(url));
      const art = el("span", "preview-art", "oneaway.");
      const meta = el("span", "preview-meta");
      let host = url; try { host = new URL(url).host; } catch {}
      meta.append(el("b", null, title(url)), el("span", null, host));
      card.append(art, meta);
      chat.append(card);
    }
  }
  return chat;
}
function render(all) {
  const messages = all.filter(mine);
  const list = document.getElementById("list");
  if (!messages.length) { list.replaceChildren(el("p", "empty", person ? "No messages yet." : "Nothing sent yet.")); return; }
  const texts = person ? messages.filter((m) => m.channel === "SMS") : [];
  document.body.classList.toggle("chatting", texts.length > 0);
  if (texts.length) {
    const mail = messages.filter((m) => m.channel !== "SMS").reverse().map(cardFor);
    if (mail.length) mail[0].classList.add("chat-mail");
    list.replaceChildren(thread(texts), ...mail);
    if (!first && texts.some((m) => !seen.has(m.id))) window.scrollTo({ top: 0 });
    messages.forEach((m) => seen.add(m.id));
    first = false;
    return;
  }
  const cards = messages.slice().reverse().map(cardFor);
  list.replaceChildren(...cards);
  messages.forEach((m) => seen.add(m.id));
  first = false;
}
function cardFor(m) {
  {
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
  }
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


# Real email for chosen people only (`make stage-demo` with STAGE_SCOUT_EMAIL / STAGE_HELPER_EMAIL): an email to a
# demo address in FORWARD_EMAIL_MAP ("demo@example.com=real@inbox,...") is kept here as always AND sent for real
# through Resend (FORWARD_RESEND_API_KEY, FORWARD_RESEND_FROM). Everyone else stays in this sink. Never prints an address.
FORWARD = {}
for _pair in os.environ.get("FORWARD_EMAIL_MAP", "").split(","):
    if "=" in _pair:
        _demo, _real = _pair.split("=", 1)
        FORWARD[_demo.strip().lower()] = _real.strip()
FORWARD_KEY = os.environ.get("FORWARD_RESEND_API_KEY", "")
FORWARD_FROM = os.environ.get("FORWARD_RESEND_FROM", "")


def _tls() -> ssl.SSLContext:
    """python.org's macOS Python ships without CA roots: use certifi's when it's installed."""
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def forward(number: int, data: dict) -> None:
    real = [FORWARD[r.strip().lower()] for r in data.get("to") or [] if r.strip().lower() in FORWARD]
    if not (real and FORWARD_KEY and FORWARD_FROM):
        return
    body = {k: data[k] for k in ("subject", "text", "html") if data.get(k)}
    body.update({"from": FORWARD_FROM, "to": real})
    request = urllib.request.Request(
        "https://api.resend.com/emails",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {FORWARD_KEY}", "Content-Type": "application/json", "User-Agent": "oneaway-stage"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20, context=_tls()) as response:
            print(f"message {number}: sent as a real email (Resend {response.status})", flush=True)
    except urllib.error.HTTPError as error:
        print(f"message {number}: real email refused (Resend {error.code})", flush=True)
    except OSError as error:
        print(f"message {number}: real email failed ({type(error).__name__})", flush=True)


def store(channel: str, to: str, subject: str, text: str) -> dict:
    with LOCK:
        number = next(COUNT)
        message = {"id": number, "channel": channel, "to": to, "subject": subject, "text": text, "at": time.time()}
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
            if FORWARD:  # off the request thread: the backend never waits on the real send
                threading.Thread(target=forward, args=(message["id"], data), daemon=True).start()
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
