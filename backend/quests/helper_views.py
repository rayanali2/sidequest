"""Helper link endpoints: /api/helper/{token}/... (no account; the signed link is the credential)."""

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from quests import helper

HELPER_STATUSES = ["OPEN", "ACCEPTED", "COMPLETED", "FILLED", "CLOSED", "CANCELLED", "EXPIRED"]

Brief = inline_serializer(
    name="MeetupBriefView",
    fields={"brief": serializers.CharField(), "landmark": serializers.CharField(), "time": serializers.CharField()},
)

HelperCard = inline_serializer(
    name="HelperCard",
    fields={
        "status": serializers.ChoiceField(choices=HELPER_STATUSES),
        "message": serializers.CharField(allow_null=True),
        "requester": serializers.DictField(),
        "referred_by": serializers.CharField(),
        "vouch": serializers.CharField(allow_null=True),
        "vouch_by_stand_in": serializers.BooleanField(),
        "request": serializers.DictField(help_text="{ask, success_condition, qualifications[]}"),
        "duration_minutes": serializers.IntegerField(),
        "reward": serializers.DictField(help_text="The Helper's share; `simulated` for cash"),
        "meetup": serializers.DictField(help_text="{mode, location, window_start, window_end, call_link}"),
        "brief": Brief,
    },
)


class AcceptRequest(serializers.Serializer):
    qualified = serializers.BooleanField(help_text="I meet the qualifications listed")
    available = serializers.BooleanField(help_text="I'm free in the time window")


AcceptResult = inline_serializer(
    name="HelperAcceptResult",
    fields={"status": serializers.ChoiceField(choices=["ACCEPTED"]), "brief": Brief},
)

ActionResult = inline_serializer(
    name="HelperActionResult",
    fields={
        "status": serializers.ChoiceField(choices=["DECLINED", "OPTED_OUT"]),
        "message": serializers.CharField(),
    },
)


def _public(view):
    return authentication_classes([])(permission_classes([AllowAny])(view))


@extend_schema(operation_id="helper_card", responses=HelperCard, tags=["helper"])
@api_view(["GET"])
@_public
def helper_card(request: Request, token: str) -> Response:
    """What the Helper sees. 404 for an unknown link, 410 once it has expired."""
    return Response(helper.open_card(token))


@extend_schema(operation_id="helper_accept", request=AcceptRequest, responses=AcceptResult, tags=["helper"])
@api_view(["POST"])
@_public
def helper_accept(request: Request, token: str) -> Response:
    """First eligible accept wins. Filled → 409 ALREADY_FILLED; cancelled/expired/replaced → 410."""
    serializer = AcceptRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(helper.accept_helper(token, **serializer.validated_data))


@extend_schema(operation_id="helper_decline", request=None, responses=ActionResult, tags=["helper"])
@api_view(["POST"])
@_public
def helper_decline(request: Request, token: str) -> Response:
    return Response(helper.decline_helper(token))


@extend_schema(operation_id="helper_opt_out", request=None, responses=ActionResult, tags=["helper"])
@api_view(["POST"])
@_public
def helper_opt_out(request: Request, token: str) -> Response:
    """Don't contact me again: works from any link, even an expired or filled one."""
    return Response(helper.decline_helper(token, opt_out=True))
