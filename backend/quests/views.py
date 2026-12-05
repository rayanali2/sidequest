"""Quest timeline: SSE stream + polling fallback (SID-47), and /metrics (SID-48)."""

from __future__ import annotations

import asyncio
import json
import time
import uuid

from asgiref.sync import sync_to_async
from django.conf import settings
from django.http import JsonResponse, StreamingHttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from core.errors import ErrorCode, error_body
from quests.access import can_view_quest
from quests.metrics import compute_metrics
from quests.models import Event, Quest
from quests.serializers import (
    ConfirmRequest,
    ConfirmResult,
    ManualScoutPickSerializer,
    PaymentRequestSerializer,
    QuestCreateSerializer,
    QuestEventPage,
    QuestEventSerializer,
    QuestSerializer,
    ReceiptSerializer,
    RequesterPaymentSerializer,
    ScoutDispatchSerializer,
    SplitSerializer,
)
from quests.services import create_quest
from rewards.split import SplitError, split_reward

PAGE_SIZE = 200


def _parse_after(value: str | None) -> int:
    try:
        return max(int(value), 0) if value else 0
    except (TypeError, ValueError):
        return 0


AFTER_PARAM = OpenApiParameter("after", OpenApiTypes.INT, description="Only events with id > after")
TOKEN_PARAM = OpenApiParameter("token", OpenApiTypes.STR, description="Signed viewer token (if not the Requester)")


@extend_schema(operation_id="quest_events", parameters=[AFTER_PARAM, TOKEN_PARAM], responses=QuestEventPage)
@api_view(["GET"])
@permission_classes([AllowAny])  # access is checked per quest below
def quest_events(request: Request, quest_id: uuid.UUID) -> Response:
    """Polling fallback for the live timeline: the same payloads the SSE stream sends."""
    quest = get_object_or_404(Quest, pk=quest_id)
    if not can_view_quest(request, quest):
        raise PermissionDenied("You can't view this quest.")
    after = _parse_after(request.query_params.get("after"))
    events = list(Event.objects.filter(quest=quest, id__gt=after).order_by("id")[:PAGE_SIZE])
    return Response(
        {
            "events": QuestEventSerializer(events, many=True).data,
            "last_id": events[-1].pk if events else after,
            "quest_status": quest.status,
            "done": quest.is_final and len(events) < PAGE_SIZE and _settled(quest.pk),
        }
    )


def _settled(quest_id: uuid.UUID) -> bool:
    """A finished quest's log is complete once nothing has been written for SSE_END_GRACE_SECONDS: the
    reward split, the Stripe charge/Transfers and the summary all land just after the final step."""
    newest = Event.objects.filter(quest_id=quest_id).order_by("-id").values_list("timestamp", flat=True).first()
    return newest is None or (timezone.now() - newest).total_seconds() >= settings.SSE_END_GRACE_SECONDS


@extend_schema(operation_id="quest_receipt", parameters=[TOKEN_PARAM], responses=ReceiptSerializer)
@api_view(["GET"])
@permission_classes([AllowAny])  # access is checked per quest below
def quest_receipt(request: Request, quest_id: uuid.UUID) -> Response:
    """The receipt: the real path (Requester → Scout → Helper), the vouch, the evidence, the outcome and the
    split, with every AI stand-in step marked. Open any time; before completion it shows where things stand.
    Never anyone's email, phone or profile URL. The Helper is named from the Scout's vouch on; the vouch's
    words appear once they accepted."""
    from quests.receipt import build

    quest = get_object_or_404(Quest.objects.select_related("requester"), pk=quest_id)
    if not can_view_quest(request, quest):
        raise PermissionDenied("You can't view this quest.")
    return Response(build(quest))


def _sse(event: Event) -> str:
    payload = json.dumps(QuestEventSerializer(event).data, default=str)
    return f"id: {event.pk}\nevent: {event.type}\ndata: {payload}\n\n"


