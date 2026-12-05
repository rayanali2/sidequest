import threading
from datetime import timedelta
from unittest import mock, skipUnless

from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from pydantic_ai.models.test import TestModel

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact, Suppression
from core.errors import AlreadyFilled, InvalidTransition, LinkExpired
from core.messaging import SendResult
from questmaster.llm import use_model
from quests import helper, scout
from quests.dispatch import start_scouting
from quests.models import Completion, Event, Invite, Quest, Route
from quests.routing import candidate_pool, fallback_ranking
from quests.state import transition

QUIET = {
    "OPENROUTER_API_KEY": "",
    "QUESTMASTER_FIXTURES": False,
    "RESEND_API_KEY": "",
    "RESEND_FROM": "",
    "SSE_END_GRACE_SECONDS": 0,
}


def build_world(t, **quest_fields) -> None:
    """Rayan asks; Rythm (Runbo, Priya) is the top Scout; Jimmy (Sam) is next."""
    t.rayan = User.objects.create(username="rayan", display_name="Rayan", email="rayan@example.com")
    t.rythm = User.objects.create(username="rythm", display_name="Rythm Panchal", email="rythm@example.com")
    t.jimmy = User.objects.create(username="jimmy", display_name="Jimmy", email="jimmy@example.com")
    for friend in (t.rythm, t.jimmy):
        x, y = Friendship.ordered(t.rayan, friend)
        Friendship.objects.create(user_a=x, user_b=y, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")
        RoutingConsent.objects.create(scout=friend, requester=t.rayan, routing_allowed=True)
    t.runbo = Contact.objects.create(
        owner=t.rythm,
        source="MANUAL",
        display_name="Runbo Li",
        title="CEO",
        email="runbo@example.com",
        phone="+14165550101",
        profile_url="https://example.com/runbo",
        tags=["founder"],
    )
    t.priya = Contact.objects.create(
        owner=t.rythm, source="MANUAL", display_name="Priya", title="Founder", email="priya@example.com"
    )
    Contact.objects.create(owner=t.jimmy, source="MANUAL", display_name="Sam", title="CEO", tags=["founder"])
    fields = {
        "ask": "5-minute intro chat with a founder or CEO",
        "criteria": "Founder or CEO",
        "success_condition": "A 5-minute chat happens",
        "location": "Stan HQ",
        "window_start": timezone.now() + timedelta(hours=1),
        "reward_type": "CASH",
        "reward_cents": 2000,
        "structured": {"tags": ["founder", "ceo"], "qualifications": ["Has founded a company"]},
    } | quest_fields
    t.quest = Quest.objects.create(requester=t.rayan, **fields)
    t.route, _ = start_scouting(t.quest, fallback_ranking(t.quest))


def pick(t, contact: Contact, forward: str | None = "COPY") -> str:
    """The Scout vouches for `contact` (and shares the link). Returns the raw Helper token."""
    result = scout.vouch(t.route, contact_id=contact.pk, new_person=None, text=f"{contact.display_name} fits")
    if forward:
        scout.forward(t.route, channel=forward)
    return result["helper_link"].rsplit("/", 1)[-1]


def accept(token: str):
    return helper.accept_helper(token, qualified=True, available=True)


@override_settings(**QUIET, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class HelperCardTests(TestCase):
    def setUp(self) -> None:
        build_world(self)
        self.token = pick(self, self.runbo)

    def test_card_has_what_the_helper_needs_and_no_contact_details(self) -> None:
        card = self.client.get(f"/api/helper/{self.token}").json()
        self.assertEqual(card["status"], "OPEN")
        self.assertEqual(card["referred_by"], "a friend of Rayan")  # mention_allowed off
        self.assertEqual(card["vouch"], "Runbo Li fits")
        self.assertEqual(card["reward"]["share_cents"], 1600)
        self.assertTrue(card["reward"]["simulated"])
        self.assertEqual(card["ask"], "5-minute intro chat with a founder or CEO")
        self.assertEqual(card["qualifications"], ["Founder or CEO", "Has founded a company"])
        self.assertEqual((card["location"], card["call_link"]), ("Stan HQ", None))
        self.assertIsNone(card["scout"])  # mention_allowed off: "Someone vouched for you"
        for secret in ("runbo@example.com", "5550101", "example.com/runbo", "rythm@example.com", "rayan@example.com"):
            self.assertNotIn(secret, str(card))

    def test_first_open_recorded_once_and_mention_names_scout(self) -> None:
        RoutingConsent.objects.filter(scout=self.rythm).update(mention_allowed=True)
        card = self.client.get(f"/api/helper/{self.token}").json()
        self.client.get(f"/api/helper/{self.token}")
        self.assertEqual(card["referred_by"], "Rythm Panchal (a friend of Rayan)")
        self.assertEqual(card["scout"], {"display_name": "Rythm Panchal"})
        self.assertEqual(Event.objects.filter(type="helper_opened").count(), 1)

    def test_unknown_and_expired_links(self) -> None:
        self.assertEqual(self.client.get("/api/helper/nope").status_code, 404)
        Invite.objects.filter(role="HELPER").update(expires_at=timezone.now() - timedelta(seconds=1))
        response = self.client.get(f"/api/helper/{self.token}")
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (410, "LINK_EXPIRED"))
        self.assertEqual(
            self.client.post(
                f"/api/helper/{self.token}/accept",
                {"qualified": True, "available": True},
                content_type="application/json",
            ).status_code,
            410,
        )

    def test_free_quest_shows_no_cash_reward(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(reward_type="FREE", reward_cents=0)
        reward = self.client.get(f"/api/helper/{self.token}").json()["reward"]
        self.assertEqual(reward, {"type": "FREE", "label": "No cash reward"})


@override_settings(**QUIET, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class AcceptTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def post_accept(self, token: str, **body):
        payload = {"qualified": True, "available": True} | body
        return self.client.post(f"/api/helper/{token}/accept", payload, content_type="application/json")

    def test_explicit_no_is_refused(self) -> None:
        token = pick(self, self.runbo)
        response = self.post_accept(token, available=False)
        self.assertEqual(response.status_code, 400)
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.VOUCHED)

    def test_accept_with_no_body_records_ticks_as_not_stated(self) -> None:
        token = pick(self, self.runbo)
        response = self.client.post(f"/api/helper/{token}/accept")  # what web/components/helper-link.tsx sends
        self.assertEqual(response.status_code, 200)
        self.route.refresh_from_db()
        self.assertEqual(
            (self.route.helper_confirmation["qualified"], self.route.helper_confirmation["available"]), (None, None)
        )

    def test_accept_locks_in_writes_brief_and_is_replay_safe(self) -> None:
        token = pick(self, self.runbo)
        first = self.post_accept(token).json()
        self.assertEqual(first["status"], "ACCEPTED")
        self.assertIn("Stan HQ", first["brief"]["brief"])
        self.quest.refresh_from_db()
        self.route.refresh_from_db()
        self.assertEqual((self.quest.status, self.route.status), ("ACCEPTED", "ACCEPTED"))
        self.assertEqual(
            (self.route.helper_confirmation["qualified"], self.route.helper_confirmation["available"]), (True, True)
        )
        self.assertEqual(Completion.objects.get(quest=self.quest).brief, first["brief"])
        self.assertEqual(Event.objects.get(type="meetup_brief").actor_kind, "SYSTEM")  # template: no model key

        again = self.post_accept(token).json()
        self.assertEqual(again["status"], "ACCEPTED")
        self.assertEqual(Event.objects.filter(type="quest_accepted").count(), 1)
        self.assertEqual(Event.objects.filter(type="meetup_brief").count(), 1)
        card = self.client.get(f"/api/helper/{token}").json()
        self.assertEqual((card["status"], card["brief"]), ("ACCEPTED", first["brief"]))

    def test_ai_brief_when_model_available(self) -> None:
        token = pick(self, self.runbo)
        when = helper.time_text(self.quest)
        brief = {"brief": f"Meet Rayan at the Stan HQ lobby at {when}.", "landmark": "Stan HQ lobby", "time": "x"}
        with use_model(TestModel(custom_output_args=brief)):
            result = accept(token)
        self.assertEqual((result["brief"]["landmark"], result["brief"]["source"]), ("Stan HQ lobby", "ai"))
        self.assertEqual(result["brief"]["time"], when)  # the time always comes from the quest record
        self.assertEqual(Event.objects.get(type="meetup_brief").actor_kind, "AI")

    def test_ungrounded_ai_brief_falls_back_to_template(self) -> None:
        token = pick(self, self.runbo)
        invented = {"brief": "Meet at the Distillery at 9 PM.", "landmark": "Distillery", "time": "9 PM"}
        with use_model(TestModel(custom_output_args=invented)):
            result = accept(token)
        self.assertEqual(result["brief"]["source"], "template")
        self.assertIn("Stan HQ", result["brief"]["brief"])
        self.assertEqual(
            Event.objects.get(type="ai_fallback_used", data__call="meetup_brief").data["reason"], "ungrounded"
        )

    def test_brief_dropped_if_quest_cancelled_while_writing(self) -> None:
        from questmaster.schemas import MeetupBrief

        token = pick(self, self.runbo)

        def cancel_then_answer(*args, **kwargs):
            transition(self.quest.pk, Quest.Status.CANCELLED, actor="Rayan", actor_kind="HUMAN")
            return MeetupBrief(brief="Meet at Stan HQ.", landmark="Stan HQ", time=""), True

        with mock.patch("quests.helper.with_fallback", side_effect=cancel_then_answer):
            result = accept(token)
        self.assertIsNone(result["brief"])
        self.assertIsNone(Completion.objects.get(quest=self.quest).brief)
        self.assertFalse(Event.objects.filter(type="meetup_brief").exists())

    def test_accept_without_forward_call_counts_as_forwarded(self) -> None:
        token = pick(self, self.runbo, forward=None)
        accept(token)
        forwarded = Event.objects.get(type="route_forwarded")
        self.assertEqual(forwarded.data["channel"], "LINK")

    def test_decline_after_accept_is_refused(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        response = self.client.post(f"/api/helper/{token}/decline")
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (409, "INVALID_TRANSITION"))

    def test_stale_link_sees_filled_and_cannot_see_the_new_vouch(self) -> None:
        runbo_token = pick(self, self.runbo)
        helper.decline_helper(runbo_token)
        self.route.refresh_from_db()
        priya_token = pick(self, self.priya)
        accept(priya_token)
        card = self.client.get(f"/api/helper/{runbo_token}").json()
        self.assertEqual((card["status"], card["vouch"], card["brief"]), ("FILLED", None, None))
        response = self.post_accept(runbo_token)
        self.assertEqual((response.status_code, response.json()["error"]["code"]), (409, "ALREADY_FILLED"))

    def test_scout_changing_helper_closes_the_old_link(self) -> None:
        runbo_token = pick(self, self.runbo, forward=None)
        pick(self, self.priya, forward=None)
        self.assertEqual(self.client.get(f"/api/helper/{runbo_token}").json()["status"], "CLOSED")
        with self.assertRaises(LinkExpired):
            accept(runbo_token)

    def test_cancelled_quest_shows_cancelled(self) -> None:
        token = pick(self, self.runbo)
        transition(self.quest.pk, Quest.Status.CANCELLED, actor="Rayan", actor_kind="HUMAN")
        self.assertEqual(self.client.get(f"/api/helper/{token}").json()["status"], "CANCELLED")
        response = self.post_accept(token)
        self.assertEqual(response.status_code, 410)
        self.assertIn("cancelled", response.json()["error"]["message"])

    def test_requester_never_sees_helper_contact(self) -> None:
        accept(pick(self, self.runbo))
        self.client.force_login(self.rayan)
        seen = str(self.client.get(f"/api/quests/{self.quest.pk}").json())
        seen += str(self.client.get(f"/api/quests/{self.quest.pk}/events").json())
        for secret in ("runbo@example.com", "5550101", "example.com/runbo"):
            self.assertNotIn(secret, seen)

    def test_remote_call_link_only_after_accept(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(
            mode="REMOTE", location="", call_link="https://meet.example.com/x"
        )
        token = pick(self, self.runbo)
        before = self.client.get(f"/api/helper/{token}").json()
        self.assertEqual((before["mode"], before["location"], before["call_link"]), ("REMOTE", None, None))
        result = accept(token)
        self.assertEqual(result["brief"]["landmark"], "Remote")
        after = self.client.get(f"/api/helper/{token}").json()
        self.assertEqual(after["call_link"], "https://meet.example.com/x")


@override_settings(**QUIET, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class DeclineTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def test_decline_goes_back_to_same_scout_who_is_told(self) -> None:
        token = pick(self, self.runbo)
        with mock.patch("quests.helper.send_email", return_value=SendResult(True, "EMAIL")) as send:
            result = self.client.post(f"/api/helper/{token}/decline").json()
        self.assertEqual(result["status"], "DECLINED")
        self.route.refresh_from_db()
        self.quest.refresh_from_db()
        self.assertEqual((self.route.status, self.quest.status), ("PENDING", "SCOUTING"))
        self.assertEqual(self.route.declined_helpers, [self.runbo.pk])
        to, subject, body = send.call_args.args
        self.assertEqual(to, "rythm@example.com")
        self.assertIn("Runbo can't make it", subject)
        self.assertIn("/s/", body)
        suggested = [h["display_name"] for h in scout.scout_card(self.route)["suggested_helpers"]]
        self.assertNotIn("Runbo Li", suggested)
        self.assertEqual(self.client.get(f"/api/helper/{token}").json()["status"], "CLOSED")

    def test_helper_limit_moves_to_next_scout_then_expires(self) -> None:
        helper.decline_helper(pick(self, self.runbo))
        self.route.refresh_from_db()
        helper.decline_helper(pick(self, self.priya))
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, Route.Status.ESCALATED)
        nxt = Route.objects.get(quest=self.quest, status="PENDING")
        self.assertEqual(nxt.scout, self.jimmy)
        self.client.force_login(self.rayan)
        events = str(self.client.get(f"/api/quests/{self.quest.pk}/events").json())
        self.assertIn("Trying someone else.", events)

        self.route = nxt
        sam = Contact.objects.get(display_name="Sam")
        sam.email = "sam@example.com"
        sam.save()
        helper.decline_helper(pick(self, sam))
        self.route.refresh_from_db()
        # Jimmy has no one else to offer and says no one fits → no Scouts left → honest expiry.
        scout.decline(self.route, reason="no_fit")
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.EXPIRED)
        self.assertEqual(Event.objects.get(type="no_fit").summary, "No one in your network fits this yet.")

    def test_previous_helpers_excluded_on_every_retry_by_hash(self) -> None:
        helper.decline_helper(pick(self, self.runbo))
        twin = Contact.objects.create(
            owner=self.jimmy, source="GOOGLE", display_name="R. Li", email="RUNBO@example.com"
        )
        pool = candidate_pool(self.quest)
        self.assertNotIn(twin.pk, [c.pk for cs in pool.values() for c in cs])
        self.assertNotIn(self.runbo.pk, [c.pk for cs in pool.values() for c in cs])
        self.route.refresh_from_db()
        response = self.client.post(
            f"/api/scout/{self._scout_token()}/vouch",
            {"contact_id": self.runbo.pk, "vouch": "x"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)

    def _scout_token(self) -> str:
        from quests.tokens import mint_invite

        _, raw = mint_invite(self.route, Invite.Role.SCOUT)
        return raw


@override_settings(**QUIET, MAX_HELPERS_PER_SCOUT=2, MAX_SCOUTS_PER_QUEST=3)
class OptOutTests(TestCase):
    def setUp(self) -> None:
        build_world(self)

    def test_opt_out_suppresses_then_declines_and_stays_off_the_timeline(self) -> None:
        token = pick(self, self.runbo)
        result = self.client.post(f"/api/helper/{token}/opt-out").json()
        self.assertEqual(result["status"], "OPTED_OUT")
        self.assertTrue(Suppression.is_suppressed(self.runbo.identifier_hashes()))
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, Route.Status.PENDING)
        self.assertEqual(Event.objects.filter(type="opted_out", quest=None).count(), 1)
        self.client.force_login(self.rayan)
        events = str(self.client.get(f"/api/quests/{self.quest.pk}/events").json())
        self.assertNotIn("contacted again", events)
        self.assertIn("The Helper can't make it; back to the Scout.", events)

        other_quest = Quest.objects.create(requester=self.rayan, ask="Chat with a CEO", structured={"tags": ["ceo"]})
        pool = candidate_pool(other_quest)
        self.assertNotIn(self.runbo.pk, [c.pk for cs in pool.values() for c in cs])

    def test_opt_out_works_from_expired_link_and_is_idempotent(self) -> None:
        token = pick(self, self.runbo)
        Invite.objects.filter(role="HELPER").update(expires_at=timezone.now() - timedelta(days=1))
        for _ in range(2):
            response = self.client.post(f"/api/helper/{token}/opt-out")
            self.assertEqual((response.status_code, response.json()["status"]), (200, "OPTED_OUT"))
        self.assertTrue(Suppression.is_suppressed(self.runbo.identifier_hashes()))
        self.assertEqual(Event.objects.filter(type="opted_out").count(), 1)

    def test_opt_out_from_stale_link_suppresses_that_person_not_the_new_helper(self) -> None:
        runbo_token = pick(self, self.runbo)
        helper.decline_helper(runbo_token)
        self.route.refresh_from_db()
        pick(self, self.priya)
        self.client.post(f"/api/helper/{runbo_token}/opt-out")
        self.assertTrue(Suppression.is_suppressed(self.runbo.identifier_hashes()))
        self.assertFalse(Suppression.is_suppressed(self.priya.identifier_hashes()))
        self.route.refresh_from_db()
        self.assertEqual(self.route.status, Route.Status.FORWARDED)  # Priya's invite is untouched


@override_settings(**QUIET)
class ForwardTwiceTests(TestCase):
    def test_share_then_send_for_me_is_one_forward_two_channel_events(self) -> None:
        build_world(self)
        pick(self, self.runbo, forward="COPY")
        with mock.patch("core.messaging.send_email", return_value=SendResult(True, "EMAIL")):
            result = scout.forward(self.route, channel="SEND_FOR_ME")
        self.assertEqual(result["status"], "FORWARDED")
        self.assertEqual(Event.objects.filter(type="route_forwarded").count(), 1)
        self.assertEqual(
            list(Event.objects.filter(type="invite_sent").order_by("id").values_list("data__channel", flat=True)),
            ["COPY", "SEND_FOR_ME"],
        )


@skipUnless(connection.vendor == "postgresql", "row locks need Postgres (runs in CI)")
@override_settings(**QUIET)
class AcceptRaceTests(TransactionTestCase):
    """Two links for the same Helper (copied link + "Send for me" email) used at the same instant."""

    def setUp(self) -> None:
        from quests.tokens import mint_invite

        build_world(self)
        self.first = pick(self, self.runbo)
        # A second live link for the same Helper (as "Send for me" would create).
        _, self.second = mint_invite(Route.objects.select_related("helper_contact").get(pk=self.route.pk), "HELPER")

    def race(self, *actions):
        barrier = threading.Barrier(len(actions))
        outcomes: list[str] = []

        def run(name, fn) -> None:
            from django.db import connection as thread_connection

            barrier.wait()
            try:
                fn()
                outcomes.append(f"ok:{name}")
            except (AlreadyFilled, LinkExpired, InvalidTransition) as exc:
                outcomes.append(f"refused:{name}:{type(exc).__name__}")
            except Exception as exc:  # noqa: BLE001 - surface anything unexpected in the assertion
                outcomes.append(f"error:{name}:{type(exc).__name__}:{exc}")
            finally:
                thread_connection.close()

        threads = [threading.Thread(target=run, args=action) for action in actions]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        return sorted(outcomes)

    def test_two_accepts_one_winner_one_event(self) -> None:
        outcomes = self.race(("a", lambda: accept(self.first)), ("b", lambda: accept(self.second)))
        self.assertEqual(outcomes, ["ok:a", "ok:b"])  # same person: the second is a replay
        self.assertEqual(Event.objects.filter(type="quest_accepted").count(), 1)
        self.assertEqual(Event.objects.filter(type="route_accepted").count(), 1)

    def test_accept_racing_decline_has_exactly_one_outcome(self) -> None:
        outcomes = self.race(
            ("accept", lambda: accept(self.first)), ("decline", lambda: helper.decline_helper(self.second))
        )
        self.assertNotIn("error", " ".join(outcomes))
        quest = Quest.objects.get(pk=self.quest.pk)
        route = Route.objects.get(pk=self.route.pk)
        if "ok:accept" in outcomes:  # accept won; the decline is refused ("you've already accepted")
            self.assertEqual(outcomes, ["ok:accept", "refused:decline:InvalidTransition"])
            self.assertEqual((quest.status, route.status), ("ACCEPTED", "ACCEPTED"))
        else:  # decline won; the accept finds its link closed
            self.assertEqual(outcomes, ["ok:decline", "refused:accept:LinkExpired"])
            self.assertEqual((quest.status, route.status), ("SCOUTING", "PENDING"))
        self.assertLessEqual(Event.objects.filter(type="quest_accepted").count(), 1)
