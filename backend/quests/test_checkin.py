import threading
from datetime import timedelta
from unittest import skipUnless

from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from accounts.models import RoutingConsent
from quests import checkin
from quests.models import Completion, Event, Quest
from quests.test_helper import QUIET, accept, build_world, pick


@override_settings(**QUIET, CHECKIN_CODE_TTL_SECONDS=60, CHECKIN_PIN_ATTEMPTS=5)
class CheckinTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.token = pick(self, self.runbo)
        accept(self.token)
        self.client.force_login(self.rayan)

    def code(self) -> dict:
        response = self.client.post(f"/api/quests/{self.quest.pk}/checkin-code")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def pin(self, pin: str):
        return self.client.post(f"/api/helper/{self.token}/checkin", {"pin": pin}, content_type="application/json")

    def wrong(self, pin: str) -> str:
        return f"{(int(pin) + 1) % 10**6:06d}"

    def test_code_is_short_lived_hashed_and_requester_only(self) -> None:
        code = self.code()
        self.assertRegex(code["pin"], r"^\d{6}$")
        self.assertIn("/c/", code["url"])
        self.assertEqual(code["message"], "Show this to Runbo to check in.")
        stored = Completion.objects.get(quest=self.quest)
        self.assertNotIn(code["pin"], stored.pin_hash)
        self.assertNotIn(code["url"].rsplit("/", 1)[-1], stored.checkin_token_hash)
        self.assertLessEqual(stored.code_expires_at, timezone.now() + timedelta(seconds=61))
        self.client.force_login(self.jimmy)
        self.assertEqual(self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").status_code, 404)

    def test_pin_check_in_records_method_and_is_replay_safe(self) -> None:
        pin = self.code()["pin"]
        self.assertEqual(self.pin(pin).json(), {"status": "CHECKED_IN"})
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.CHECKED_IN)
        event = Event.objects.get(type="quest_checked_in")
        self.assertEqual((event.data["method"], event.actor), ("PIN", "Runbo Li"))
        self.assertEqual(self.pin(pin).status_code, 200)
        self.assertEqual(Event.objects.filter(type="quest_checked_in").count(), 1)
        card = self.client.get(f"/api/helper/{self.token}").json()
        self.assertEqual((card["status"], card["progress"]["checked_in"]), ("CHECKED_IN", True))

    def test_wrong_pins_are_counted_then_locked_until_a_fresh_code(self) -> None:
        pin = self.code()["pin"]
        for _ in range(5):
            response = self.pin(self.wrong(pin))
            self.assertEqual((response.status_code, response.json()["error"]["code"]), (403, "CHECKIN_INVALID"))
        self.assertEqual(Completion.objects.get(quest=self.quest).pin_attempts, 5)
        locked = self.pin(pin)
        self.assertEqual((locked.status_code, locked.json()["error"]["code"]), (423, "PIN_LOCKED"))
        fresh = self.code()["pin"]
        self.assertEqual(self.pin(fresh).status_code, 200)

    def test_expired_and_replaced_codes_fail(self) -> None:
        first = self.code()
        second = self.code()
        if first["pin"] != second["pin"]:
            self.assertEqual(self.pin(first["pin"]).status_code, 403)  # a new code kills the old one
        old_qr = first["url"].rsplit("/", 1)[-1]
        self.assertEqual(self.client.post(f"/api/checkin/{old_qr}").status_code, 403)
        Completion.objects.filter(quest=self.quest).update(code_expires_at=timezone.now() - timedelta(seconds=1))
        expired = self.pin(second["pin"])
        self.assertEqual((expired.status_code, expired.json()["error"]["code"]), (410, "CHECKIN_EXPIRED"))

    def test_qr_check_in_and_double_scan(self) -> None:
        qr = self.code()["url"].rsplit("/", 1)[-1]
        self.assertEqual(self.client.post(f"/api/checkin/{qr}").json(), {"status": "CHECKED_IN"})
        self.assertEqual(self.client.post(f"/api/checkin/{qr}").status_code, 200)
        events = Event.objects.filter(type="quest_checked_in")
        self.assertEqual((events.count(), events.get().data["method"]), (1, "QR"))
        self.assertEqual(self.client.post("/api/checkin/not-a-code").status_code, 403)

    def test_code_needs_an_accepted_irl_quest(self) -> None:
        other = Quest.objects.create(requester=self.rayan, ask="x")
        self.assertEqual(self.client.post(f"/api/quests/{other.pk}/checkin-code").status_code, 409)
        Quest.objects.filter(pk=self.quest.pk).update(mode="REMOTE")
        self.assertEqual(self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").status_code, 409)


@override_settings(**QUIET)
class ConfirmTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.token = pick(self, self.runbo)
        accept(self.token)
        self.client.force_login(self.rayan)

    def requester(self, **body):
        return self.client.post(f"/api/quests/{self.quest.pk}/confirm", body, content_type="application/json")

    def helper(self, **body):
        return self.client.post(f"/api/helper/{self.token}/confirm", body, content_type="application/json")

    def check_in(self) -> None:
        pin = self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").json()["pin"]
        self.client.post(f"/api/helper/{self.token}/checkin", {"pin": pin}, content_type="application/json")

    def test_irl_needs_check_in_before_confirming(self) -> None:
        response = self.requester()
        self.assertEqual(response.status_code, 409)
        self.assertIn("Check in first", response.json()["error"]["message"])

    def test_both_confirm_completes_once(self) -> None:
        self.check_in()
        first = self.requester(note="Great chat, email me at rayan@example.com").json()
        self.assertEqual(first, {"status": "CHECKED_IN", "requester_confirmed": True, "helper_confirmed": False})
        self.requester()  # replay
        done = self.helper(done=True).json()
        self.assertEqual(done["status"], "COMPLETED")
        self.assertEqual(Event.objects.filter(type="confirmed").count(), 2)
        self.assertEqual(Event.objects.filter(type="quest_completed").count(), 1)
        note = Completion.objects.get(quest=self.quest).evidence["requester"]["note"]
        self.assertNotIn("rayan@example.com", note)
        self.assertEqual(self.helper().json()["status"], "COMPLETED")

    def test_not_done_is_recorded_and_leaves_the_quest_open(self) -> None:
        self.check_in()
        self.helper(done=False)
        self.helper(done=False)
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.CHECKED_IN)
        self.assertEqual(list(Event.objects.filter(type="confirmed").values_list("data__done", flat=True)), [False])
        self.helper(done=True)
        self.assertEqual(self.requester().json()["status"], "COMPLETED")

    def test_requester_view_names_helper_without_contact_details(self) -> None:
        self.check_in()
        quest = self.client.get(f"/api/quests/{self.quest.pk}").json()
        meetup = quest["meetup"]
        self.assertEqual(meetup["helper"], {"display_name": "Runbo Li"})
        self.assertIn("Stan HQ", meetup["brief"]["brief"])
        self.assertIsNotNone(meetup["checked_in_at"])
        self.assertNotIn("runbo@example.com", str(quest))

    def test_unknown_link_cannot_confirm(self) -> None:
        other = self.client.post("/api/helper/not-a-token/confirm", {}, content_type="application/json")
        self.assertEqual(other.status_code, 404)


