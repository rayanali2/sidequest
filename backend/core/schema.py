"""OpenAPI additions shared by every endpoint (drf-spectacular postprocessing hook)."""

from __future__ import annotations

from core.errors import ErrorCode


def add_error_envelope(result: dict, generator, request, public) -> dict:
    """Publish the standard error envelope and error codes as components in contract/openapi.yaml."""
    schemas = result.setdefault("components", {}).setdefault("schemas", {})
    schemas["ErrorCode"] = {
        "type": "string",
        "enum": [code.value for code in ErrorCode],
        "description": "Machine-readable error code. See backend/core/errors.py.",
    }
    schemas["ErrorEnvelope"] = {
        "type": "object",
        "required": ["error"],
        "properties": {
            "error": {
                "type": "object",
                "required": ["code", "message", "fields"],
                "properties": {
                    "code": {"$ref": "#/components/schemas/ErrorCode"},
                    "message": {"type": "string", "description": "Human-readable, safe to show."},
                    "fields": {
                        "type": "object",
                        "additionalProperties": {"type": "array", "items": {"type": "string"}},
                        "description": "Per-field validation messages (VALIDATION_ERROR only).",
                    },
                },
            }
        },
        "description": "Shape of every non-2xx API response.",
    }
    _add_event_stream(result)
    return result


def _add_event_stream(result: dict) -> None:
    """The SSE endpoint is a plain async Django view; describe it by hand (text/event-stream)."""
    schemas = result["components"]["schemas"]
    if "QuestEvent" not in schemas:
        return
    result.setdefault("paths", {})["/api/quests/{quest_id}/events/stream"] = {
        "get": {
            "operationId": "quest_event_stream",
            "description": (
                "Server-Sent Events for one quest's live timeline. Each message: `id` = event id, "
                "`event` = EventType, `data` = QuestEvent JSON. Ends with `event: end` once the quest is final. "
                "Resume with the Last-Event-ID header or `after`. Fallback: GET /api/quests/{quest_id}/events. "
                "This is a plain Django view (EventSource can't send headers): it ignores `Authorization` and "
                "`X-Dev-User` and needs `?token=` set to the quest's `viewer_token`, or a logged-in session; "
                "otherwise 403."
            ),
            "tags": ["api"],
            "parameters": [
                {"in": "path", "name": "quest_id", "required": True, "schema": {"type": "string", "format": "uuid"}},
                {"in": "query", "name": "after", "schema": {"type": "integer"}},
                {
                    "in": "query",
                    "name": "token",
                    "schema": {"type": "string"},
                    "description": "QuestSerializer.viewer_token (required unless a session cookie is sent)",
                },
                {"in": "header", "name": "Last-Event-ID", "schema": {"type": "integer"}},
            ],
            "responses": {
                "200": {
                    "description": "Event stream",
                    "content": {"text/event-stream": {"schema": {"$ref": "#/components/schemas/QuestEvent"}}},
                },
                "403": {
                    "description": "Not allowed",
                    "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ErrorEnvelope"}}},
                },
                "404": {
                    "description": "Unknown quest",
                    "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ErrorEnvelope"}}},
                },
            },
        }
    }
