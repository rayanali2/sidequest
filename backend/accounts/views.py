from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from accounts import services
from accounts.serializers import (
    ConsentSerializer,
    ConsentUpdateSerializer,
    FriendInviteSerializer,
    FriendshipSerializer,
    InvitePreviewSerializer,
    MeSerializer,
)
from rewards.serializers import PayoutStatusSerializer


@extend_schema(methods=["GET"], operation_id="me_get", responses=MeSerializer)
@extend_schema(methods=["PATCH"], operation_id="me_update", request=MeSerializer, responses=MeSerializer)
@api_view(["GET", "PATCH"])
def me(request: Request) -> Response:
    """The signed-in user. PATCH display_name or enrichment_allowed (off deletes cached web profiles)."""
    user = request.user
    if request.method == "PATCH":
        serializer = MeSerializer(user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if "enrichment_allowed" in serializer.validated_data:
            services.set_enrichment_allowed(user, serializer.validated_data.pop("enrichment_allowed"))
        serializer.save()
    return Response(MeSerializer(user).data)


@extend_schema(
    methods=["GET"],
    operation_id="me_payouts",
    responses=PayoutStatusSerializer,
    description="The Scout's Stripe test-mode account for their 20% shares, read back from Stripe while pending.",
)
@extend_schema(
    methods=["POST"],
    operation_id="me_payouts_connect",
    request=None,
    responses=PayoutStatusSerializer,
    description="Connect Stripe (test mode) to receive Scout shares: returns `onboarding_url` for Stripe's hosted "
    "onboarding. Optional: a Scout without it can still vouch; their share waits as unclaimed.",
)
@api_view(["GET", "POST"])
def me_payouts(request: Request) -> Response:
    from rewards import payouts

    if request.method == "POST":
        return Response(payouts.onboard(user=request.user))
    return Response(payouts.status_for_user(request.user))


@extend_schema(operation_id="friend_invite_create", request=None, responses=FriendInviteSerializer)
@api_view(["POST"])
def create_friend_invite(request: Request) -> Response:
    """Your personal invite link. Anyone who opens it can only start a PENDING friendship."""
    return Response(
        {"token": services.friend_invite_token(request.user), "url": services.friend_invite_url(request.user)}
    )


@extend_schema(operation_id="friend_invite_preview", responses=InvitePreviewSerializer)
@api_view(["GET"])
@permission_classes([AllowAny])
def friend_invite_preview(request: Request, token: str) -> Response:
    """Public: who sent this invite (name + photo only), for the landing page."""
    inviter = services.inviter_for(token)
    return Response(InvitePreviewSerializer({"inviter": inviter}).data)


@extend_schema(operation_id="friend_invite_accept", request=None, responses={201: FriendshipSerializer})
@api_view(["POST"])
def accept_friend_invite(request: Request, token: str) -> Response:
    """Invitee taps "Yes, we're friends". The inviter still has to confirm this person."""
    friendship = services.accept_invite(token, request.user)
    return Response(FriendshipSerializer(friendship, context={"request": request}).data, status=status.HTTP_201_CREATED)


@extend_schema(operation_id="friends_list", responses=FriendshipSerializer(many=True))
@api_view(["GET"])
def friends(request: Request) -> Response:
    """Pending and confirmed friends, with confirmation and routing-consent flags."""
    rows = services.my_friendships(request.user)
    return Response(FriendshipSerializer(rows, many=True, context={"request": request}).data)


@extend_schema(operation_id="friend_confirm", request=None, responses=FriendshipSerializer)
@api_view(["POST"])
def confirm_friend(request: Request, friendship_id: int) -> Response:
    friendship = services.confirm_friendship(request.user, friendship_id)
    return Response(FriendshipSerializer(friendship, context={"request": request}).data)


@extend_schema(operation_id="friend_remove", request=None, responses={204: None})
@api_view(["DELETE"])
def remove_friend(request: Request, friendship_id: int) -> Response:
    services.remove_friendship(request.user, friendship_id)
    return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema(operation_id="consents_list", responses=ConsentSerializer(many=True))
@api_view(["GET"])
def consents(request: Request) -> Response:
    """As a Scout: one entry per friend you said yes to (confirmed, or still waiting for them to confirm
    you; nothing is routed until both confirmed). Missing rows mean both flags off."""
    rows = []
    for friendship in services.my_friendships(request.user):
        friend = services.other(friendship, request.user)
        if services.may_set_consent(request.user, friend):
            rows.append(services.consent_for(request.user, friend))
    return Response(ConsentSerializer(rows, many=True).data)


@extend_schema(operation_id="consent_update", request=ConsentUpdateSerializer, responses=ConsentSerializer)
@api_view(["PATCH"])
def update_consent(request: Request, requester_id: int) -> Response:
    """Set "Let {Requester} find people in my contacts" and/or "Name me in invites". Revocable any time."""
    serializer = ConsentUpdateSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    consent = services.set_consent(request.user, requester_id, **serializer.validated_data)
    return Response(ConsentSerializer(consent).data)
