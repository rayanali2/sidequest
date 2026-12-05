"""Scout link endpoints: /api/scout/{token}/... (no account; the signed link is the credential)."""

from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from quests import scout
from quests.event_types import EventType
from quests.events import record_event
from quests.models import Invite, Route
from quests.tokens import resolve_invite


def _route_for(token: str) -> Route:
    invite = resolve_invite(token, Invite.Role.SCOUT, mark_redeemed=False)
    if invite.redeemed_at is None:
        invite.redeemed_at = timezone.now()
        invite.save(update_fields=["redeemed_at"])
        route = invite.route
        record_event(
            quest=route.quest,
            type=EventType.SCOUT_OPENED,
            actor=route.scout.display_name or "Scout",
            actor_kind="HUMAN",
            reference=str(route.pk),
            summary="The Scout opened their link.",
        )
    return invite.route


ScoutCard = inline_serializer(
    name="ScoutCard",
    fields={
        "status": serializers.ChoiceField(choices=["OPEN", "CLOSED"]),
        "message": serializers.CharField(allow_null=True),
        "requester": serializers.DictField(),
        "quest": serializers.DictField(),
        "reward": serializers.DictField(),
        "suggested_helpers": serializers.ListField(child=serializers.DictField()),
        "stand_in": serializers.BooleanField(),
        "clarification": serializers.CharField(allow_null=True),
    },
)


class VouchRequest(serializers.Serializer):
    contact_id = serializers.IntegerField(required=False, allow_null=True)
    new_person = serializers.DictField(
        required=False, help_text="{name, email?, phone?} for someone not in your contacts"
    )
    vouch = serializers.CharField(max_length=280)


VouchResponse = inline_serializer(
    name="VouchResult",
    fields={
        "status": serializers.ChoiceField(choices=["VOUCHED", "CLARIFY"]),
        "clarification": serializers.CharField(required=False),
        "helper_link": serializers.URLField(required=False),
        "share_text": serializers.CharField(required=False),
    },
)


class ForwardRequest(serializers.Serializer):
    channel = serializers.ChoiceField(choices=["SHARE", "COPY", "SEND_FOR_ME"])


class DeclineRequest(serializers.Serializer):
    reason = serializers.ChoiceField(choices=["cant_help", "no_fit"])


StatusResponse = inline_serializer(
    name="ScoutActionResult",
    fields={
        # NOT_SENT: "Send for me" had no working email/SMS; the route stays VOUCHED and the copy link still works.
        "status": serializers.ChoiceField(choices=["FORWARDED", "NOT_SENT", "DECLINED"]),
        "message": serializers.CharField(required=False),
    },
)


def _public(view):
    return authentication_classes([])(permission_classes([AllowAny])(view))


@extend_schema(operation_id="scout_card", responses=ScoutCard, tags=["scout"])
@api_view(["GET"])
@_public
def scout_card(request: Request, token: str) -> Response:
    """What the Scout sees: the ask, their share, and suggested Helpers from their own contacts."""
    return Response(scout.scout_card(_route_for(token)))


@extend_schema(
    operation_id="scout_contacts",
    tags=["scout"],
    parameters=[OpenApiParameter("search", OpenApiTypes.STR)],
    responses=inline_serializer(
        name="ScoutContact",
        many=True,
        fields={
            "contact_id": serializers.IntegerField(),
            "display_name": serializers.CharField(),
            "title": serializers.CharField(allow_null=True),
            "company": serializers.CharField(allow_null=True),
        },
    ),
)
@api_view(["GET"])
@_public
def scout_contacts(request: Request, token: str) -> Response:
    """Search the Scout's own contacts to pick someone other than the suggestions."""
    return Response(scout.search_own_contacts(_route_for(token), request.query_params.get("search", "").strip()))


@extend_schema(operation_id="scout_vouch", request=VouchRequest, responses=VouchResponse, tags=["scout"])
@api_view(["POST"])
@_public
def scout_vouch(request: Request, token: str) -> Response:
    serializer = VouchRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    result = scout.vouch(
        _route_for(token), contact_id=data.get("contact_id"), new_person=data.get("new_person"), text=data["vouch"]
    )
    return Response(result)


@extend_schema(operation_id="scout_forward", request=ForwardRequest, responses=StatusResponse, tags=["scout"])
@api_view(["POST"])
@_public
def scout_forward(request: Request, token: str) -> Response:
    serializer = ForwardRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(scout.forward(_route_for(token), channel=serializer.validated_data["channel"]))


@extend_schema(operation_id="scout_decline", request=DeclineRequest, responses=StatusResponse, tags=["scout"])
@api_view(["POST"])
@_public
def scout_decline(request: Request, token: str) -> Response:
    serializer = DeclineRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(scout.decline(_route_for(token), reason=serializer.validated_data["reason"]))
