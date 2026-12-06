from django.test import TestCase

from accounts.models import Friendship, RoutingConsent, User
from accounts.services import friend_invite_token
from contacts.models import Contact


class ApiTestCase(TestCase):
    def as_user(self, user: User):
        self.client.force_login(user)
        return self.client

    def setUp(self) -> None:
        self.rayan = User.objects.create(username="rayan", display_name="Rayan", email="rayan@example.com")
        self.adarsh = User.objects.create(username="adarsh", display_name="Adarsh", email="adarsh@example.com")
        self.stranger = User.objects.create(username="stranger", display_name="Stranger")


class InviteFlowTests(ApiTestCase):
    def test_preview_is_public_and_shows_no_contact_details(self) -> None:
        token = self.as_user(self.rayan).post("/api/invites/friend").json()["token"]
        self.client.logout()
        preview = self.client.get(f"/api/invites/friend/{token}").json()
        self.assertEqual(preview["inviter"]["display_name"], "Rayan")
        self.assertNotIn("email", preview["inviter"])

    def test_bad_token_404(self) -> None:
        response = self.client.get("/api/invites/friend/garbage:token")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["error"]["code"], "NOT_FOUND")

    def test_both_confirm_required(self) -> None:
        token = friend_invite_token(self.rayan)
        accepted = self.as_user(self.adarsh).post(f"/api/invites/friend/{token}/accept")
        self.assertEqual(accepted.status_code, 201)
        self.assertEqual(accepted.json()["status"], "PENDING")
        self.assertTrue(accepted.json()["i_confirmed"])

        rayan_view = self.as_user(self.rayan).get("/api/friends").json()[0]
        self.assertTrue(rayan_view["awaiting_my_confirmation"])
        confirmed = self.client.post(f"/api/friends/{rayan_view['id']}/confirm").json()
        self.assertEqual(confirmed["status"], "CONFIRMED")

    def test_forwarded_link_cannot_create_confirmed_friendship(self) -> None:
        token = friend_invite_token(self.rayan)
        self.as_user(self.stranger).post(f"/api/invites/friend/{token}/accept")
        friendship = Friendship.objects.get()
        self.assertEqual(friendship.status, Friendship.Status.PENDING)
        # The stranger can't confirm on Rayan's behalf by accepting again.
        self.client.post(f"/api/invites/friend/{token}/accept")
        friendship.refresh_from_db()
        self.assertEqual(friendship.status, Friendship.Status.PENDING)

    def test_cannot_accept_own_invite(self) -> None:
        token = friend_invite_token(self.rayan)
        response = self.as_user(self.rayan).post(f"/api/invites/friend/{token}/accept")
        self.assertEqual(response.status_code, 400)

    def test_removed_then_reinvited_needs_both_again(self) -> None:
        a, b = Friendship.ordered(self.rayan, self.adarsh)
        friendship = Friendship.objects.create(user_a=a, user_b=b, confirmed_by_a=True, confirmed_by_b=True)
        friendship.refresh_status()
        friendship.save()
        self.assertEqual(self.as_user(self.adarsh).delete(f"/api/friends/{friendship.pk}").status_code, 204)
        accepted = self.client.post(f"/api/invites/friend/{friend_invite_token(self.rayan)}/accept").json()
        self.assertEqual(accepted["status"], "PENDING")

    def test_other_peoples_friendships_are_404(self) -> None:
        a, b = Friendship.ordered(self.rayan, self.adarsh)
        friendship = Friendship.objects.create(user_a=a, user_b=b)
        self.assertEqual(self.as_user(self.stranger).post(f"/api/friends/{friendship.pk}/confirm").status_code, 404)


