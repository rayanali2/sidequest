"""One error shape for every API response, so web and iOS handle errors in one place.

Every non-2xx response from the API looks like:

    {"error": {"code": "LINK_EXPIRED", "message": "This link has expired.", "fields": {}}}

`fields` maps a request field to its validation messages (only for VALIDATION_ERROR).
Raise one of the ApiError subclasses below from views and services.
"""

from __future__ import annotations

import logging
from enum import StrEnum
from typing import Any

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

logger = logging.getLogger(__name__)


class ErrorCode(StrEnum):
    VALIDATION_ERROR = "VALIDATION_ERROR"
    UNAUTHENTICATED = "UNAUTHENTICATED"
    PERMISSION_DENIED = "PERMISSION_DENIED"
    NOT_FOUND = "NOT_FOUND"
    METHOD_NOT_ALLOWED = "METHOD_NOT_ALLOWED"
    RATE_LIMITED = "RATE_LIMITED"
    SERVER_ERROR = "SERVER_ERROR"
    # Domain errors
    INVALID_TRANSITION = "INVALID_TRANSITION"
    LINK_EXPIRED = "LINK_EXPIRED"
    ALREADY_FILLED = "ALREADY_FILLED"
    PIN_LOCKED = "PIN_LOCKED"
    CHECKIN_INVALID = "CHECKIN_INVALID"
    CHECKIN_EXPIRED = "CHECKIN_EXPIRED"
    CONSENT_MISSING = "CONSENT_MISSING"
    SCREENING_REJECTED = "SCREENING_REJECTED"
    PAYMENT_REQUIRED = "PAYMENT_REQUIRED"
    PAYMENT_DECLINED = "PAYMENT_DECLINED"
    PAYMENT_UNAVAILABLE = "PAYMENT_UNAVAILABLE"


class ApiError(exceptions.APIException):
    """Base for domain errors. Subclasses set `error_code`, `status_code` and a default message."""

    error_code: ErrorCode = ErrorCode.SERVER_ERROR
    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "Something went wrong."

    def __init__(self, message: str | None = None) -> None:
        super().__init__(detail=message or self.default_detail)


class InvalidTransition(ApiError):
    error_code = ErrorCode.INVALID_TRANSITION
    status_code = status.HTTP_409_CONFLICT
    default_detail = "That step isn't allowed for this quest right now."


class LinkExpired(ApiError):
    error_code = ErrorCode.LINK_EXPIRED
    status_code = status.HTTP_410_GONE
    default_detail = "This link has expired."


class AlreadyFilled(ApiError):
    error_code = ErrorCode.ALREADY_FILLED
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Someone else already accepted this quest."


class PinLocked(ApiError):
    error_code = ErrorCode.PIN_LOCKED
    status_code = status.HTTP_423_LOCKED
    default_detail = "Too many wrong PIN attempts."


class CheckinInvalid(ApiError):
    """Wrong PIN or unknown check-in code. 403 so the Helper page shows "That PIN is wrong"."""

    error_code = ErrorCode.CHECKIN_INVALID
    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "That check-in code isn't right."


class CheckinExpired(ApiError):
    error_code = ErrorCode.CHECKIN_EXPIRED
    status_code = status.HTTP_410_GONE
    default_detail = "That check-in code expired. Ask for a fresh one."


class ConsentMissing(ApiError):
    error_code = ErrorCode.CONSENT_MISSING
    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "This friend hasn't given consent for that."


class ScreeningRejected(ApiError):
    error_code = ErrorCode.SCREENING_REJECTED
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    default_detail = "This ask can't be sent."


class PaymentRequired(ApiError):
    """A cash quest's bounty isn't held on a card yet (Stripe test mode, SID-137): nobody is asked until it is."""

    error_code = ErrorCode.PAYMENT_REQUIRED
    status_code = status.HTTP_402_PAYMENT_REQUIRED
    default_detail = "Put a card down for the bounty first (Stripe test mode)."


class PaymentDeclined(ApiError):
    error_code = ErrorCode.PAYMENT_DECLINED
    status_code = status.HTTP_402_PAYMENT_REQUIRED
    default_detail = "The card was declined."


class PaymentUnavailable(ApiError):
    error_code = ErrorCode.PAYMENT_UNAVAILABLE
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "Payments are unavailable right now. Try again in a moment."


_DRF_CODES: dict[type[exceptions.APIException], ErrorCode] = {
    exceptions.ValidationError: ErrorCode.VALIDATION_ERROR,
    exceptions.ParseError: ErrorCode.VALIDATION_ERROR,
    exceptions.NotAuthenticated: ErrorCode.UNAUTHENTICATED,
    exceptions.AuthenticationFailed: ErrorCode.UNAUTHENTICATED,
    exceptions.PermissionDenied: ErrorCode.PERMISSION_DENIED,
    exceptions.NotFound: ErrorCode.NOT_FOUND,
    exceptions.MethodNotAllowed: ErrorCode.METHOD_NOT_ALLOWED,
    exceptions.Throttled: ErrorCode.RATE_LIMITED,
}


def error_body(code: ErrorCode | str, message: str, fields: dict[str, Any] | None = None) -> dict:
    return {"error": {"code": str(code), "message": message, "fields": fields or {}}}


def _code_for(exc: Exception) -> ErrorCode:
    if isinstance(exc, ApiError):
        return exc.error_code
    # Django's own exceptions, which DRF converts to NotFound / PermissionDenied responses.
    if isinstance(exc, Http404):
        return ErrorCode.NOT_FOUND
    if isinstance(exc, DjangoPermissionDenied):
        return ErrorCode.PERMISSION_DENIED
    for cls, code in _DRF_CODES.items():
        if isinstance(exc, cls):
            return code
    return ErrorCode.SERVER_ERROR


def _flatten(detail: Any) -> list[str]:
    if isinstance(detail, list):
        return [str(item) for item in detail]
    if isinstance(detail, dict):
        return [msg for value in detail.values() for msg in _flatten(value)]
    return [str(detail)]


def exception_handler(exc: Exception, context: dict) -> Response | None:
    """DRF exception handler that wraps every error in the standard envelope."""
    response = drf_exception_handler(exc, context)
    if response is None:
        # Unhandled exception: log the full traceback, then answer API clients with the envelope.
        view = context.get("view")
        logger.exception("Unhandled API error in %s", type(view).__name__ if view else "unknown view", exc_info=exc)
        return Response(
            error_body(ErrorCode.SERVER_ERROR, "Something went wrong on our side."),
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    code = _code_for(exc)
    detail = getattr(exc, "detail", response.data)
    fields: dict[str, Any] = {}
    if code == ErrorCode.VALIDATION_ERROR and isinstance(detail, dict):
        fields = {key: _flatten(value) for key, value in detail.items()}
        message = "Some fields need fixing."
    else:
        message = " ".join(_flatten(detail)) or "Something went wrong."

    response.data = error_body(code, message, fields)
    return response


def json_404(request, exception=None):
    """Django-level 404 (no matching URL). API paths get the envelope; others the default page."""
    from django.http import JsonResponse
    from django.views.defaults import page_not_found

    if request.path.startswith("/api/"):
        return JsonResponse(error_body(ErrorCode.NOT_FOUND, "Not found."), status=404)
    return page_not_found(request, exception)


def json_500(request):
    from django.http import JsonResponse
    from django.views.defaults import server_error

    if request.path.startswith("/api/"):
        return JsonResponse(error_body(ErrorCode.SERVER_ERROR, "Something went wrong on our side."), status=500)
    return server_error(request)
