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
        if self.path == "/outbox":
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
