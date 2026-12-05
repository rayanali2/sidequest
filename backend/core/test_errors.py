from django.http import Http404
from django.test import SimpleTestCase, override_settings
from django.urls import path
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.errors import ErrorCode, LinkExpired


class _Payload(serializers.Serializer):
    ask = serializers.CharField(max_length=10)


@api_view(["POST"])
@permission_classes([AllowAny])
def _validate(request):
    _Payload(data=request.data).is_valid(raise_exception=True)
    return Response({})


@api_view(["GET"])
@permission_classes([AllowAny])
def _expired(request):
    raise LinkExpired()


@api_view(["GET"])
@permission_classes([AllowAny])
def _django_404(request):
    raise Http404("nope")


@api_view(["GET"])
@permission_classes([AllowAny])
def _boom(request):
    raise RuntimeError("unexpected")


urlpatterns = [
    path("validate", _validate),
    path("expired", _expired),
    path("boom", _boom),
    path("django-404", _django_404),
]


@override_settings(ROOT_URLCONF="core.test_errors")
class ErrorEnvelopeTests(SimpleTestCase):
    def assertEnvelope(self, response, status: int, code: ErrorCode) -> dict:
        self.assertEqual(response.status_code, status)
        body = response.json()
        self.assertEqual(set(body), {"error"})
        self.assertEqual(set(body["error"]), {"code", "message", "fields"})
        self.assertEqual(body["error"]["code"], code)
        self.assertTrue(body["error"]["message"])
        return body["error"]

    def test_validation_error_lists_fields(self) -> None:
        error = self.assertEnvelope(
            self.client.post("/validate", {"ask": "x" * 50}, content_type="application/json"),
            400,
            ErrorCode.VALIDATION_ERROR,
        )
        self.assertIn("ask", error["fields"])
        self.assertIsInstance(error["fields"]["ask"], list)

    def test_domain_error_uses_its_code_and_status(self) -> None:
        error = self.assertEnvelope(self.client.get("/expired"), 410, ErrorCode.LINK_EXPIRED)
        self.assertEqual(error["fields"], {})

    def test_django_http404_maps_to_not_found(self) -> None:
        self.assertEnvelope(self.client.get("/django-404"), 404, ErrorCode.NOT_FOUND)

    def test_method_not_allowed(self) -> None:
        self.assertEnvelope(self.client.post("/expired"), 405, ErrorCode.METHOD_NOT_ALLOWED)

    def test_unhandled_exception_is_logged_and_wrapped(self) -> None:
        with self.assertLogs("core.errors", level="ERROR"):
            self.assertEnvelope(self.client.get("/boom"), 500, ErrorCode.SERVER_ERROR)


class Api404Tests(SimpleTestCase):
    def test_unknown_api_path_returns_json_envelope(self) -> None:
        with self.settings(DEBUG=False):
            response = self.client.get("/api/does-not-exist")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["error"]["code"], ErrorCode.NOT_FOUND)