class ConsentTests(ApiTestCase):
    def befriend(self) -> None:
        a, b = Friendship.ordered(self.rayan, self.adarsh)
        Friendship.objects.create(user_a=a, user_b=b, confirmed_by_a=True, confirmed_by_b=True, status="CONFIRMED")

    def test_defaults_off_then_toggle_and_revoke(self) -> None:
        self.befriend()
        client = self.as_user(self.adarsh)
        listed = client.get("/api/consents").json()
        self.assertEqual(
            listed, [{"requester": listed[0]["requester"], "routing_allowed": False, "mention_allowed": False}]
        )
        url = f"/api/consents/{self.rayan.pk}"
        on = client.patch(url, {"routing_allowed": True}, content_type="application/json").json()
        self.assertTrue(on["routing_allowed"])
        self.assertFalse(on["mention_allowed"])
        client.patch(url, {"routing_allowed": False}, content_type="application/json")
        self.assertFalse(RoutingConsent.objects.get(scout=self.adarsh, requester=self.rayan).routing_allowed)

    def test_consent_only_for_confirmed_friends(self) -> None:
        response = self.as_user(self.adarsh).patch(
            f"/api/consents/{self.stranger.pk}", {"routing_allowed": True}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 403)

    def test_consent_can_be_set_after_saying_yes_but_routes_nothing_until_both_confirm(self) -> None:
        from contacts.models import Contact
        from quests.routing import eligible_scouts

        Contact.objects.create(owner=self.adarsh, source="MANUAL", display_name="Someone")
        token = friend_invite_token(self.rayan)
        scout = self.as_user(self.adarsh)
        scout.post(f"/api/invites/friend/{token}/accept")
        self.assertEqual([row["requester"]["id"] for row in scout.get("/api/consents").json()], [self.rayan.pk])
        on = scout.patch(f"/api/consents/{self.rayan.pk}", {"routing_allowed": True}, content_type="application/json")
        self.assertEqual(on.status_code, 200)
        self.assertEqual(eligible_scouts(self.rayan), [])  # one yes is not a friendship
        # The inviter has not said yes to anything: they cannot grant themselves the other side's consent.
        inviter = self.as_user(self.rayan)
        self.assertEqual(inviter.get("/api/consents").json(), [])
        denied = inviter.patch(
            f"/api/consents/{self.adarsh.pk}", {"routing_allowed": True}, content_type="application/json"
        )
        self.assertEqual(denied.status_code, 403)
        inviter.post(f"/api/friends/{Friendship.objects.get().pk}/confirm")
        self.assertEqual(eligible_scouts(self.rayan), [self.adarsh])

    def test_removing_a_friend_clears_consent_both_ways(self) -> None:
        self.befriend()
        RoutingConsent.objects.create(
            scout=self.adarsh, requester=self.rayan, routing_allowed=True, mention_allowed=True
        )
        RoutingConsent.objects.create(scout=self.rayan, requester=self.adarsh, routing_allowed=True)
        self.as_user(self.rayan).delete(f"/api/friends/{Friendship.objects.get().pk}")
        self.assertFalse(RoutingConsent.objects.exists())
        # Friends again later: consent starts off, it is not quietly back.
        token = friend_invite_token(self.rayan)
        self.as_user(self.adarsh).post(f"/api/invites/friend/{token}/accept")
        self.as_user(self.rayan).post(f"/api/friends/{Friendship.objects.get().pk}/confirm")
        row = self.as_user(self.adarsh).get("/api/consents").json()[0]
        self.assertEqual((row["routing_allowed"], row["mention_allowed"]), (False, False))

    def test_friends_list_shows_routing_flags_both_ways(self) -> None:
        self.befriend()
        RoutingConsent.objects.create(scout=self.adarsh, requester=self.rayan, routing_allowed=True)
        row = self.as_user(self.rayan).get("/api/friends").json()[0]
        self.assertTrue(row["they_allow_routing"])
        self.assertFalse(row["i_allow_routing"])


class MeTests(ApiTestCase):
    def test_turning_enrichment_off_deletes_cached_profiles(self) -> None:
        Contact.objects.create(owner=self.adarsh, source="MANUAL", display_name="X", public_profile={"summary": "s"})
        client = self.as_user(self.adarsh)
        self.assertTrue(
            client.patch("/api/me", {"enrichment_allowed": True}, content_type="application/json").json()[
                "enrichment_allowed"
            ]
        )
        client.patch("/api/me", {"enrichment_allowed": False}, content_type="application/json")
        self.assertIsNone(Contact.objects.get().public_profile)

    def test_email_is_read_only(self) -> None:
        self.as_user(self.rayan).patch("/api/me", {"email": "x@evil.com"}, content_type="application/json")
        self.rayan.refresh_from_db()
        self.assertEqual(self.rayan.email, "rayan@example.com")


class FriendshipConfirmationTests(ApiTestCase):
    """SID-119: a friendship exists only when both people confirm, however they get there."""

    def friendships(self) -> list[Friendship]:
        return list(Friendship.objects.all())

    def test_one_sided_friend_is_never_a_candidate_scout(self) -> None:
        from quests.routing import eligible_scouts

        self.as_user(self.adarsh).post(f"/api/invites/friend/{friend_invite_token(self.rayan)}/accept")
        RoutingConsent.objects.create(scout=self.adarsh, requester=self.rayan, routing_allowed=True)
        Contact.objects.create(owner=self.adarsh, source="MANUAL", display_name="Runbo", title="CEO")
        self.assertEqual(self.friendships()[0].status, Friendship.Status.PENDING)
        self.assertEqual(eligible_scouts(self.rayan), [])

    def test_confirming_twice_is_a_no_op(self) -> None:
        self.as_user(self.adarsh).post(f"/api/invites/friend/{friend_invite_token(self.rayan)}/accept")
        friendship_id = self.friendships()[0].pk
        first = self.as_user(self.rayan).post(f"/api/friends/{friendship_id}/confirm")
        again = self.client.post(f"/api/friends/{friendship_id}/confirm")
        self.assertEqual((first.status_code, again.status_code), (200, 200))
        self.assertEqual(again.json()["status"], "CONFIRMED")
        self.assertEqual(len(self.friendships()), 1)

    def test_crossing_invites_make_one_friendship_confirmed_by_both(self) -> None:
        rayans, adarshs = friend_invite_token(self.rayan), friend_invite_token(self.adarsh)
        self.as_user(self.adarsh).post(f"/api/invites/friend/{rayans}/accept")
        self.as_user(self.rayan).post(f"/api/invites/friend/{adarshs}/accept")
        friendships = self.friendships()
        self.assertEqual(len(friendships), 1)
        self.assertEqual(friendships[0].status, Friendship.Status.CONFIRMED)
