"""Supabase JWT authentication for DRF (SID-50).

Supabase owns sign-in (Google with Contacts scope, Apple, email). Clients send the Supabase access
token as `Authorization: Bearer <jwt>`; Django verifies it and loads or creates the User by `sub`.

Verification uses SUPABASE_JWT_SECRET (HS256 projects) or the project's JWKS (asymmetric keys,
SUPABASE_JWKS_URL or derived from SUPABASE_URL). With neither configured, Bearer tokens are
rejected and the API still works for public endpoints.

DEV ONLY: with DEBUG and DEV_AUTH_ENABLED (or PERSONA_SIGNIN on a demo server), an `X-Dev-User: <username>` header
signs in as a seeded test persona (is_test=True). Never works for real users.
"""

from __future__ import annotations

import logging
from functools import lru_cache

import jwt
from django.conf import settings
from django.db import IntegrityError, transaction
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from rest_framework import authentication, exceptions

from accounts.models import User

logger = logging.getLogger(__name__)

AUDIENCE = "authenticated"


class SessionExpired(exceptions.AuthenticationFailed):
    default_detail = "Your session expired. Please sign in again."


@lru_cache(maxsize=1)
def _jwks_client(url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(url, cache_keys=True, lifespan=3600)


def _jwks_url() -> str:
    if settings.SUPABASE_JWKS_URL:
        return settings.SUPABASE_JWKS_URL
    if settings.SUPABASE_URL:
        return settings.SUPABASE_URL.rstrip("/") + "/auth/v1/.well-known/jwks.json"
    return ""


def decode_supabase_jwt(token: str) -> dict:
    """Verify signature, audience and expiry. Raises AuthenticationFailed / SessionExpired."""
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        raise exceptions.AuthenticationFailed("Malformed token.") from exc

    algorithm = header.get("alg", "")
    try:
        if algorithm == "HS256":
            if not settings.SUPABASE_JWT_SECRET:
                raise exceptions.AuthenticationFailed("Sign-in isn't configured on this server.")
            key = settings.SUPABASE_JWT_SECRET
        elif algorithm in {"RS256", "ES256"}:
            url = _jwks_url()
            if not url:
                raise exceptions.AuthenticationFailed("Sign-in isn't configured on this server.")
            key = _jwks_client(url).get_signing_key_from_jwt(token).key
        else:
            raise exceptions.AuthenticationFailed("Unsupported token algorithm.")
        return jwt.decode(
            token, key, algorithms=[algorithm], audience=AUDIENCE, options={"require": ["exp", "sub"]}, leeway=10
        )
    except jwt.ExpiredSignatureError as exc:
        raise SessionExpired() from exc
    except jwt.PyJWKClientError as exc:
        logger.warning("Could not fetch Supabase signing keys: %s", exc)
        raise exceptions.AuthenticationFailed("Couldn't verify sign-in right now.") from exc
    except jwt.PyJWTError as exc:
        raise exceptions.AuthenticationFailed("Invalid token.") from exc


def user_from_claims(claims: dict) -> User:
    """Load the User for this Supabase subject, creating it on first sign-in."""
    sub = claims["sub"]
    metadata = claims.get("user_metadata") or {}
    email = claims.get("email") or ""
    display_name = metadata.get("full_name") or metadata.get("name") or email.split("@")[0]
    user = User.objects.filter(supabase_sub=sub).first()
    if user:
        return user
    try:
        with transaction.atomic():
            return User.objects.create(
                username=f"sb-{sub}"[:150],
                supabase_sub=sub,
                email=email,
                display_name=display_name[:120],
                photo_url=(metadata.get("avatar_url") or metadata.get("picture") or "")[:200],
            )
    except IntegrityError:  # two first requests raced; the other one created it
        return User.objects.get(supabase_sub=sub)


class SupabaseJWTAuthentication(authentication.BaseAuthentication):
    keyword = "Bearer"

    def authenticate(self, request):
        header = authentication.get_authorization_header(request).split()
        if not header or header[0].lower() != self.keyword.lower().encode():
            return None
        if len(header) != 2:
            raise exceptions.AuthenticationFailed("Invalid Authorization header.")
        claims = decode_supabase_jwt(header[1].decode())
        user = user_from_claims(claims)
        if not user.is_active:
            raise exceptions.AuthenticationFailed("This account is disabled.")
        return (user, claims)

    def authenticate_header(self, request) -> str:
        # Makes DRF answer 401 (not 403) so clients know to refresh the session.
        return 'Bearer realm="api"'


class DevUserAuthentication(authentication.BaseAuthentication):
    """`X-Dev-User: demo_rayan` → that seeded test user. DEBUG + DEV_AUTH_ENABLED, or PERSONA_SIGNIN (a demo server)."""

    def authenticate(self, request):
        username = request.headers.get("X-Dev-User")
        if not username or not ((settings.DEBUG and settings.DEV_AUTH_ENABLED) or settings.PERSONA_SIGNIN):
            return None
        user = User.objects.filter(username=username, is_test=True, is_active=True).first()
        if user is None:
            raise exceptions.AuthenticationFailed("Unknown test user.")
        return (user, None)


class SupabaseJWTScheme(OpenApiAuthenticationExtension):
    target_class = "accounts.auth.SupabaseJWTAuthentication"
    name = "supabaseJWT"

    def get_security_definition(self, auto_schema):
        return {"type": "http", "scheme": "bearer", "bearerFormat": "JWT", "description": "Supabase access token"}


class DevUserScheme(OpenApiAuthenticationExtension):
    target_class = "accounts.auth.DevUserAuthentication"
    name = "devUser"

    def get_security_definition(self, auto_schema):
        return {"type": "apiKey", "in": "header", "name": "X-Dev-User", "description": "DEBUG only: seeded test user"}
