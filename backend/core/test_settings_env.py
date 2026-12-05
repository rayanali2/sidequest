"""A developer's .env holds real keys. The unit tests must run as if it were not there."""

from django.conf import settings
from django.test import SimpleTestCase


class NoLocalKeysUnderTest(SimpleTestCase):
    def test_settings_know_they_are_under_test(self) -> None:
        self.assertTrue(settings.TESTING)

    def test_no_outside_service_is_configured_by_default(self) -> None:
        # CI sets none of these, and locally the repo-root .env is not read under `manage.py test`.
        # If one is set here, some test would be calling the real service.
        for name in (
            "STRIPE_SECRET_KEY",
            "OPENROUTER_API_KEY",
            "EXA_API_KEY",
            "BRAVE_SEARCH_API_KEY",
            "RESEND_API_KEY",
            "TWILIO_AUTH_TOKEN",
            "TWILIO_API_KEY_SECRET",
        ):
            self.assertFalse(getattr(settings, name, ""), f"{name} is set while running tests")
