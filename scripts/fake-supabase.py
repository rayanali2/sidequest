#!/usr/bin/env python3
"""A small local stand-in for Supabase Auth, for running sign-in with no Supabase project.
Development only; it sends no email and knows no Google.

    python3 scripts/fake-supabase.py 54321
    backend:  SUPABASE_JWT_SECRET=fake-supabase-secret-for-local-runs-only make backend
    web:      NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fake

It answers the calls the web makes (web/lib/session.ts) and the iOS app makes (ios/OneAway/SessionStore.swift):
  POST /auth/v1/otp                              "sends" a code; the code is always 123456
  POST /auth/v1/verify                           that code -> a session
  POST /auth/v1/signup                           email + password -> a session at once ("Confirm email" off)
  POST /auth/v1/token?grant_type=password        email + password -> a session
  POST /auth/v1/token?grant_type=refresh_token   a new session; the old refresh token stops working
  GET  /auth/v1/settings                         which providers are on (FAKE_SUPABASE_PROVIDERS, default email,google)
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
# Which providers the fake project has switched on, like a real project's public settings.
PROVIDERS = set(os.environ.get("FAKE_SUPABASE_PROVIDERS", "email,google").split(","))
GOOGLE_USER = {"email": "google.person@example.com", "name": "Google Person"}

LOCK = threading.Lock()
SENT: set[str] = set()  # emails a code was "sent" to
REFRESH: dict[str, dict] = {}  # refresh token -> user
CODES: dict[str, dict] = {}  # one-time auth code -> {user, challenge}
LINKS: dict[str, str] = {}  # email -> the link the sign-in email would carry
PASSWORDS: dict[str, str] = {}  # email -> password, for accounts made through /signup
NAMES: dict[str, str] = {}  # email -> the name given at sign-up (user_metadata.full_name)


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
    # supabase-swift won't decode a user without id, aud, the metadata and the two dates.
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    return {
        "access_token": jwt(user),
        "refresh_token": refresh,
        "token_type": "bearer",
        "expires_in": TTL,
        "expires_at": int(time.time()) + TTL,
        "user": {
            "id": str(uuid.uuid5(uuid.NAMESPACE_DNS, user["email"])),
            "aud": "authenticated",
            "role": "authenticated",
            "email": user["email"],
            "app_metadata": {"provider": "email"},
            "user_metadata": {"full_name": user["name"]},
            "created_at": stamp,
            "updated_at": stamp,
        },
        **extra,
    }


def person(email: str) -> dict:
    return {"email": email, "name": email.split("@")[0].replace(".", " ").title()}


def handle(path: str, query: dict, body: dict) -> tuple[int, dict]:
    if path == "/auth/v1/otp":
        if "@" not in str(body.get("email", "")):
            return 400, {"error": "validation_failed"}
        SENT.add(body["email"])
        # The link in the "email": with PKCE it comes back to redirect_to with a one-time code.
        if body.get("code_challenge") and query.get("redirect_to"):
            code = secrets.token_urlsafe(12)
            CODES[code] = {"user": person(body["email"]), "challenge": body["code_challenge"]}
            back = urlsplit(query["redirect_to"][0])
            LINKS[body["email"]] = urlunsplit(back._replace(query=(back.query + "&" if back.query else "") + urlencode({"code": code})))
        return 200, {}
    if path == "/auth/v1/last-link":  # not Supabase: lets a test "open the email" for an address
        return 200, {"link": LINKS.get(str(body.get("email", "")), "")}
    if path == "/auth/v1/verify":
        email = str(body.get("email", ""))
        if email not in SENT or body.get("token") != CODE:
            return 403, {"error_code": "otp_expired", "msg": "Token has expired or is invalid"}
        SENT.discard(email)
        return 200, session(person(email))
    if path == "/auth/v1/signup":
        email, password = str(body.get("email", "")).strip().lower(), str(body.get("password", ""))
        if "@" not in email:
            return 400, {"error_code": "validation_failed", "msg": "Unable to validate email address: invalid format"}
        if len(password) < 6:
            return 422, {"error_code": "weak_password", "msg": "Password should be at least 6 characters."}
        if email in PASSWORDS:
            return 422, {"error_code": "user_already_exists", "msg": "User already registered"}
        PASSWORDS[email] = password
        name = str((body.get("data") or {}).get("full_name") or "").strip()
        NAMES[email] = name
        return 200, session({"email": email, "name": name} if name else person(email))
    if path == "/auth/v1/token" and query.get("grant_type") == ["password"]:
        email = str(body.get("email", "")).strip().lower()
        if PASSWORDS.get(email) != str(body.get("password", "")) or email not in PASSWORDS:
            return 400, {"error_code": "invalid_credentials", "msg": "Invalid login credentials"}
        return 200, session({"email": email, "name": NAMES[email]} if NAMES.get(email) else person(email))
    if path == "/auth/v1/logout":  # Supabase says 204; this writes a body, so 200. Nothing to forget here.
        return 200, {}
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
        if url.path == "/auth/v1/settings":
            external = {name: name in PROVIDERS for name in ("email", "google", "apple", "github")}
            data = json.dumps({"external": external, "disable_signup": False}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        provider = (query.get("provider") or [""])[0]
        if url.path != "/auth/v1/authorize" or provider not in ("google", "apple"):
            self.send_error(404)
            return
        if provider not in PROVIDERS:  # what a real project answers for a provider that is off
            data = json.dumps({"code": 400, "error_code": "validation_failed", "msg": "Unsupported provider: provider is not enabled"}).encode()
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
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
