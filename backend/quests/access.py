"""Who may watch a quest's timeline.

The Requester (authenticated) may, and so may anyone holding the quest's signed viewer token
(the stage view, or the Requester's own browser before auth lands). The token travels as
`?token=` because EventSource can't send headers. It grants read access to sanitized events only.
"""

from __future__ import annotations

from django.conf import settings
from django.core import signing

from quests.models import Quest

_SALT = "oneaway.quest-viewer"
VIEWER_TOKEN_MAX_AGE = 7 * 24 * 3600


def _signer() -> signing.TimestampSigner:
    return signing.TimestampSigner(key=settings.LINK_SIGNING_SECRET, salt=_SALT)


def viewer_token(quest: Quest) -> str:
    return _signer().sign(str(quest.pk))


def token_allows(token: str | None, quest: Quest) -> bool:
    if not token:
        return False
    try:
        value = _signer().unsign(token, max_age=VIEWER_TOKEN_MAX_AGE)
    except signing.BadSignature:  # includes SignatureExpired
        return False
    return value == str(quest.pk)


def can_view_quest(request, quest: Quest) -> bool:
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated and user.pk == quest.requester_id:
        return True
    return token_allows(request.GET.get("token"), quest)
