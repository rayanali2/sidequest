from rest_framework import serializers

from accounts.models import Friendship, RoutingConsent, User
from accounts.services import consent_for, other, side
from contacts.identity import normalize_phone


class PublicUserSerializer(serializers.ModelSerializer):
    """What other people may see about a user: never email or phone."""

    class Meta:
        model = User
        fields = ["id", "display_name", "photo_url"]
        read_only_fields = fields


class MeSerializer(serializers.ModelSerializer):
    has_payout_account = serializers.SerializerMethodField(
        help_text="A Stripe test-mode account ready to receive Scout shares (see /api/me/payouts)"
    )

    class Meta:
        model = User
        fields = ["id", "display_name", "email", "phone", "photo_url", "enrichment_allowed", "has_payout_account"]
        read_only_fields = ["id", "email", "has_payout_account"]
        extra_kwargs = {"phone": {"help_text": "Optional. Your Scout links are texted here when possible"}}

    def validate_phone(self, value: str) -> str:
        if not value.strip():
            return ""
        normalized = normalize_phone(value)
        if not normalized:
            raise serializers.ValidationError("Enter a valid phone number, with the country code if outside Canada.")
        return normalized

    def get_has_payout_account(self, user: User) -> bool:
        from rewards.payouts import account_for_user

        account = account_for_user(user)
        return bool(account and account.transfers_ready)


class FriendInviteSerializer(serializers.Serializer):
    token = serializers.CharField()
    url = serializers.URLField()


class InvitePreviewSerializer(serializers.Serializer):
    inviter = PublicUserSerializer()


class FriendshipSerializer(serializers.ModelSerializer):
    """A friendship from the point of view of the signed-in user."""

    friend = serializers.SerializerMethodField()
    i_confirmed = serializers.SerializerMethodField()
    they_confirmed = serializers.SerializerMethodField()
    awaiting_my_confirmation = serializers.SerializerMethodField()
    they_allow_routing = serializers.SerializerMethodField(help_text="Friend lets you find people in their contacts")
    i_allow_routing = serializers.SerializerMethodField(help_text="You let the friend find people in your contacts")

    class Meta:
        model = Friendship
        fields = [
            "id",
            "status",
            "friend",
            "i_confirmed",
            "they_confirmed",
            "awaiting_my_confirmation",
            "they_allow_routing",
            "i_allow_routing",
        ]

    @property
    def me(self) -> User:
        return self.context["request"].user

    def get_friend(self, friendship: Friendship) -> dict:
        return PublicUserSerializer(other(friendship, self.me)).data

    def get_i_confirmed(self, friendship: Friendship) -> bool:
        return getattr(friendship, f"confirmed_by_{side(friendship, self.me)}")

    def get_they_confirmed(self, friendship: Friendship) -> bool:
        return getattr(friendship, f"confirmed_by_{'b' if side(friendship, self.me) == 'a' else 'a'}")

    def get_awaiting_my_confirmation(self, friendship: Friendship) -> bool:
        return self.get_they_confirmed(friendship) and not self.get_i_confirmed(friendship)

    def get_they_allow_routing(self, friendship: Friendship) -> bool:
        return consent_for(other(friendship, self.me), self.me).routing_allowed

    def get_i_allow_routing(self, friendship: Friendship) -> bool:
        return consent_for(self.me, other(friendship, self.me)).routing_allowed


class ConsentSerializer(serializers.ModelSerializer):
    requester = PublicUserSerializer(read_only=True)

    class Meta:
        model = RoutingConsent
        fields = ["requester", "routing_allowed", "mention_allowed"]


class ConsentUpdateSerializer(serializers.Serializer):
    routing_allowed = serializers.BooleanField(required=False)
    mention_allowed = serializers.BooleanField(required=False)
