from datetime import timedelta
from unittest import mock

import httpx
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.exceptions import NotFound

from accounts.models import Friendship, RoutingConsent, User
from contacts.models import Contact, Suppression
from core.errors import LinkExpired
from core.messaging import send_email
from quests.dispatch import manual_pick, move_to_next_scout, start_scouting
from quests.models import Event, Invite, Quest, Route
from quests.routing import candidate_pool, eligible_scouts, fallback_ranking
from quests.tokens import hash_token, mint_invite, resolve_invite


def befriend(a: User, b: User, routing: bool = True) -> None:
    x, y = Friendship.ordered(a, b)
    Friendship.objects.create(user_a=x, user_b=y, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")
    RoutingConsent.objects.create(scout=b, requester=a, routing_allowed=routing)


class RoutingFixture(TestCase):
    def setUp(self) -> None:
        self.rayan = User.objects.create(username="rayan", display_name="Rayan", email="rayan@example.com")
        self.adarsh = User.objects.create(username="adarsh", display_name="Adarsh", email="adarsh@example.com")
        self.jimmy = User.objects.create(username="jimmy", display_name="Jimmy", email="jimmy@example.com")
        befriend(self.rayan, self.adarsh)
        befriend(self.rayan, self.jimmy)
        self.runbo = Contact.objects.create(
            owner=self.adarsh,
            source="MANUAL",
            display_name="Runbo Li",
            title="CEO",
            email="runbo@example.com",
            tags=["founder"],
        )
        self.avery = Contact.objects.create(
            owner=self.adarsh,
            source="MANUAL",
            display_name="Avery",
            title="Partner",
            company="Northlake Ventures",
            tags=["vc", "consumer"],
        )
        Contact.objects.create(owner=self.jimmy, source="MANUAL", display_name="Sam", title="Engineer")
        self.quest = Quest.objects.create(
            requester=self.rayan,
            ask="Need a 5-min intro chat with a founder or CEO",
            structured={"tags": ["founder", "ceo"], "qualifications": []},
        )


class EligibilityTests(RoutingFixture):
    def test_consent_and_contacts_required(self) -> None:
        self.assertEqual({u.username for u in eligible_scouts(self.rayan)}, {"adarsh", "jimmy"})
        RoutingConsent.objects.filter(scout=self.jimmy).update(routing_allowed=False)
        self.assertEqual([u.username for u in eligible_scouts(self.rayan)], ["adarsh"])
        Contact.objects.filter(owner=self.adarsh).delete()
        self.assertEqual(eligible_scouts(self.rayan), [])

    def test_pending_friendship_not_eligible(self) -> None:
        nitya = User.objects.create(username="nitya")
        x, y = Friendship.ordered(self.rayan, nitya)
        Friendship.objects.create(user_a=x, user_b=y, confirmed_by_a=True)
        RoutingConsent.objects.create(scout=nitya, requester=self.rayan, routing_allowed=True)
        Contact.objects.create(owner=nitya, source="MANUAL", display_name="X")
        self.assertNotIn("nitya", {u.username for u in eligible_scouts(self.rayan)})

    def test_already_tried_scout_skipped(self) -> None:
        Route.objects.create(quest=self.quest, scout=self.adarsh, status=Route.Status.DECLINED)
        self.assertEqual([u.username for u in eligible_scouts(self.rayan, self.quest)], ["jimmy"])


class PoolTests(RoutingFixture):
    def test_excludes_requester_scout_suppressed_and_invited(self) -> None:
        Contact.objects.create(
            owner=self.adarsh, source="GOOGLE", display_name="Rayan again", email="RAYAN@example.com"
        )
        Contact.objects.create(owner=self.adarsh, source="GOOGLE", display_name="Myself", email="adarsh@example.com")
        opted_out = Contact.objects.create(
            owner=self.adarsh, source="GOOGLE", display_name="No thanks", phone="416-555-0199"
        )
        Suppression.suppress(None, "+1 416 555 0199")
        Route.objects.create(
            quest=self.quest, scout=self.jimmy, helper_contact=self.avery, status=Route.Status.DECLINED
        )

        pool = candidate_pool(self.quest, [self.adarsh])
        names = {c.display_name for c in pool[self.adarsh.pk]}
        self.assertEqual(names, {"Runbo Li"})
        self.assertNotIn(opted_out.pk, {c.pk for c in pool[self.adarsh.pk]})

    def test_fallback_ranking_cites_matching_fields(self) -> None:
        ranking = fallback_ranking(self.quest)
        top = ranking["scouts"][0]
        self.assertEqual(top["scout_id"], self.adarsh.pk)
        self.assertEqual(top["helpers"][0]["contact_id"], self.runbo.pk)
        fields = {e["field"] for e in top["helpers"][0]["evidence"]}
        self.assertTrue({"title", "tags"} <= fields)
        self.assertTrue(all(e["type"] == "field" for e in top["helpers"][0]["evidence"]))


class TokenTests(RoutingFixture):
    def test_hash_only_role_scoped_and_expiring(self) -> None:
        route = Route.objects.create(quest=self.quest, scout=self.adarsh)
        invite, raw = mint_invite(route, Invite.Role.SCOUT)
        self.assertNotEqual(invite.token_hash, raw)
        self.assertEqual(invite.token_hash, hash_token(raw))
        self.assertEqual(resolve_invite(raw, Invite.Role.SCOUT).pk, invite.pk)
        with self.assertRaises(NotFound):
            resolve_invite(raw, Invite.Role.HELPER)
        Invite.objects.filter(pk=invite.pk).update(expires_at=timezone.now() - timedelta(seconds=1))
        with self.assertRaises(LinkExpired):
            resolve_invite(raw, Invite.Role.SCOUT)

    def test_expiry_capped_by_quest_expiry(self) -> None:
        self.quest.expiry = timezone.now() + timedelta(hours=2)
        self.quest.save()
        invite, _ = mint_invite(Route.objects.create(quest=self.quest, scout=self.adarsh), Invite.Role.SCOUT)
        self.assertLessEqual(invite.expires_at, self.quest.expiry)

    def test_first_open_marks_redeemed(self) -> None:
        invite, raw = mint_invite(Route.objects.create(quest=self.quest, scout=self.adarsh), Invite.Role.SCOUT)
        resolve_invite(raw, Invite.Role.SCOUT)
        invite.refresh_from_db()
        self.assertIsNotNone(invite.redeemed_at)


@override_settings(RESEND_API_KEY="", RESEND_FROM="", MAX_SCOUTS_PER_QUEST=3)
class DispatchTests(RoutingFixture):
    def test_dispatch_to_top_scout_with_copy_link_when_email_not_configured(self) -> None:
        route, link = start_scouting(self.quest, fallback_ranking(self.quest))
        self.assertEqual(route.scout, self.adarsh)
        self.assertIn("/s/", link)
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.SCOUTING)
        types = list(Event.objects.filter(quest=self.quest).values_list("type", flat=True))
        self.assertEqual(types, ["quest_scouting", "scout_picked", "dispatched"])
        dispatched = Event.objects.get(type="dispatched")
        self.assertEqual(dispatched.data["channel"], "LINK")
        self.assertNotIn("@", dispatched.summary)

    def test_decline_moves_to_next_scout_then_no_fit_expires(self) -> None:
        start_scouting(self.quest, fallback_ranking(self.quest))
        nxt = move_to_next_scout(self.quest, reason="Scout declined.", declined=True)
        self.assertEqual(nxt[0].scout, self.jimmy)
        self.assertEqual(Route.objects.get(scout=self.adarsh).status, Route.Status.DECLINED)
        self.assertIsNone(move_to_next_scout(self.quest, reason="Timed out."))
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.EXPIRED)
        self.assertEqual(Event.objects.get(type="no_fit").summary, "No one in your network fits this yet.")

    @override_settings(MAX_SCOUTS_PER_QUEST=1)
    def test_bounded_expansion(self) -> None:
        start_scouting(self.quest, fallback_ranking(self.quest))
        self.assertIsNone(move_to_next_scout(self.quest, reason="Timed out."))
        self.assertEqual(Route.objects.filter(quest=self.quest).count(), 1)

    def test_nobody_eligible_is_honest_no_fit(self) -> None:
        self.assertIsNone(start_scouting(self.quest, {"scouts": []}))
        self.quest.refresh_from_db()
        self.assertEqual(self.quest.status, Quest.Status.EXPIRED)

    @override_settings(RESEND_API_KEY="re_test", RESEND_FROM="OneAway <hi@example.com>")
    def test_email_sent_via_resend_when_configured(self) -> None:
        fake = httpx.Response(
            200, json={"id": "email_123"}, request=httpx.Request("POST", "https://api.resend.com/emails")
        )
        with mock.patch("core.messaging.httpx.post", return_value=fake) as post:
            start_scouting(self.quest, fallback_ranking(self.quest))
        sent = post.call_args.kwargs["json"]
        self.assertEqual(sent["to"], ["adarsh@example.com"])
        self.assertIn("/s/", sent["text"])
        self.assertEqual(Event.objects.get(type="dispatched").data["channel"], "EMAIL")


