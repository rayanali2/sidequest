"""Privacy, consent and choice guards (SID-120, SID-121, SID-122, SID-123, SID-126), end to end.

Each test pins one promise the PRD makes to a real person: someone who said no is never contacted, the
Requester never sees a Helper's contact details, the record says who chose the Helper, and nobody is
rewarded on their own quest.
"""

import json
from datetime import timedelta
from unittest import mock

from asgiref.sync import sync_to_async
from django.test import TestCase, override_settings
from django.utils import timezone
from pydantic_ai.models.test import TestModel
from rest_framework.exceptions import ValidationError

from accounts.models import RoutingConsent, User
from contacts.models import Contact, Suppression
from core.errors import InvalidTransition
from core.messaging import SendResult
from questmaster.llm import use_model
from quests import checkin, helper, lifecycle, scout
from quests.access import viewer_token
from quests.models import Event, Invite, Quest, Route, StepDeadline
from quests.test_helper import QUIET, accept, build_world, pick
from quests.timeouts import run_due
from quests.tokens import mint_invite
from rewards import ledger
from rewards.models import LedgerEntry

SENT = SendResult(True, "EMAIL")


def contact_strings(*contacts: Contact) -> set[str]:
    found = set()
    for contact in contacts:
        found |= {value for value in (contact.email, contact.phone) if value}
    return found


def assert_no_contact_details(test: TestCase, payload, secrets: set[str], where: str) -> None:
    """Walk any JSON payload: no contact email/phone anywhere, and no email/phone keys at all."""

    def walk(value, path: str) -> None:
        if isinstance(value, dict):
            for key, item in value.items():
                test.assertNotIn(str(key).lower(), {"email", "phone", "emails", "phones"}, f"{where}: key {path}.{key}")
                walk(item, f"{path}.{key}")
        elif isinstance(value, list):
            for index, item in enumerate(value):
                walk(item, f"{path}[{index}]")
        elif isinstance(value, str):
            for secret in secrets:
                test.assertNotIn(secret, value, f"{where}: {path} leaks a contact detail")

    walk(payload, "$")


def complete(t, token: str) -> None:
    accept(token)
    checkin.checkin_with_pin(token, checkin.issue_code(Quest.objects.get(pk=t.quest.pk))["pin"])
    checkin.confirm(t.quest.pk, role="REQUESTER", done=True, actor="Rayan")
    checkin.helper_confirm(token, done=True)