async def _event_stream(quest_id: uuid.UUID, after: int):
    """Poll the event log and push new rows. Works with any number of uvicorn workers."""
    last_id = after
    started = last_beat = time.monotonic()
    yield "retry: 2000\n\n"
    while True:
        batch = [e async for e in Event.objects.filter(quest_id=quest_id, id__gt=last_id).order_by("id")[:PAGE_SIZE]]
        for event in batch:
            last_id = event.pk
            yield _sse(event)
        now = time.monotonic()
        if not batch:
            status = await Quest.objects.filter(pk=quest_id).values_list("status", flat=True).afirst()
            if status in Quest.FINAL_STATUSES and await sync_to_async(_settled)(quest_id):
                # Final and quiet: the split, payment and summary events have had time to land.
                yield f"event: end\ndata: {json.dumps({'quest_status': status, 'last_id': last_id})}\n\n"
                return
            if now - last_beat >= settings.SSE_HEARTBEAT_SECONDS:
                last_beat = now
                yield ": ping\n\n"
        if now - started >= settings.SSE_MAX_SECONDS:
            return  # the client reconnects with Last-Event-ID
        await asyncio.sleep(settings.SSE_POLL_SECONDS)


async def quest_event_stream(request, quest_id: uuid.UUID):
    """GET /api/quests/{id}/events/stream — Server-Sent Events, resumable via Last-Event-ID."""
    quest = await Quest.objects.filter(pk=quest_id).afirst()
    if quest is None:
        return JsonResponse(error_body(ErrorCode.NOT_FOUND, "Quest not found."), status=404)
    await request.auser()  # resolve the lazy user in async context before the sync check
    if not await sync_to_async(can_view_quest)(request, quest):
        return JsonResponse(error_body(ErrorCode.PERMISSION_DENIED, "You can't view this quest."), status=403)
    after = _parse_after(request.headers.get("Last-Event-ID") or request.GET.get("after"))
    response = StreamingHttpResponse(_event_stream(quest.pk, after), content_type="text/event-stream")
    response["Cache-Control"] = "no-cache, no-transform"
    response["X-Accel-Buffering"] = "no"  # don't let a proxy buffer the stream
    return response


MetricsResponse = inline_serializer(
    name="Metrics",
    fields={
        "quests": serializers.IntegerField(),
        "finished": serializers.IntegerField(),
        "completed": serializers.IntegerField(),
        "completion_rate": serializers.FloatField(allow_null=True),
        "stand_in_rate": serializers.FloatField(allow_null=True),
        "median": serializers.DictField(child=serializers.FloatField(allow_null=True)),
        "per_quest": serializers.ListField(child=serializers.DictField()),
        "includes_test_data": serializers.BooleanField(),
    },
)


@extend_schema(
    operation_id="metrics",
    parameters=[OpenApiParameter("include_test", OpenApiTypes.BOOL, description="Include seeded/rehearsal quests")],
    responses=MetricsResponse,
    tags=["system"],
)
@api_view(["GET"])
@permission_classes([AllowAny])
def metrics(request: Request) -> Response:
    """Time to Scout / accept / complete, completion rate and stand-in rate, from real events only."""
    include_test = request.query_params.get("include_test", "").lower() in {"1", "true", "yes"}
    return Response(compute_metrics(include_test=include_test))


