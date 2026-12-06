from datetime import timedelta

from django.test import TestCase, override_settings

from accounts.models import User
from quests.access import token_allows, viewer_token
from quests.events import record_event
from quests.metrics import compute_metrics
from quests.models import Event, Quest
from quests.state import transition

SYSTEM = {"actor": "system", "actor_kind": "SYSTEM"}


def make_quest(**kwargs) -> Quest:
    requester = User.objects.create(username=f"req-{User.objects.count()}")
    return Quest.objects.create(**({"requester": requester, "ask": "intro"} | kwargs))


class AccessTests(TestCase):
    def test_viewer_token_is_bound_to_one_quest(self) -> None:
        quest, other = make_quest(), make_quest()
        token = viewer_token(quest)
        self.assertTrue(token_allows(token, quest))
        self.assertFalse(token_allows(token, other))
        self.assertFalse(token_allows(token + "x", quest))
        self.assertFalse(token_allows(None, quest))


class PollingTests(TestCase):
    def setUp(self) -> None:
        self.quest = make_quest()
        self.token = viewer_token(self.quest)
        transition(self.quest.pk, Quest.Status.SCOUTING, **SYSTEM)
        record_event(
            quest=self.quest, type="scout_picked", actor="QuestMaster", actor_kind="AI", summary="Picked Adarsh"
        )

    def url(self, **params) -> str:
        query = "&".join(f"{k}={v}" for k, v in params.items())
        return f"/api/quests/{self.quest.pk}/events?{query}"

    def test_returns_events_in_order_with_cursor(self) -> None:
        body = self.client.get(self.url(token=self.token)).json()
        self.assertEqual([e["type"] for e in body["events"]], ["quest_scouting", "scout_picked"])
        self.assertEqual(body["last_id"], body["events"][-1]["id"])
        self.assertFalse(body["done"])
        later = self.client.get(self.url(token=self.token, after=body["last_id"])).json()
        self.assertEqual(later["events"], [])
        self.assertEqual(later["last_id"], body["last_id"])

    def test_requires_token_or_requester(self) -> None:
        response = self.client.get(self.url())
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "PERMISSION_DENIED")
        self.client.force_login(self.quest.requester)
        self.assertEqual(self.client.get(self.url()).status_code, 200)

    def test_unknown_quest_404_envelope(self) -> None:
        response = self.client.get("/api/quests/00000000-0000-0000-0000-000000000000/events")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["error"]["code"], "NOT_FOUND")


