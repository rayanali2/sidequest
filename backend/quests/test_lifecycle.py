import threading
from datetime import timedelta
from unittest import mock, skipUnless

from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from core.errors import LinkExpired
from core.messaging import SendResult
from quests import checkin, helper, lifecycle
from quests.models import Completion, Event, Invite, Quest, Route
from quests.test_helper import QUIET, accept, build_world, pick
from rewards.models import LedgerEntry

SENT = SendResult(True, "EMAIL")


@override_settings(**QUIET)
class CancelTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.client.force_login(self.rayan)

    def cancel(self):
        return self.client.post(f"/api/quests/{self.quest.pk}/cancel")

    def test_cancel_closes_links_tells_people_and_voids(self) -> None:
        token = pick(self, self.runbo)
        with mock.patch("quests.lifecycle.send_email", return_value=SENT) as send:
            response = self.cancel()
        self.assertEqual((response.status_code, response.json()["status"]), (200, "CANCELLED"))
        self.assertEqual(Route.objects.get(pk=self.route.pk).status, Route.Status.EXPIRED)
        self.assertFalse(Invite.objects.filter(route__quest=self.quest, revoked_at__isnull=True).exists())
        self.assertEqual(self.client.get(f"/api/helper/{token}").json()["status"], "CANCELLED")
        self.assertEqual({c.args[0] for c in send.call_args_list}, {"rythm@example.com", "runbo@example.com"})
        self.assertEqual(Event.objects.get(type="notified").data["told"], ["SCOUT", "HELPER"])
        self.assertEqual(Event.objects.get(type="reward_voided").summary, "No reward paid: the quest was cancelled.")

    def test_helper_not_told_before_they_got_the_link(self) -> None:
        with mock.patch("quests.lifecycle.send_email", return_value=SENT) as send:
            self.cancel()
        self.assertEqual([c.args[0] for c in send.call_args_list], ["rythm@example.com"])

    def test_cancel_twice_is_a_no_op_and_completed_cannot_cancel(self) -> None:
        self.cancel()
        self.assertEqual(self.cancel().status_code, 200)
        self.assertEqual(Event.objects.filter(type="quest_cancelled").count(), 1)
        other = Quest.objects.create(requester=self.rayan, ask="x", status=Quest.Status.COMPLETED)
        self.assertEqual(self.client.post(f"/api/quests/{other.pk}/cancel").status_code, 409)

    def test_cancel_after_accept_kills_the_check_in_code(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        pin = self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").json()["pin"]
        self.cancel()
        with self.assertRaises(LinkExpired):
            checkin.checkin_with_pin(token, pin)
        self.assertEqual(Completion.objects.get(quest=self.quest).pin_hash, "")

    def test_only_the_requester_can_cancel(self) -> None:
        self.client.force_login(self.jimmy)
        self.assertEqual(self.cancel().status_code, 404)


@override_settings(**QUIET)
class RescheduleTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.client.force_login(self.rayan)
        self.later = timezone.now() + timedelta(hours=3)

    def move(self, **body):
        body = {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in body.items()}
        return self.client.post(f"/api/quests/{self.quest.pk}/reschedule", body, content_type="application/json")

    def test_before_accept_just_updates_and_tells_the_scout(self) -> None:
        with mock.patch("quests.lifecycle.send_email", return_value=SENT) as send:
            response = self.move(window_start=self.later, location="Stan HQ, 2nd floor")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["location"], "Stan HQ, 2nd floor")
        self.assertEqual(Event.objects.get(type="rescheduled").data["changed"], ["location", "window_start"])
        self.assertEqual([c.args[0] for c in send.call_args_list], ["rythm@example.com"])

    def test_after_accept_the_helper_must_accept_the_new_time(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        old_pin = self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").json()["pin"]
        with mock.patch("quests.lifecycle.send_email", return_value=SENT) as send:
            self.move(window_start=self.later)
        quest = Quest.objects.get(pk=self.quest.pk)
        self.assertEqual((quest.status, Route.objects.get(pk=self.route.pk).status), ("VOUCHED", "FORWARDED"))
        completion = Completion.objects.get(quest=quest)
        self.assertEqual((completion.brief, completion.pin_hash), (None, ""))
        helper_mail = [c for c in send.call_args_list if c.args[0] == "runbo@example.com"][0]
        self.assertIn("/h/", helper_mail.args[2])
        card = self.client.get(f"/api/helper/{token}").json()
        self.assertEqual(card["status"], "OPEN")
        self.assertEqual(card["window_start"][:16], self.later.isoformat()[:16])
        result = accept(token)  # the same link asks again
        self.assertEqual(result["brief"]["time"], helper.time_text(quest))
        self.assertEqual(Quest.objects.get(pk=quest.pk).status, "ACCEPTED")
        self.assertEqual(
            self.client.post(
                f"/api/helper/{token}/checkin", {"pin": old_pin}, content_type="application/json"
            ).status_code,
            403,
        )

    def test_after_check_in_reschedule_is_refused(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        pin = self.client.post(f"/api/quests/{self.quest.pk}/checkin-code").json()["pin"]
        checkin.checkin_with_pin(token, pin)
        self.assertEqual(self.move(window_start=self.later).status_code, 409)

    def test_bad_or_empty_changes_rejected(self) -> None:
        self.assertEqual(self.move().status_code, 400)
        response = self.move(window_start=self.later, window_end=self.later - timedelta(minutes=5))
        self.assertEqual(response.status_code, 400)
        self.assertIn("window_end", response.json()["error"]["fields"])
        Quest.objects.filter(pk=self.quest.pk).update(mode="REMOTE", call_link="https://meet.example.com/a")
        self.assertEqual(self.move(call_link="http://meet.example.com/b").status_code, 400)


@override_settings(**QUIET)
class ScoutLinkTests(TestCase):
    def test_requester_gets_a_working_link_for_the_waiting_scout(self) -> None:
        build_world(self)
        self.client.force_login(self.rayan)
        result = self.client.post(f"/api/quests/{self.quest.pk}/scout-link").json()
        self.assertEqual(result["scout"]["display_name"], "Rythm Panchal")
        token = result["scout_link"].rsplit("/", 1)[-1]
        self.assertEqual(self.client.get(f"/api/scout/{token}").json()["status"], "OPEN")
        pick(self, self.runbo)  # forwarded: the Scout is done
        self.assertEqual(self.client.post(f"/api/quests/{self.quest.pk}/scout-link").status_code, 409)
        self.client.force_login(self.jimmy)
        self.assertEqual(self.client.post(f"/api/quests/{self.quest.pk}/scout-link").status_code, 404)


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
@override_settings(**QUIET)
class AcceptCancelRaceTests(TransactionTestCase):
    def test_accept_racing_cancel_always_ends_cancelled_and_closed(self) -> None:
        build_world(self)
        token = pick(self, self.runbo)
        barrier = threading.Barrier(2)
        outcomes: list[str] = []

        def run(name, fn) -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                fn()
                outcomes.append(f"ok:{name}")
            except LinkExpired:
                outcomes.append(f"refused:{name}")
            except Exception as exc:  # noqa: BLE001 - surfaced below
                outcomes.append(f"error:{name}:{exc!r}")
            finally:
                thread_connection.close()

        quest = Quest.objects.get(pk=self.quest.pk)
        threads = [
            threading.Thread(target=run, args=("accept", lambda: accept(token))),
            threading.Thread(target=run, args=("cancel", lambda: lifecycle.cancel(quest, actor="Rayan"))),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertIn("ok:cancel", outcomes)
        self.assertNotIn("error", " ".join(outcomes))
        self.assertEqual(Quest.objects.get(pk=quest.pk).status, "CANCELLED")
        self.assertEqual(Route.objects.get(pk=self.route.pk).status, "EXPIRED")
        self.assertFalse(Invite.objects.filter(route__quest_id=quest.pk, revoked_at__isnull=True).exists())
        self.assertFalse(LedgerEntry.objects.exists())