@extend_schema(methods=["GET"], operation_id="quests_list", responses=QuestSerializer(many=True))
@extend_schema(
    methods=["POST"],
    operation_id="quests_create",
    request=QuestCreateSerializer,
    responses={201: QuestSerializer, 200: QuestSerializer},
    description="Create a quest. QuestMaster structures and screens the ask first; a rejected ask returns 422 "
    "SCREENING_REJECTED with a plain explanation and nothing is created. Same idempotency_key → same quest (200).",
)
@api_view(["GET", "POST"])
def quests(request: Request) -> Response:
    if request.method == "GET":
        rows = Quest.objects.filter(requester=request.user).order_by("-created_at")[:50]
        return Response(QuestSerializer(rows, many=True).data)
    serializer = QuestCreateSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    quest, created = create_quest(request.user, dict(serializer.validated_data))
    return Response(QuestSerializer(quest).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


@extend_schema(operation_id="quest_detail", responses=QuestSerializer)
@api_view(["GET"])
def quest_detail(request: Request, quest_id: uuid.UUID) -> Response:
    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    return Response(QuestSerializer(quest).data)


@extend_schema(
    operation_id="split_preview",
    parameters=[
        OpenApiParameter("reward_cents", OpenApiTypes.INT, required=True),
        OpenApiParameter("currency", OpenApiTypes.STR, description="ISO code, default CAD"),
    ],
    responses=SplitSerializer,
)
@api_view(["GET"])
def split_preview(request: Request) -> Response:
    """The Helper/Scout split shown before the button (80/20, integer cents, simulated)."""
    try:
        cents = int(request.query_params.get("reward_cents", ""))
        split = split_reward(cents, request.query_params.get("currency", "CAD"))
    except (ValueError, SplitError) as exc:
        raise ValidationError({"reward_cents": [str(exc) or "Must be a whole number of cents."]}) from exc
    return Response(split.as_dict())


@extend_schema(
    operation_id="quest_eligible_scouts",
    responses=inline_serializer(
        name="EligibleScout",
        fields={
            "id": serializers.IntegerField(),
            "display_name": serializers.CharField(),
            "photo_url": serializers.CharField(),
        },
        many=True,
    ),
)
@api_view(["GET"])
def quest_eligible_scouts(request: Request, quest_id: uuid.UUID) -> Response:
    """Friends who could be the Scout for this quest (consent given, has contacts, not tried yet)."""
    from accounts.serializers import PublicUserSerializer
    from quests.routing import eligible_scouts

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    return Response(PublicUserSerializer(eligible_scouts(request.user, quest), many=True).data)


@extend_schema(
    operation_id="quest_pick_scout", request=ManualScoutPickSerializer, responses={201: ScoutDispatchSerializer}
)
@api_view(["POST"])
def quest_pick_scout(request: Request, quest_id: uuid.UUID) -> Response:
    """Manual Scout pick (SID-72): the first working path, and the fallback when ranking fails."""
    from accounts.models import User
    from quests.dispatch import manual_pick

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    serializer = ManualScoutPickSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    scout = User.objects.filter(pk=serializer.validated_data["scout_id"]).first()
    if scout is None:
        raise ValidationError({"scout_id": ["Unknown friend."]})
    route, link = manual_pick(quest, scout, request.user)
    body = {"route_id": route.pk, "scout": {"id": scout.pk, "display_name": scout.display_name}, "scout_link": link}
    return Response(body, status=status.HTTP_201_CREATED)


@extend_schema(
    operation_id="quest_run",
    request=None,
    responses={202: QuestSerializer, 200: QuestSerializer},
    description="The one button: rank Scouts and dispatch to the best one, in the background. Watch the live "
    "timeline. Safe to call twice (200 with the current state, no second run). A cash quest with Stripe on "
    "needs its bounty held first: 402 PAYMENT_REQUIRED (see /payment) or 402 PAYMENT_DECLINED.",
)
@api_view(["POST"])
def quest_run(request: Request, quest_id: uuid.UUID) -> Response:
    from quests.run import start_run

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    started = start_run(quest)
    quest.refresh_from_db()
    return Response(QuestSerializer(quest).data, status=status.HTTP_202_ACCEPTED if started else status.HTTP_200_OK)


@extend_schema(
    operation_id="quest_payment",
    methods=["GET"],
    request=None,
    responses=RequesterPaymentSerializer,
    description="The bounty's Stripe test-mode state, read back from Stripe while the card is still needed.",
)
@extend_schema(
    operation_id="quest_payment_prepare",
    methods=["POST"],
    request=PaymentRequestSerializer,
    responses=RequesterPaymentSerializer,
    description="Hold the bounty: creates the PaymentIntent (manual capture, once per quest) and returns its "
    "client secret for PaymentSheet / Payment Element. With `test_card`, the server confirms it instead. "
    "A decline comes back as status FAILED with the reason; then call /run once status is AUTHORIZED.",
)
@api_view(["GET", "POST"])
def quest_payment(request: Request, quest_id: uuid.UUID) -> Response:
    from rewards.payments import requester_view

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    if request.method == "GET":
        return Response(requester_view(quest, create=False))
    serializer = PaymentRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(requester_view(quest, create=True, test_card=serializer.validated_data.get("test_card")))


CheckinCode = inline_serializer(
    name="CheckinCode",
    fields={
        "url": serializers.URLField(help_text="Deep link for the QR: PUBLIC_BASE_URL/c/<code>"),
        "pin": serializers.RegexField(r"^\d{6}$", help_text="Shown under the QR as the fallback"),
        "expires_at": serializers.DateTimeField(),
        "ttl_seconds": serializers.IntegerField(help_text="Fetch a fresh code before this runs out"),
        "message": serializers.CharField(),
    },
)


@extend_schema(
    operation_id="quest_checkin_code",
    request=None,
    responses=CheckinCode,
    description="The Requester's check-in QR + PIN (IRL, once a Helper accepted). Each call replaces the "
    "previous code and resets the PIN attempts. Remote quests → 409.",
)
@api_view(["POST"])
def quest_checkin_code(request: Request, quest_id: uuid.UUID) -> Response:
    from quests.checkin import issue_code

    return Response(issue_code(get_object_or_404(Quest, pk=quest_id, requester=request.user)))


@extend_schema(
    operation_id="quest_confirm",
    request=ConfirmRequest,
    responses=ConfirmResult,
    description="The Requester confirms the favor happened (IRL after check-in, remote after accept). The quest "
    "completes when the Helper has confirmed too. Confirming twice is a no-op.",
)
@api_view(["POST"])
def quest_confirm(request: Request, quest_id: uuid.UUID) -> Response:
    from quests.checkin import confirm

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    body = ConfirmRequest(data=request.data)
    body.is_valid(raise_exception=True)
    name = request.user.display_name or request.user.get_username()
    return Response(confirm(quest.pk, role="REQUESTER", actor=name, **body.validated_data))


class RescheduleRequest(serializers.Serializer):
    window_start = serializers.DateTimeField(required=False, allow_null=True)
    window_end = serializers.DateTimeField(required=False, allow_null=True)
    location = serializers.CharField(required=False, allow_blank=True, max_length=200)
    call_link = serializers.URLField(required=False, allow_blank=True)


ScoutLinkResult = inline_serializer(
    name="ScoutLinkResult",
    fields={
        "route_id": serializers.UUIDField(),
        "scout": serializers.DictField(help_text="{id, display_name}"),
        "scout_link": serializers.URLField(),
    },
)


@extend_schema(
    operation_id="quest_cancel",
    request=None,
    responses=QuestSerializer,
    description="Cancel any time before COMPLETED: every open link stops working, check-in codes die, any reward "
    "rows are voided, and the Scout and Helper are told. Cancelling twice is a no-op.",
)
@api_view(["POST"])
def quest_cancel(request: Request, quest_id: uuid.UUID) -> Response:
    from quests.lifecycle import cancel

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    return Response(QuestSerializer(cancel(quest, actor=request.user.display_name or "The Requester")).data)


@extend_schema(
    operation_id="quest_reschedule",
    request=RescheduleRequest,
    responses=QuestSerializer,
    description="New time window, place or call link, before check-in. If a Helper already accepted, they must "
    "accept the new time (the quest goes back to VOUCHED and their link asks again). Scout and Helper are told.",
)
@api_view(["POST"])
def quest_reschedule(request: Request, quest_id: uuid.UUID) -> Response:
    from quests.lifecycle import reschedule

    quest = get_object_or_404(Quest, pk=quest_id, requester=request.user)
    body = RescheduleRequest(data=request.data)
    body.is_valid(raise_exception=True)
    actor = request.user.display_name or "The Requester"
    return Response(QuestSerializer(reschedule(quest, actor=actor, changes=dict(body.validated_data))).data)


@extend_schema(
    operation_id="quest_scout_link",
    request=None,
    responses=ScoutLinkResult,
    description="A fresh link for the Scout currently working on the quest, for the Requester to send them "
    "(the one-button run emails it, and keeps only a hash). 409 when no Scout is waiting.",
)
@api_view(["POST"])
def quest_scout_link(request: Request, quest_id: uuid.UUID) -> Response:
    from quests.lifecycle import scout_link

    return Response(scout_link(get_object_or_404(Quest, pk=quest_id, requester=request.user)))