@override_settings(SSE_POLL_SECONDS=0.01, SSE_HEARTBEAT_SECONDS=0.0, SSE_MAX_SECONDS=2, SSE_END_GRACE_SECONDS=0)
class StreamTests(TestCase):
    async def read_stream(self, url: str, headers: dict | None = None) -> str:
        response = await self.async_client.get(url, headers=headers or {})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "text/event-stream")
        self.assertEqual(response["X-Accel-Buffering"], "no")
        return "".join([chunk.decode() if isinstance(chunk, bytes) else chunk async for chunk in response])

    def finished_quest(self) -> Quest:
        quest = make_quest(mode=Quest.Mode.REMOTE)
        for step in (Quest.Status.SCOUTING, Quest.Status.VOUCHED, Quest.Status.ACCEPTED, Quest.Status.COMPLETED):
            transition(quest.pk, step, **SYSTEM)
        return quest

    async def test_streams_all_events_then_end(self) -> None:
        quest = await self.sync(self.finished_quest)
        body = await self.read_stream(f"/api/quests/{quest.pk}/events/stream?token={viewer_token(quest)}")
        self.assertTrue(body.startswith("retry: 2000"))
        self.assertEqual(body.count("event: quest_"), 4)
        self.assertIn("event: end", body)
        self.assertNotIn("@", body)

    async def test_resumes_from_last_event_id(self) -> None:
        quest = await self.sync(self.finished_quest)
        ids = [e async for e in Event.objects.filter(quest=quest).order_by("id").values_list("id", flat=True)]
        body = await self.read_stream(
            f"/api/quests/{quest.pk}/events/stream?token={viewer_token(quest)}", headers={"Last-Event-ID": str(ids[1])}
        )
        self.assertEqual(body.count("event: quest_"), 2)
        self.assertNotIn(f"id: {ids[0]}\n", body)

    async def test_reconnect_gets_exactly_what_was_written_while_away(self) -> None:
        """SID-124: three events, disconnect, two more written, reconnect: exactly those two, in order,
        and the polling fallback tells the same story."""

        def first_three() -> tuple[Quest, list[int]]:
            quest = make_quest(mode=Quest.Mode.REMOTE)
            for step in (Quest.Status.SCOUTING, Quest.Status.VOUCHED):
                transition(quest.pk, step, **SYSTEM)
            record_event(quest=quest, type="scout_picked", actor="QuestMaster", actor_kind="AI", summary="Picked")
            return quest, list(Event.objects.filter(quest=quest).order_by("id").values_list("id", flat=True))

        quest, seen = await self.sync(first_three)
        token = await self.sync(lambda: viewer_token(quest))

        def two_more() -> list[int]:
            for step in (Quest.Status.ACCEPTED, Quest.Status.COMPLETED):
                transition(quest.pk, step, **SYSTEM)
            return list(Event.objects.filter(quest=quest, id__gt=seen[-1]).order_by("id").values_list("id", flat=True))

        missed = await self.sync(two_more)
        body = await self.read_stream(
            f"/api/quests/{quest.pk}/events/stream?token={token}", headers={"Last-Event-ID": str(seen[-1])}
        )
        streamed = [int(line[4:]) for line in body.splitlines() if line.startswith("id: ")]
        self.assertEqual(streamed, missed)
        self.assertEqual(missed, sorted(missed))
        polled = await self.sync(
            lambda: self.client.get(f"/api/quests/{quest.pk}/events?token={token}&after={seen[-1]}").json()
        )
        self.assertEqual([event["id"] for event in polled["events"]], streamed)

    async def test_stream_waits_for_late_events_after_the_quest_ends(self) -> None:
        """The split, charge and summary are written just after the final step: no `end` until it's quiet."""
        quest = await self.sync(self.finished_quest)
        with self.settings(SSE_END_GRACE_SECONDS=30, SSE_MAX_SECONDS=0.05):
            body = await self.read_stream(f"/api/quests/{quest.pk}/events/stream?token={viewer_token(quest)}")
        self.assertEqual(body.count("event: quest_"), 4)
        self.assertNotIn("event: end", body)

    async def test_forbidden_without_token(self) -> None:
        quest = await self.sync(make_quest)
        response = await self.async_client.get(f"/api/quests/{quest.pk}/events/stream")
        self.assertEqual(response.status_code, 403)

    async def test_open_quest_sends_heartbeat_and_stops_at_max_lifetime(self) -> None:
        quest = await self.sync(make_quest)
        with self.settings(SSE_MAX_SECONDS=0.05):
            body = await self.read_stream(f"/api/quests/{quest.pk}/events/stream?token={viewer_token(quest)}")
        self.assertIn(": ping", body)
        self.assertNotIn("event: end", body)

    @staticmethod
    async def sync(fn):
        from asgiref.sync import sync_to_async

        return await sync_to_async(fn)()


class MetricsTests(TestCase):
    def test_no_data_means_none_not_zero(self) -> None:
        metrics = self.client.get("/api/metrics").json()
        self.assertEqual(metrics["quests"], 0)
        self.assertIsNone(metrics["completion_rate"])
        self.assertIsNone(metrics["stand_in_rate"])
        self.assertIsNone(metrics["median"]["time_to_complete_s"])

    def test_times_rates_and_test_filter(self) -> None:
        quest = make_quest(mode=Quest.Mode.REMOTE)
        for step in (Quest.Status.SCOUTING, Quest.Status.VOUCHED, Quest.Status.ACCEPTED, Quest.Status.COMPLETED):
            transition(quest.pk, step, **SYSTEM)
        record_event(quest=quest, type="stand_in_reply", actor="AI stand-in", actor_kind="STAND_IN")
        record_event(quest=quest, type="confirmed", actor="Rayan", actor_kind="HUMAN")
        Quest.objects.filter(pk=quest.pk).update(created_at=quest.created_at - timedelta(seconds=30))
        make_quest(status=Quest.Status.EXPIRED)
        make_quest(status=Quest.Status.COMPLETED, is_test=True)

        metrics = compute_metrics()
        self.assertEqual((metrics["quests"], metrics["finished"], metrics["completed"]), (2, 2, 1))
        self.assertEqual(metrics["completion_rate"], 0.5)
        self.assertEqual(metrics["stand_in_rate"], 0.5)
        self.assertGreaterEqual(metrics["median"]["time_to_complete_s"], 30)
        self.assertEqual(compute_metrics(include_test=True)["quests"], 3)
