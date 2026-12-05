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
    return result