@override_settings(RESEND_API_KEY="", RESEND_FROM="")
class ManualPickTests(RoutingFixture):
    def test_manual_pick_api(self) -> None:
        self.client.force_login(self.rayan)
        scouts = self.client.get(f"/api/quests/{self.quest.pk}/scouts").json()
        self.assertEqual({s["display_name"] for s in scouts}, {"Adarsh", "Jimmy"})
        response = self.client.post(
            f"/api/quests/{self.quest.pk}/scout", {"scout_id": self.jimmy.pk}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["scout"]["display_name"], "Jimmy")
        self.assertEqual(Event.objects.get(type="scout_picked").actor_kind, "HUMAN")
        again = self.client.post(
            f"/api/quests/{self.quest.pk}/scout", {"scout_id": self.adarsh.pk}, content_type="application/json"
        )
        self.assertEqual(again.status_code, 409)

    def test_cannot_pick_non_consenting_friend(self) -> None:
        RoutingConsent.objects.filter(scout=self.jimmy).update(routing_allowed=False)
        from core.errors import InvalidTransition

        with self.assertRaises(InvalidTransition):
            manual_pick(self.quest, self.jimmy, self.rayan)

    def test_other_requester_cannot_pick(self) -> None:
        self.client.force_login(self.jimmy)
        response = self.client.post(
            f"/api/quests/{self.quest.pk}/scout", {"scout_id": self.adarsh.pk}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 404)


class MessagingTests(TestCase):
    @override_settings(RESEND_API_KEY="", RESEND_FROM="")
    def test_not_configured_is_not_sent(self) -> None:
        self.assertEqual(send_email("a@b.co", "s", "t").reason, "not_configured")

    @override_settings(RESEND_API_KEY="k", RESEND_FROM="f@x.co")
    def test_provider_error_is_reported_not_raised(self) -> None:
        with mock.patch("core.messaging.httpx.post", side_effect=httpx.ConnectError("down")):
            self.assertEqual(send_email("a@b.co", "s", "t").reason, "network_error")
