"""Helper link endpoints: /api/helper/{token}/... (no account; the signed link is the credential)."""

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from quests import helper
from quests.models import Quest
from quests.serializers import ConfirmRequest, ConfirmResult
from rewards.serializers import ClaimSerializer

HELPER_STATUSES = ["OPEN", "ACCEPTED", "CHECKED_IN", "COMPLETED", "FILLED", "CLOSED", "CANCELLED", "EXPIRED"]

Brief = inline_serializer(
    name="MeetupBriefView",
    fields={"brief": serializers.CharField(), "landmark": serializers.CharField(), "time": serializers.CharField()},
)


class PersonName(serializers.Serializer):
    display_name = serializers.CharField()


HelperCard = inline_serializer(
    name="HelperCard",
    fields={
        "status": serializers.ChoiceField(choices=HELPER_STATUSES),
        "message": serializers.CharField(allow_null=True),
        "ask": serializers.CharField(),
        "success_condition": serializers.CharField(allow_null=True),
        "qualifications": serializers.ListField(child=serializers.CharField()),
        "duration_minutes": serializers.IntegerField(),
        "mode": serializers.ChoiceField(choices=Quest.Mode.choices),
        "location": serializers.CharField(allow_null=True),
        "window_start": serializers.DateTimeField(allow_null=True),
        "window_end": serializers.DateTimeField(allow_null=True),
        "call_link": serializers.URLField(allow_null=True, help_text="Remote quests, once this Helper accepted"),
        "requester": PersonName(),
        "scout": PersonName(allow_null=True, help_text="Only if the Scout allowed being named (mention_allowed)"),
        "referred_by": serializers.CharField(),
        "vouch": serializers.CharField(allow_null=True),
        "vouch_by_stand_in": serializers.BooleanField(),
        "accepted_by_stand_in": serializers.BooleanField(
            help_text="An AI stand-in said yes for you; you can replace it"
        ),
        "reward": serializers.DictField(
            help_text="The Helper's share: {type, share_cents, currency, simulated} or a perk"
        ),
        "brief": Brief,
        "progress": inline_serializer(
            name="HelperProgress",
            fields={
                "checked_in": serializers.BooleanField(),
                "helper_confirmed": serializers.BooleanField(),
                "requester_confirmed": serializers.BooleanField(),
            },
        ),
        "claim": ClaimSerializer(allow_null=True, help_text="Once the quest is done: the share and the claim"),
    },
)


class AcceptRequest(serializers.Serializer):
    qualified = serializers.BooleanField(
        required=False, allow_null=True, default=None, help_text="I meet the qualifications listed"
    )
    available = serializers.BooleanField(
        required=False, allow_null=True, default=None, help_text="I'm free in the time window"
    )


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
    """First eligible accept wins. Filled → 409 ALREADY_FILLED; cancelled/expired/replaced → 410.
    Send `qualified` and `available` as true once the page shows the qualifications and time window;
    false for either is refused (400); omitted is stored as not stated."""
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


class CheckinRequest(serializers.Serializer):
    pin = serializers.RegexField(r"^\d{6}$", help_text="The 6-digit PIN under the Requester's QR")


CheckinResult = inline_serializer(
    name="CheckinResult", fields={"status": serializers.ChoiceField(choices=["CHECKED_IN"])}
)


@extend_schema(operation_id="helper_checkin", request=CheckinRequest, responses=CheckinResult, tags=["helper"])
@api_view(["POST"])
@_public
def helper_checkin(request: Request, token: str) -> Response:
    """Check in with the Requester's PIN. Wrong PIN → 403 CHECKIN_INVALID; too many → 423 PIN_LOCKED;
    expired code → 410 CHECKIN_EXPIRED. Checking in only shows you met; both still confirm."""
    from quests.checkin import checkin_with_pin

    body = CheckinRequest(data=request.data)
    body.is_valid(raise_exception=True)
    return Response(checkin_with_pin(token, body.validated_data["pin"]))


@extend_schema(operation_id="checkin_code", request=None, responses=CheckinResult, tags=["helper"])
@api_view(["POST"])
@_public
def checkin_code(request: Request, code: str) -> Response:
    """The QR path: the Requester's QR opens PUBLIC_BASE_URL/c/<code>, whose page posts here."""
    from quests.checkin import checkin_with_code

    return Response(checkin_with_code(code))


@extend_schema(operation_id="helper_confirm", request=ConfirmRequest, responses=ConfirmResult, tags=["helper"])
@api_view(["POST"])
@_public
def helper_confirm(request: Request, token: str) -> Response:
    """The Helper confirms the favor happened (or says not yet)."""
    from quests.checkin import helper_confirm as confirm

    body = ConfirmRequest(data=request.data)
    body.is_valid(raise_exception=True)
    return Response(confirm(token, **body.validated_data))


@extend_schema(
    operation_id="helper_claim_status",
    methods=["GET"],
    responses=ClaimSerializer,
    tags=["helper"],
    description="The Helper's share after completion, read back from Stripe (pays it if their account is ready).",
)
@extend_schema(
    operation_id="helper_claim_start",
    methods=["POST"],
    request=None,
    responses=ClaimSerializer,
    tags=["helper"],
    description="Claim the share (Stripe test mode): returns `account.onboarding_url` for Stripe's hosted "
    "onboarding. Accepting and doing the favor never needed this.",
)
@api_view(["GET", "POST"])
@_public
def helper_claim(request: Request, token: str) -> Response:
    return Response(helper.claim_reward(token, start=request.method == "POST"))