@override_settings(**QUIET)
class RemoteTests(TestCase):
    def setUp(self) -> None:
        build_world(self, mode="REMOTE", location="", call_link="https://meet.example.com/abc", duration_minutes=10)
        self.token = pick(self, self.runbo)
        self.client.force_login(self.rayan)

    def test_create_needs_https_call_link_and_defaults_to_ten_minutes(self) -> None:
        bad = self.client.post(
            "/api/quests", {"ask": "10-min product feedback call", "mode": "REMOTE"}, content_type="application/json"
        )
        self.assertEqual(bad.status_code, 400)
        self.assertIn("call_link", bad.json()["error"]["fields"])
        good = self.client.post(
            "/api/quests",
            {"ask": "10-min product feedback call", "mode": "REMOTE", "call_link": "https://meet.example.com/x"},
            content_type="application/json",
        )
        self.assertEqual(good.status_code, 201, good.content)
        self.assertEqual(good.json()["duration_minutes"], 10)
        long = self.client.post(
            "/api/quests",
            {
                "ask": "Feedback call",
                "mode": "REMOTE",
                "call_link": "https://meet.example.com/x",
                "duration_minutes": 30,
            },
            content_type="application/json",
        )
        self.assertEqual(long.status_code, 400)

    def test_remote_skips_check_in_and_completes_on_both_confirm(self) -> None:
        accept(self.token)
        self.assertEqual(self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").status_code, 409)
        self.client.post(f"/api/quests/{self.quest.pk}/confirm", {}, content_type="application/json")
        result = self.client.post(f"/api/helper/{self.token}/confirm", {}, content_type="application/json").json()
        self.assertEqual(result["status"], "COMPLETED")
        self.assertFalse(Event.objects.filter(type="quest_checked_in").exists())


@override_settings(**QUIET)
class StructuredEventTests(TestCase):
    def test_scout_and_helper_names_reach_events_at_the_right_time(self) -> None:
        build_world(self)
        picked = Event.objects.get(type="scout_picked").data
        self.assertEqual(picked["scout"]["display_name"], "Adarsh")
        self.assertEqual([r["display_name"] for r in picked["ranked"]], ["Adarsh", "Jimmy"])
        token = pick(self, self.runbo)
        vouched = Event.objects.get(type="route_vouched").data
        # The Requester sees who is being asked as soon as the Scout vouches; never contact details.
        self.assertEqual(vouched["helper"], {"display_name": "Runbo Li", "title": "CEO", "company": None})
        self.assertNotIn("vouch", vouched)  # the vouch's words go out with the invite, not here
        self.assertIn("Runbo Li", [row["display_name"] for row in vouched["ranked"]])
        self.assertNotIn("runbo@example.com", str(vouched["ranked"]))
        self.assertTrue(all(set(row) <= {"display_name", "title", "company"} for row in vouched["ranked"]))
        self.assertEqual(Event.objects.get(type="route_vouched").summary, "Adarsh vouched for Runbo Li.")
        accept(token)
        accepted = Event.objects.get(type="route_accepted").data
        self.assertEqual(accepted["helper"]["display_name"], "Runbo Li")
        self.assertEqual(accepted["vouch"], "Runbo Li fits")

    def test_mention_setting_does_not_hide_helper_from_requester_after_accept(self) -> None:
        build_world(self)
        RoutingConsent.objects.update(mention_allowed=False)
        accept(pick(self, self.runbo))
        self.assertEqual(
            checkin.requester_view(Quest.objects.get(pk=self.quest.pk))["helper"]["display_name"], "Runbo Li"
        )


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
@override_settings(**QUIET)
class ConfirmRaceTests(TransactionTestCase):
    def test_both_confirm_at_once_completes_exactly_once(self) -> None:
        build_world(self)
        token = pick(self, self.runbo)
        accept(token)
        code = checkin.issue_code(Quest.objects.get(pk=self.quest.pk))
        checkin.checkin_with_pin(token, code["pin"])
        barrier = threading.Barrier(2)
        errors: list[str] = []

        def run(fn) -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                fn()
            except Exception as exc:  # noqa: BLE001 - surfaced in the assertion below
                errors.append(f"{type(exc).__name__}: {exc}")
            finally:
                thread_connection.close()

        threads = [
            threading.Thread(
                target=run, args=(lambda: checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan"),)
            ),
            threading.Thread(target=run, args=(lambda: checkin.helper_confirm(token, done=True),)),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, Quest.Status.COMPLETED)
        self.assertEqual(Event.objects.filter(type="quest_completed").count(), 1)
