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
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from core.errors import ErrorCode, error_body
from quests.access import can_view_quest
from quests.metrics import compute_metrics
from quests.models import Event, Quest
from quests.serializers import QuestEventPage, QuestEventSerializer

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
            "done": quest.is_final and len(events) < PAGE_SIZE,
        }
    )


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
            if status in Quest.FINAL_STATUSES:
                # Events are committed with the final transition, so nothing else is coming.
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
