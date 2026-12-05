"""Keeps the iOS client honest about the API (SID-38).

The Swift tests decode the JSON files in ios/OneAwayKit/Tests/OneAwayKitTests/Fixtures. This test
produces the same responses from the real views and fails if their shape (keys and value types) no
longer matches the committed files, so a backend change can't silently break the app's decoding.

After an intended API change:  UPDATE_IOS_FIXTURES=1 uv run python manage.py test core.test_ios_fixtures
then run `swift test` in ios/OneAwayKit and fix the Swift models.
"""

import json
import os
from unittest import skipUnless

from django.conf import settings
from django.test import TestCase, override_settings

from accounts.models import User
from accounts.services import friend_invite_token
from quests import checkin
from quests.access import viewer_token
from quests.models import Quest
from quests.test_helper import QUIET, accept, build_world, pick

FIXTURES = settings.REPO_ROOT / "ios" / "OneAwayKit" / "Tests" / "OneAwayKitTests" / "Fixtures"
UPDATE = os.environ.get("UPDATE_IOS_FIXTURES") == "1"


def shape(value):
    """Keys and value types, ignoring the values themselves. A list is described by its first item."""
    if isinstance(value, dict):
        return {key: shape(item) for key, item in sorted(value.items())}
    if isinstance(value, list):
        return [shape(value[0])] if value else []
    if value is None:
        return None
    return "bool" if isinstance(value, bool) else "number" if isinstance(value, int | float) else "string"


def same_shape(new, old, path="$") -> list[str]:
    """Differences between two shapes. null matches anything (a field that is sometimes empty)."""
    if new is None or old is None or (new == [] and isinstance(old, list)) or (old == [] and isinstance(new, list)):
        return []
    if type(new) is not type(old):
        return [f"{path}: was {old!r}, now {new!r}"]
    if isinstance(new, dict):
        problems = [f"{path}.{key}: {'added' if key in new else 'removed'}" for key in sorted(set(new) ^ set(old))]
        for key in sorted(set(new) & set(old)):
            problems += same_shape(new[key], old[key], f"{path}.{key}")
        return problems
    if isinstance(new, list):
        return same_shape(new[0], old[0], f"{path}[]")
    return [] if new == old else [f"{path}: was {old}, now {new}"]


@skipUnless(FIXTURES.parent.exists(), "needs the ios/ folder (runs in CI)")
@override_settings(**QUIET)
class IosFixtureTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.client.force_login(self.rayan)

    def check(self, name: str, response, status: int = 200) -> dict:
        self.assertEqual(response.status_code, status, response.content)
        body = response.json()
        path = FIXTURES / f"{name}.json"
        if UPDATE or not path.exists():
            path.write_text(json.dumps(body, indent=1, sort_keys=True) + "\n")
        problems = same_shape(shape(body), shape(json.loads(path.read_text())))
        self.assertEqual(problems, [], f"{name}.json no longer matches the API; see this file's docstring")
        return body

    def post(self, path: str, body: dict | None = None):
        return self.client.post(path, body or {}, content_type="application/json")

    def test_every_response_the_app_reads(self) -> None:
        quest = f"/api/quests/{self.quest.pk}"
        self.check("me", self.client.get("/api/me"))
        self.check("split_preview", self.client.get("/api/quests/split-preview?reward_cents=2555&currency=CAD"))
        created = self.post(
            "/api/quests",
            {"ask": "A 5-minute intro chat with a founder", "location": "Stan HQ", "reward_type": "CASH",
             "reward_cents": 2000, "idempotency_key": "ios-fixture-1"},
        )  # fmt: skip
        self.check("quest_created", created, 201)
        self.check("error_validation", self.post("/api/quests", {"ask": "", "reward_type": "CASH"}), 400)
        self.check("payment", self.client.get(f"{quest}/payment"))
        self.check("scout_link", self.post(f"{quest}/scout-link"))

        token = pick(self, self.runbo)
        accept(token)
        self.check("quest_accepted", self.client.get(quest))
        self.check("checkin_code", self.post(f"{quest}/checkin-code"))
        pin = checkin.issue_code(Quest.objects.get(pk=self.quest.pk))["pin"]
        checkin.checkin_with_pin(token, pin)
        checkin.helper_confirm(token, done=True)
        self.check("confirm", self.post(f"{quest}/confirm", {"done": True, "note": "Great chat"}))
        self.check("quest_completed", self.client.get(quest))
        self.check("quests_list", self.client.get("/api/quests"))
        self.check("events_page", self.client.get(f"{quest}/events"))
        self.check("receipt", self.client.get(f"{quest}/receipt"))
        self.check("error_conflict", self.post(f"{quest}/cancel"), 409)
        self.client.logout()
        self.check("error_forbidden", self.client.get(f"{quest}/events"), 403)
        self.assertEqual(self.client.get(f"{quest}/events?token={viewer_token(self.quest)}").status_code, 200)

    def test_friends_and_invites(self) -> None:
        self.check("friends", self.client.get("/api/friends"))
        self.check("friend_invite", self.post("/api/invites/friend"))
        newcomer = User.objects.create(username="nitya", display_name="Nitya", email="nitya@example.com")
        self.client.force_login(newcomer)
        accepted = self.post(f"/api/invites/friend/{friend_invite_token(self.rayan)}/accept")
        self.check("friendship_pending", accepted, 201)
        self.client.force_login(self.rayan)
        confirmed = self.post(f"/api/friends/{accepted.json()['id']}/confirm")
        self.check("friendship_confirmed", confirmed)

    def test_shape_comparison_catches_drift(self) -> None:
        old = shape({"a": 1, "b": {"c": "x"}, "d": [{"e": True}], "f": None})
        self.assertEqual(same_shape(shape({"a": 2, "b": {"c": "y"}, "d": [], "f": {"g": 1}}), old), [])
        self.assertEqual(same_shape(shape({"a": "1", "b": {}, "d": [{"e": 1}], "f": None}), old),
                         ["$.a: was number, now string", "$.b.c: removed", "$.d[].e: was bool, now number"])  # fmt: skip
