"""Friend invites, both-confirm friendships and per-friend consent (SID-51, SID-53, SID-54, SID-144)."""

from __future__ import annotations

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.db.models import Q
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact

_INVITE_SALT = "oneaway.friend-invite"


def _signer() -> signing.Signer:
    return signing.Signer(key=settings.LINK_SIGNING_SECRET, salt=_INVITE_SALT)


def friend_invite_token(user: User) -> str:
    """A stable personal invite token. Sharing it widely is fine: it can only start PENDING friendships."""
    return _signer().sign(str(user.pk))


def friend_invite_url(user: User) -> str:
    return f"{settings.PUBLIC_BASE_URL}/invite/{friend_invite_token(user)}"


def inviter_for(token: str) -> User:
    try:
        user_id = _signer().unsign(token)
    except signing.BadSignature as exc:
        raise NotFound("This invite link isn't valid.") from exc
    user = User.objects.filter(pk=user_id, is_active=True).first()
    if user is None:
        raise NotFound("This invite link isn't valid.")
    return user


def side(friendship: Friendship, user: User) -> str:
    if friendship.user_a_id == user.pk:
        return "a"
    if friendship.user_b_id == user.pk:
        return "b"
    raise PermissionDenied("That's not your friendship.")


def other(friendship: Friendship, user: User) -> User:
    return friendship.user_b if side(friendship, user) == "a" else friendship.user_a


def accept_invite(token: str, invitee: User) -> Friendship:
    """Invitee says "Yes, we're friends". Stays PENDING until the inviter confirms this person."""
    inviter = inviter_for(token)
    if inviter.pk == invitee.pk:
        raise ValidationError({"token": ["You can't accept your own invite."]})
    a, b = Friendship.ordered(inviter, invitee)
    with transaction.atomic():
        friendship, created = Friendship.objects.select_for_update().get_or_create(
            user_a=a, user_b=b, defaults={"invited_via": token.split(":")[-1][:64]}
        )
        if friendship.status == Friendship.Status.REMOVED:
            # Re-inviting after a removal starts over: both must confirm again.
            friendship.status = Friendship.Status.PENDING
            friendship.confirmed_by_a = friendship.confirmed_by_b = False
        setattr(friendship, f"confirmed_by_{side(friendship, invitee)}", True)
        friendship.refresh_status()
        friendship.save()
    return friendship


def my_friendships(user: User):
    return (
        Friendship.objects.filter(Q(user_a=user) | Q(user_b=user))
        .exclude(status=Friendship.Status.REMOVED)
        .select_related("user_a", "user_b")
        .order_by("-updated_at")
    )


def get_my_friendship(user: User, friendship_id: int) -> Friendship:
    friendship = Friendship.objects.filter(pk=friendship_id).filter(Q(user_a=user) | Q(user_b=user)).first()
    if friendship is None:
        raise NotFound("Friendship not found.")
    return friendship


def confirm_friendship(user: User, friendship_id: int) -> Friendship:
    with transaction.atomic():
        friendship = get_my_friendship(user, friendship_id)
        friendship = Friendship.objects.select_for_update().get(pk=friendship.pk)
        if friendship.status == Friendship.Status.REMOVED:
            raise ValidationError({"friendship": ["This friendship was removed. Send a new invite."]})
        setattr(friendship, f"confirmed_by_{side(friendship, user)}", True)
        friendship.refresh_status()
        friendship.save()
    return friendship


def remove_friendship(user: User, friendship_id: int) -> None:
    """Either side can end it. Consent goes with it, in both directions: becoming friends again later
    must never bring back a permission nobody was asked about this time."""
    friendship = get_my_friendship(user, friendship_id)
    with transaction.atomic():
        friendship.status = Friendship.Status.REMOVED
        friendship.save(update_fields=["status", "updated_at"])
        a, b = friendship.user_a_id, friendship.user_b_id
        RoutingConsent.objects.filter(Q(scout_id=a, requester_id=b) | Q(scout_id=b, requester_id=a)).delete()


def is_confirmed_friend(one: User, two: User) -> bool:
    if one.pk == two.pk:
        return False
    a, b = Friendship.ordered(one, two)
    return Friendship.objects.filter(user_a=a, user_b=b, status=Friendship.Status.CONFIRMED).exists()


def may_set_consent(scout: User, requester: User) -> bool:
    """A person can decide what a friend may do as soon as they said yes themselves, so the invite page
    can ask once. It has no effect until the friendship is CONFIRMED: routing checks that separately."""
    if scout.pk == requester.pk:
        return False
    a, b = Friendship.ordered(scout, requester)
    friendship = Friendship.objects.filter(user_a=a, user_b=b).exclude(status=Friendship.Status.REMOVED).first()
    return friendship is not None and getattr(friendship, f"confirmed_by_{side(friendship, scout)}")


def consent_for(scout: User, requester: User) -> RoutingConsent:
    """A missing row means both flags are off."""
    return RoutingConsent.objects.filter(scout=scout, requester=requester).first() or RoutingConsent(
        scout=scout, requester=requester
    )


def set_consent(scout: User, requester_id: int, **flags: bool) -> RoutingConsent:
    requester = User.objects.filter(pk=requester_id).first()
    if requester is None or not may_set_consent(scout, requester):
        raise PermissionDenied("You can only set consent for a friend you said yes to.")
    consent, _ = RoutingConsent.objects.get_or_create(scout=scout, requester=requester)
    for name, value in flags.items():
        setattr(consent, name, value)
    consent.save()
    return consent


def set_enrichment_allowed(user: User, allowed: bool) -> int:
    """Scout-level consent for public work lookups. Turning it off deletes cached web profiles."""
    user.enrichment_allowed = allowed
    user.save(update_fields=["enrichment_allowed"])
    if allowed:
        from questmaster import enrichment

        enrichment.start(user)  # background: build the profiles now rather than at quest time
        return 0
    return Contact.objects.filter(owner=user).exclude(public_profile=None).update(public_profile=None, enriched_at=None)
