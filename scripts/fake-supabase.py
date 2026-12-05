#!/usr/bin/env python3
"""A small local stand-in for Supabase Auth, for running sign-in with no Supabase project.
Development only; it sends no email and knows no Google.

    python3 scripts/fake-supabase.py 54321
    backend:  SUPABASE_JWT_SECRET=fake-supabase-secret-for-local-runs-only make backend
    web:      NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fake

It answers the calls the web makes (web/lib/session.ts):
  POST /auth/v1/otp                              "sends" a code; the code is always 123456
  POST /auth/v1/verify                           that code -> a session
  POST /auth/v1/token?grant_type=refresh_token   a new session; the old refresh token stops working
  GET  /auth/v1/authorize?provider=google|apple  straight back to redirect_to with a one-time code
  POST /auth/v1/token?grant_type=pkce            that code plus the PKCE verifier -> a session
Access tokens are HS256 JWTs signed with the secret above, which is how the backend verifies them.
FAKE_SUPABASE_TTL (seconds, default 3600) shortens them to exercise refresh.
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit

SECRET = os.environ.get("SUPABASE_JWT_SECRET", "fake-supabase-secret-for-local-runs-only")
ANON = os.environ.get("FAKE_SUPABASE_ANON", "anon-fake")
TTL = int(os.environ.get("FAKE_SUPABASE_TTL", "3600"))
CODE = "123456"
GOOGLE_USER = {"email": "google.person@example.com", "name": "Google Person"}

LOCK = threading.Lock()
SENT: set[str] = set()  # emails a code was "sent" to
REFRESH: dict[str, dict] = {}  # refresh token -> user
CODES: dict[str, dict] = {}  # one-time auth code -> {user, challenge}


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def jwt(user: dict) -> str:
    now = int(time.time())
    header = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    claims = {
        "aud": "authenticated",
        "role": "authenticated",
        "sub": str(uuid.uuid5(uuid.NAMESPACE_DNS, user["email"])),
        "email": user["email"],
        "user_metadata": {"full_name": user["name"]},
        "iat": now,
        "exp": now + TTL,
    }
    body = b64(json.dumps(claims).encode())
    signature = hmac.new(SECRET.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{b64(signature)}"


def session(user: dict, **extra) -> dict:
    refresh = secrets.token_urlsafe(16)
    REFRESH[refresh] = user
    return {
        "access_token": jwt(user),
        "refresh_token": refresh,
        "token_type": "bearer",
        "expires_in": TTL,
        "expires_at": int(time.time()) + TTL,
        "user": {"email": user["email"]},
        **extra,
    }


def person(email: str) -> dict:
    return {"email": email, "name": email.split("@")[0].replace(".", " ").title()}


def handle(path: str, query: dict, body: dict) -> tuple[int, dict]:
    if path == "/auth/v1/otp":
        if "@" not in str(body.get("email", "")):
            return 400, {"error": "validation_failed"}
        SENT.add(body["email"])
        return 200, {}
    if path == "/auth/v1/verify":
        email = str(body.get("email", ""))
        if email not in SENT or body.get("token") != CODE:
            return 403, {"error_code": "otp_expired", "msg": "Token has expired or is invalid"}
        SENT.discard(email)
        return 200, session(person(email))
    if path == "/auth/v1/token" and query.get("grant_type") == ["refresh_token"]:
        user = REFRESH.pop(str(body.get("refresh_token", "")), None)  # rotation: each one works once
        if user is None:
            return 400, {"error_code": "refresh_token_not_found", "msg": "Invalid Refresh Token"}
        return 200, session(user)
    if path == "/auth/v1/token" and query.get("grant_type") == ["pkce"]:
        grant = CODES.pop(str(body.get("auth_code", "")), None)
        verifier = str(body.get("code_verifier", ""))
        if grant is None or b64(hashlib.sha256(verifier.encode()).digest()) != grant["challenge"]:
            return 400, {"error_code": "bad_code_verifier", "msg": "Invalid flow state"}
        return 200, session(grant["user"], provider_token="fake-google-provider-token")
    return 404, {"error": f"the fake has no {path}"}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        if url.path != "/auth/v1/authorize" or query.get("provider") not in (["google"], ["apple"]):
            self.send_error(404)
            return
        code = secrets.token_urlsafe(12)
        with LOCK:
            CODES[code] = {"user": GOOGLE_USER, "challenge": (query.get("code_challenge") or [""])[0]}
        back = urlsplit((query.get("redirect_to") or [""])[0])
        target = urlunsplit(back._replace(query=(back.query + "&" if back.query else "") + urlencode({"code": code})))
        self.send_response(302)
        self.send_header("Location", target)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:
        url = urlsplit(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            body = {}
        with LOCK:
            if self.headers.get("apikey") != ANON:
                status, payload = 401, {"message": "Invalid API key"}
            else:
                status, payload = handle(url.path, parse_qs(url.query), body if isinstance(body, dict) else {})
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, pattern: str, *args) -> None:
        sys.stderr.write("fake-supabase: " + pattern % args + "\n")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 54321
    print(f"fake Supabase Auth on http://127.0.0.1:{port} (development only; the email code is {CODE})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
