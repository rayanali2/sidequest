from unittest import mock

from django.db.utils import OperationalError
from django.test import TestCase


class HealthTests(TestCase):
    def test_health_ok_when_database_reachable(self) -> None:
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "database": "ok"})

    def test_health_503_when_database_down(self) -> None:
        with mock.patch("core.views.connection.cursor", side_effect=OperationalError("down")):
            response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["database"], "unreachable")