@override_settings(**QUIET)
class RequesterNeverSeesContactDetailsTests(TestCase):
    """SID-121: walk every Requester-facing payload of a finished quest."""

    def setUp(self) -> None:
        build_world(self)
        self.unrelated = Contact.objects.create(
            owner=self.adarsh,
            source="MANUAL",
            display_name="Zed Baker",
            title="Pastry chef",
            email="zed@bakery.example",
        )
        self.secrets = contact_strings(self.runbo, self.priya, self.unrelated) | {"+14165550101"}

    def test_quest_detail_and_timeline_after_completion(self) -> None:
        complete(self, pick(self, self.runbo))
        self.client.force_login(self.rayan)
        detail = self.client.get(f"/api/quests/{self.quest.pk}").json()
        events = self.client.get(f"/api/quests/{self.quest.pk}/events").json()
        self.assertEqual(detail["status"], "COMPLETED")
        assert_no_contact_details(self, detail, self.secrets, "quest detail")
        assert_no_contact_details(self, events, self.secrets, "timeline")

    async def test_live_stream_after_completion(self) -> None:
        await sync_to_async(lambda: complete(self, pick(self, self.runbo)))()
        token = await sync_to_async(viewer_token)(self.quest)
        response = await self.async_client.get(f"/api/quests/{self.quest.pk}/events/stream?token={token}")
        body = "".join([chunk.decode() if isinstance(chunk, bytes) else chunk async for chunk in response])
        frames = [json.loads(line[6:]) for line in body.splitlines() if line.startswith("data: ")]
        self.assertGreater(len(frames), 5)
        assert_no_contact_details(self, frames, self.secrets, "SSE")

    def test_scout_and_helper_cards_show_only_what_each_needs(self) -> None:
        _, raw = mint_invite(self.route, Invite.Role.SCOUT)
        card = self.client.get(f"/api/scout/{raw}").json()
        assert_no_contact_details(self, card, self.secrets, "Scout card")
        self.assertNotIn("Zed", json.dumps(card))  # not a fit: the Scout's other contacts aren't listed
        token = pick(self, self.runbo)
        helper_card = self.client.get(f"/api/helper/{token}").json()
        assert_no_contact_details(self, helper_card, self.secrets, "Helper card")
        self.assertNotIn("Priya", json.dumps(helper_card))

    def test_ai_brief_is_cleaned_but_keeps_the_call_link(self) -> None:
        zoom = "https://zoom.us/j/12345678901"
        Quest.objects.filter(pk=self.quest.pk).update(mode="REMOTE", call_link=zoom, location="")
        token = pick(self, self.runbo)
        when = helper.time_text(Quest.objects.get(pk=self.quest.pk))
        text = f"{when}: join {zoom}. Running late? Write runbo@example.com or call +1 416 555 0101."
        with use_model(TestModel(custom_output_args={"brief": text, "landmark": zoom, "time": when})):
            accept(token)
        stored = self.client.get(f"/api/helper/{token}").json()["brief"]
        self.assertEqual(stored["source"], "ai")  # grounded, so the model's own words were kept...
        self.assertIn(zoom, stored["brief"])  # ...with the call link intact...
        self.assertNotIn("runbo@example.com", stored["brief"])  # ...and no contact details
        self.assertNotIn("555 0101", stored["brief"])

    def test_a_refused_new_person_isnt_echoed_back(self) -> None:
        Suppression.suppress("blocked@example.org", None)
        _, raw = mint_invite(self.route, Invite.Role.SCOUT)
        response = self.client.post(
            f"/api/scout/{raw}/vouch",
            {"new_person": {"name": "Blocked Person", "email": "blocked@example.org"}, "vouch": "Great fit"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("blocked@example.org", response.content.decode())
        self.assertFalse(Event.objects.filter(summary__icontains="blocked@example.org").exists())


@override_settings(**QUIET)
class ConsentAndSuppressionTests(TestCase):
    """SID-120: someone who said no is never routed through or contacted."""

    def setUp(self) -> None:
        build_world(self)

    def test_turning_routing_off_mid_quest_stops_the_next_hop(self) -> None:
        RoutingConsent.objects.filter(scout=self.jimmy, requester=self.rayan).update(routing_allowed=False)
        scout.decline(self.route, reason="no_fit")  # Adarsh passes; Jimmy was next in the stored ranking
        self.assertFalse(Route.objects.filter(quest=self.quest, scout=self.jimmy).exists())
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "EXPIRED")

    def test_suppressed_own_contact_picked_by_hand_is_refused(self) -> None:
        Suppression.suppress(self.priya.email, None)
        with self.assertRaises(ValidationError):
            scout.vouch(self.route, contact_id=self.priya.pk, new_person=None, text="Priya fits")
        self.assertFalse(Invite.objects.filter(role="HELPER").exists())

    def test_new_person_matching_a_suppressed_phone_in_another_format_is_refused(self) -> None:
        Suppression.suppress(None, "+14165550199")
        before = Contact.objects.count()
        with self.assertRaises(ValidationError):
            scout.vouch(
                self.route, contact_id=None, new_person={"name": "Pat", "phone": "(416) 555-0199"}, text="Pat fits"
            )
        self.assertEqual(Contact.objects.count(), before)
        self.assertFalse(Invite.objects.filter(role="HELPER").exists())

    def test_send_for_me_never_emails_someone_who_opted_out_after_the_vouch(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        Suppression.suppress(self.runbo.email, None)
        with mock.patch("core.messaging.send_email") as email, mock.patch("core.messaging.send_sms") as sms:
            with self.assertRaises(InvalidTransition):
                scout.forward(self.route, channel="SEND_FOR_ME")
        email.assert_not_called()
        sms.assert_not_called()

    def test_stand_in_message_names_the_scout_only_with_mention_allowed(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        with mock.patch("core.messaging.send_email", return_value=SENT) as email:
            scout.forward(self.route, channel="SEND_FOR_ME", stand_in=True)
        self.assertIn("Sent by an AI stand-in for a friend of Rayan.", email.call_args.args[2])
        self.assertNotIn("Adarsh", email.call_args.args[2])
        RoutingConsent.objects.filter(scout=self.adarsh, requester=self.rayan).update(mention_allowed=True)
        Invite.objects.filter(role="HELPER").update(created_at=timezone.now() - timedelta(minutes=5))
        with mock.patch("core.messaging.send_email", return_value=SENT) as email:
            scout.forward(self.route, channel="SEND_FOR_ME", stand_in=True)
        self.assertIn("Sent by an AI stand-in for Adarsh.", email.call_args.args[2])

    def test_cancel_doesnt_email_a_helper_who_opted_out(self) -> None:
        accept(pick(self, self.runbo))
        Suppression.suppress(self.runbo.email, None)
        with mock.patch("quests.lifecycle.send_email", return_value=SENT) as email:
            lifecycle.cancel(Quest.objects.get(pk=self.quest.pk), actor="Rayan")
        self.assertEqual([c.args[0] for c in email.call_args_list], [self.adarsh.email])


@override_settings(**QUIET)
class HelperChoiceTests(TestCase):
    """SID-122: the record says whether the Scout took the suggestion or chose someone themselves."""

    def setUp(self) -> None:
        build_world(self)

    def vouched(self) -> list[dict]:
        return list(Event.objects.filter(type="route_vouched").order_by("id").values_list("data", flat=True))

    def test_suggested_then_scout_chosen_are_labeled(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        self.assertEqual(self.vouched()[-1]["helper_choice"], "SUGGESTED")
        chef = Contact.objects.create(owner=self.adarsh, source="MANUAL", display_name="Zed Baker", title="Chef")
        scout.vouch(self.route, contact_id=chef.pk, new_person=None, text="Zed knows everyone")
        self.assertEqual(self.vouched()[-1]["helper_choice"], "SCOUT_CHOSEN")
        self.assertEqual(Route.objects.get(pk=self.route.pk).helper_choice, "SCOUT_CHOSEN")

    def test_repick_before_forwarding_updates_the_timeline_once(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits")
        scout.vouch(self.route, contact_id=self.priya.pk, new_person=None, text="Priya fits better")
        events = self.vouched()
        self.assertEqual(len(events), 2)
        self.assertEqual((events[-1]["helper"]["title"], events[-1]["changed"]), ("Founder", True))
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "VOUCHED")
        route = Route.objects.get(pk=self.route.pk)
        self.assertEqual((route.helper_contact_id, route.helper_choice), (self.priya.pk, events[-1]["helper_choice"]))

    def test_new_person_path_reaches_completion(self) -> None:
        result = scout.vouch(
            self.route,
            contact_id=None,
            new_person={"name": "Dana Park", "email": "dana@park.example", "title": "Partner"},
            text="Dana backs consumer apps",
        )
        self.assertEqual(self.vouched()[-1]["helper_choice"], "NEW_PERSON")
        token = result["helper_link"].rsplit("/", 1)[-1]
        scout.forward(self.route, channel="COPY")
        complete(self, token)
        self.assertEqual(Quest.objects.get(pk=self.quest.pk).status, "COMPLETED")

    def test_own_contacts_who_are_the_requester_or_scout_are_refused(self) -> None:
        as_requester = Contact.objects.create(
            owner=self.adarsh, source="MANUAL", display_name="R", email="RAYAN@example.com"
        )
        as_scout = Contact.objects.create(
            owner=self.adarsh, source="MANUAL", display_name="Me", email="adarsh@example.com"
        )
        for contact in (as_requester, as_scout):
            with self.assertRaises(ValidationError):
                scout.vouch(self.route, contact_id=contact.pk, new_person=None, text="fits")
        self.assertFalse(Invite.objects.filter(role="HELPER").exists())


@override_settings(**QUIET, STAND_IN_DEMO=True, TIMEOUT_SCOUT_S=30, TIMEOUT_HELPER_S=30)
class StandInTimingTests(TestCase):
    """SID-123: never before the deadline, never over a person who already answered."""

    def setUp(self) -> None:
        build_world(self, stand_in_enabled=True)

    def test_nothing_fires_before_the_deadline(self) -> None:
        self.assertEqual(run_due(), 0)
        self.assertFalse(Event.objects.filter(type="stand_in_reply").exists())
        self.assertEqual(Route.objects.get(pk=self.route.pk).status, "PENDING")

    def test_a_helper_who_answers_first_is_never_stood_in_for(self) -> None:
        token = pick(self, self.runbo)
        accept(token)
        StepDeadline.objects.update(due_at=timezone.now() - timedelta(seconds=1))
        run_due()
        self.assertFalse(Event.objects.filter(type="stand_in_reply").exists())
        self.assertEqual(helper.helper_step_by(Route.objects.get(pk=self.route.pk)), "HUMAN")


@override_settings(**QUIET)
class StandInRecordTests(TestCase):
    """SID-123: a stand-in's step stays labeled through to the reward, and a person's takeover is one change."""

    def setUp(self) -> None:
        build_world(self, stand_in_enabled=True)

    def test_takeover_writes_no_second_vouch(self) -> None:
        scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits", actor_kind="STAND_IN")
        result = scout.vouch(self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo, truly")
        self.assertTrue(result["took_over"])
        self.assertEqual(Event.objects.filter(type="route_vouched").count(), 1)
        self.assertEqual(Event.objects.filter(type="takeover").count(), 1)
        self.assertEqual(Route.objects.get(pk=self.route.pk).actor, "HUMAN")

    def test_reward_says_when_a_stand_in_handled_the_scout_step(self) -> None:
        result = scout.vouch(
            self.route, contact_id=self.runbo.pk, new_person=None, text="Runbo fits", actor_kind="STAND_IN"
        )
        scout.forward(self.route, channel="COPY", stand_in=True)
        complete(self, result["helper_link"].rsplit("/", 1)[-1])
        allocated = Event.objects.get(type="reward_allocated")
        self.assertTrue(allocated.data["stand_in"])
        self.assertEqual(Event.objects.get(type="route_vouched").actor_kind, "STAND_IN")


@override_settings(**QUIET)
class NoSelfRewardTests(TestCase):
    """SID-126: one person can't be paid on their own quest, even under a second account."""

    def setUp(self) -> None:
        build_world(self)

    def test_scout_with_the_requesters_email_gets_nothing(self) -> None:
        token = pick(self, self.runbo)
        with mock.patch("rewards.ledger.settle"):
            complete(self, token)
        User.objects.filter(pk=self.adarsh.pk).update(email="Rayan@Example.com")
        with self.assertRaises(InvalidTransition):
            ledger.allocate(self.quest.pk)
        self.assertFalse(LedgerEntry.objects.exists())

    def test_rows_use_the_quests_currency_and_reconfirming_adds_none(self) -> None:
        Quest.objects.filter(pk=self.quest.pk).update(currency="USD")
        token = pick(self, self.runbo)
        complete(self, token)
        checkin.confirm(self.quest.pk, role="REQUESTER", done=True, actor="Rayan")
        checkin.helper_confirm(token, done=True)
        self.assertEqual(sorted(LedgerEntry.objects.values_list("currency", flat=True)), ["USD", "USD"])

    def test_nothing_is_allocated_after_a_cancel(self) -> None:
        lifecycle.cancel(Quest.objects.get(pk=self.quest.pk), actor="Rayan")
        with self.assertRaises(InvalidTransition):
            ledger.allocate(self.quest.pk)
        self.assertFalse(LedgerEntry.objects.exists())
