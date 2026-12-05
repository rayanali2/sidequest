"""Signed, expiring, role-scoped links for Scouts and Helpers (SID-73).

The raw token only lives in the URL; we store an HMAC of it. A Scout token can't open a Helper page
and vice versa (a role mismatch looks exactly like an unknown token). Expiry follows the quest, never
the 30-second stand-in timer, so a real person's late action can still override a stand-in.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework.exceptions import NotFound

from core.errors import LinkExpired
from quests.models import Invite, Route

PATHS = {Invite.Role.SCOUT: "s", Invite.Role.HELPER: "h", Invite.Role.CLAIM: "claim"}


def hash_token(raw: str) -> str:
    return hmac.new(settings.LINK_SIGNING_SECRET.encode(), raw.encode(), hashlib.sha256).hexdigest()


def invite_url(role: str, raw: str) -> str:
    return f"{settings.PUBLIC_BASE_URL}/{PATHS[role]}/{raw}"


def mint_invite(route: Route, role: str, channel: str = Invite.Channel.LINK) -> tuple[Invite, str]:
    """Create an Invite and return (invite, raw_token). The raw token is never stored."""
    raw = secrets.token_urlsafe(24)
    expires = timezone.now() + timedelta(hours=settings.INVITE_TTL_HOURS)
    if route.quest.expiry:
        expires = min(expires, route.quest.expiry)
    invite = Invite.objects.create(
        route=route, role=role, channel=channel, token_hash=hash_token(raw), expires_at=expires
    )
    return invite, raw


def resolve_invite(raw: str, role: str, *, mark_redeemed: bool = True) -> Invite:
    invite = (
        Invite.objects.select_related("route", "route__quest", "route__scout")
        .filter(token_hash=hash_token(raw or ""), role=role)
        .first()
    )
    if invite is None:
        raise NotFound("This link isn't valid.")
    if invite.expires_at <= timezone.now():
        raise LinkExpired()
    if mark_redeemed and invite.redeemed_at is None:
        invite.redeemed_at = timezone.now()
        invite.save(update_fields=["redeemed_at"])
    return invite
