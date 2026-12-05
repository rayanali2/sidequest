from drf_spectacular.utils import extend_schema_field, inline_serializer
from rest_framework import serializers

from quests.event_types import EventType
from quests.models import Event, Quest, Route
from rewards.serializers import ShareSerializer


class QuestEventSerializer(serializers.ModelSerializer):
    """One timeline event, as sent over SSE and the polling fallback (SID-39).

    Sanitized at write time (quests.events.record_event): no emails, phones or contact lists.
    `id` is monotonic; use it as SSE Last-Event-ID / polling `after`.
    """

    quest = serializers.UUIDField(source="quest_id", allow_null=True, read_only=True)
    type = serializers.ChoiceField(choices=EventType.choices)
    data = serializers.DictField(help_text="Sanitized structured detail, e.g. {'from': 'SCOUTING', 'to': 'VOUCHED'}")

    class Meta:
        model = Event
        fields = ["id", "timestamp", "quest", "actor", "actor_kind", "type", "reference", "summary", "data"]
        read_only_fields = fields


class QuestEventPage(serializers.Serializer):
    events = QuestEventSerializer(many=True)
    last_id = serializers.IntegerField(help_text="Pass back as `after` to get only newer events")
    quest_status = serializers.ChoiceField(choices=Quest.Status.choices)
    done = serializers.BooleanField(help_text="Quest is in a final state; no more events will come")


class SplitSerializer(serializers.Serializer):
    total_cents = serializers.IntegerField()
    helper_cents = serializers.IntegerField()
    scout_cents = serializers.IntegerField()
    currency = serializers.CharField()
    helper_share_pct = serializers.IntegerField()
    simulated = serializers.BooleanField(help_text="Always true: Stripe test mode, never real money")


class PaymentSerializer(serializers.Serializer):
    """Stripe test-mode payment state for a cash quest (SID-137/138). Separate from quest status."""

    required = serializers.BooleanField(
        help_text="A card hold is needed before dispatch (cash quest, Stripe on). False: skip the card step"
    )
    status = serializers.ChoiceField(choices=Quest.PaymentStatus.choices)
    test_mode = serializers.BooleanField(help_text="Always true: Stripe test mode, never real money")
    amount_cents = serializers.IntegerField()
    currency = serializers.CharField()
    intent_id = serializers.CharField(allow_null=True, help_text="Stripe test-mode PaymentIntent id, for the receipt")
    error = serializers.CharField(allow_null=True, help_text="Why the last card was declined")
    message = serializers.CharField(help_text="One line for the Requester's screen")
    label = serializers.CharField()
    shares = ShareSerializer(many=True, help_text="After completion: each share and whether it was sent")


class RequesterPaymentSerializer(PaymentSerializer):
    client_secret = serializers.CharField(
        allow_null=True,
        help_text="For PaymentSheet (iOS) / Payment Element (web) while the card is still needed; null otherwise",
    )
    publishable_key = serializers.CharField(allow_null=True, help_text="pk_test_... (public by design)")


class PaymentRequestSerializer(serializers.Serializer):
    test_card = serializers.RegexField(
        r"^pm_card_[A-Za-z0-9_]+$",
        required=False,
        help_text="Confirm on the server with a Stripe test PaymentMethod (pm_card_visa, pm_card_bypassPending, "
        "pm_card_chargeDeclined). Leave out to confirm on the device with the client secret",
    )


class QuestCreateSerializer(serializers.Serializer):
    """The one-button form (§3B). Amounts are integer cents; the client converts dollars once."""

    ask = serializers.CharField(max_length=1000)
    criteria = serializers.CharField(
        required=False, allow_blank=True, max_length=1000, help_text="Helper qualifications"
    )
    success_condition = serializers.CharField(required=False, allow_blank=True, max_length=500)
    mode = serializers.ChoiceField(choices=Quest.Mode.choices, default=Quest.Mode.IRL)
    location = serializers.CharField(required=False, allow_blank=True, max_length=200)
    call_link = serializers.URLField(required=False, allow_blank=True)
    window_start = serializers.DateTimeField(required=False, allow_null=True)
    window_end = serializers.DateTimeField(required=False, allow_null=True)
    duration_minutes = serializers.IntegerField(min_value=1, max_value=240, default=5)
    reward_type = serializers.ChoiceField(choices=Quest.RewardType.choices, default=Quest.RewardType.FREE)
    perk = serializers.CharField(required=False, allow_blank=True, max_length=200)
    reward_cents = serializers.IntegerField(min_value=0, max_value=100_000, default=0)
    currency = serializers.RegexField(r"^[A-Za-z]{3}$", default="CAD")
    idempotency_key = serializers.CharField(required=False, allow_blank=True, max_length=64)
    stand_in_enabled = serializers.BooleanField(
        required=False,
        allow_null=True,
        default=None,
        help_text="AI stand-ins answer if a Scout/Helper times out. Only possible when the server runs with "
        "STAND_IN_MODE=demo (then on unless you send false); always off otherwise.",
    )

    def validate(self, data: dict) -> dict:
        from django.utils import timezone

        errors: dict[str, list[str]] = {}
        reward_type = data["reward_type"]
        if reward_type == Quest.RewardType.CASH and data["reward_cents"] <= 0:
            errors["reward_cents"] = ["A cash reward needs an amount."]
        if reward_type != Quest.RewardType.CASH and data["reward_cents"]:
            errors["reward_cents"] = ["Only cash rewards have an amount."]
        if reward_type == Quest.RewardType.PERK and not data.get("perk"):
            errors["perk"] = ["Describe the perk."]
        if data["mode"] == Quest.Mode.REMOTE:
            link = data.get("call_link") or ""
            if not link.startswith("https://"):
                errors["call_link"] = ["Add the call link (an https Meet, Zoom or similar link)."]
            if "duration_minutes" not in self.initial_data:
                data["duration_minutes"] = 10
            elif not 5 <= data["duration_minutes"] <= 10:
                errors["duration_minutes"] = ["Remote calls are 5 to 10 minutes."]
        start, end = data.get("window_start"), data.get("window_end")
        if start and end and end <= start:
            errors["window_end"] = ["The time window must end after it starts."]
        if end and end <= timezone.now():
            errors["window_end"] = ["The time window has already passed."]
        if errors:
            raise serializers.ValidationError(errors)
        data["currency"] = data["currency"].upper()
        from django.conf import settings

        wanted = data.get("stand_in_enabled")
        data["stand_in_enabled"] = settings.STAND_IN_DEMO and wanted is not False
        return data


class MeetupSerializer(serializers.Serializer):
    helper = serializers.DictField(help_text="{display_name}")
    brief = serializers.DictField(allow_null=True, help_text="{brief, landmark, time, source}")
    checked_in_at = serializers.DateTimeField(allow_null=True)
    requester_confirmed = serializers.BooleanField()
    helper_confirmed = serializers.BooleanField()


class ReceiptPersonSerializer(serializers.Serializer):
    display_name = serializers.CharField()
    by_stand_in = serializers.BooleanField(help_text='An AI stand-in answered this step: show the "AI stand-in" badge')
    stand_in_answered_first = serializers.BooleanField(
        help_text="A stand-in answered first, then the person answered themselves"
    )


class ReceiptHelperSerializer(ReceiptPersonSerializer):
    accepted = serializers.BooleanField(help_text="False while they've been asked but haven't answered")
    title = serializers.CharField(allow_null=True)
    company = serializers.CharField(allow_null=True)
    choice = serializers.ChoiceField(choices=Route.HelperChoice.choices, allow_null=True)
    choice_label = serializers.CharField(allow_null=True, help_text="Who chose this Helper, in words")


class ReceiptPathSerializer(serializers.Serializer):
    requester = serializers.DictField(help_text="{display_name}")
    scout = ReceiptPersonSerializer(allow_null=True)
    helper = ReceiptHelperSerializer(allow_null=True, help_text="From the Scout's vouch on; see `accepted`")
    reroutes = serializers.IntegerField(help_text="Scouts tried before this one")
    note = serializers.CharField(allow_null=True, help_text='e.g. "After 1 reroute."')


class ReceiptOutcomeSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Quest.Status.choices)
    label = serializers.CharField(help_text="Completed / Cancelled / Expired / In progress")
    ended_at = serializers.DateTimeField(allow_null=True)
    seconds_to_end = serializers.IntegerField(allow_null=True, help_text="From the ask to the final step")


class ReceiptEvidenceSerializer(serializers.Serializer):
    checked_in_at = serializers.DateTimeField(allow_null=True)
    checkin_method = serializers.CharField(allow_null=True, help_text="PIN or QR")
    requester_confirmed_at = serializers.DateTimeField(allow_null=True)
    helper_confirmed_at = serializers.DateTimeField(allow_null=True)
    requester_note = serializers.CharField(allow_null=True)
    helper_note = serializers.CharField(allow_null=True)


class ReceiptRewardSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=Quest.RewardType.choices)
    label = serializers.CharField(help_text='"Free", the perk, or e.g. "$20.00 CAD · Stripe test mode"')
    simulated = serializers.BooleanField(help_text="Always true: Stripe test mode at most, never real money")
    total_cents = serializers.IntegerField()
    currency = serializers.CharField()
    allocated = serializers.BooleanField(help_text="The split was written (only after completion)")
    shares = ShareSerializer(many=True)
    message = serializers.CharField(help_text="One honest line about the money, whatever the outcome")


class ReceiptSerializer(serializers.Serializer):
    """The last screen (SID-101): the real path, the evidence, the outcome and the split."""

    quest_id = serializers.UUIDField()
    ask = serializers.CharField()
    mode = serializers.ChoiceField(choices=Quest.Mode.choices)
    outcome = ReceiptOutcomeSerializer()
    path = ReceiptPathSerializer()
    vouch = inline_serializer(
        name="ReceiptVouch",
        fields={"text": serializers.CharField(), "by_stand_in": serializers.BooleanField()},
        allow_null=True,
    )
    evidence = ReceiptEvidenceSerializer()
    reward = ReceiptRewardSerializer()
    stand_in_used = serializers.BooleanField()
    summary = inline_serializer(
        name="ReceiptSummary",
        fields={"text": serializers.CharField(), "source": serializers.ChoiceField(choices=["ai", "template"])},
    )


class DeadlineSerializer(serializers.Serializer):
    step = serializers.ChoiceField(
        choices=["SCOUT", "HELPER", "CHECKIN", "NO_SHOW"],
        help_text="NO_SHOW: the quest expires at due_at unless someone checks in",
    )
    due_at = serializers.DateTimeField()


class QuestSerializer(serializers.ModelSerializer):
    """What the Requester sees. Never includes routes, contacts or anyone's email/phone."""

    split = serializers.SerializerMethodField()
    structured = serializers.SerializerMethodField()
    viewer_token = serializers.SerializerMethodField(help_text="Signed token for the live timeline (?token=)")
    meetup = serializers.SerializerMethodField(
        help_text="Once a Helper accepts: their name (never contact details), the brief, check-in and confirmations"
    )
    deadline = serializers.SerializerMethodField(
        help_text="The step being waited on and when it times out ({step, due_at}), for a countdown"
    )
    payment = serializers.SerializerMethodField(help_text="Stripe test-mode card hold, charge or release")

    class Meta:
        model = Quest
        fields = [
            "id", "ask", "criteria", "success_condition", "mode", "location", "call_link", "window_start",
            "window_end", "duration_minutes", "reward_type", "perk", "reward_cents", "currency", "helper_share_pct",
            "status", "payment_status", "payment", "split", "structured", "meetup", "deadline", "stand_in_enabled",
            "viewer_token", "created_at",
        ]  # fmt: skip
        read_only_fields = fields

    def get_split(self, quest: Quest) -> SplitSerializer:
        from rewards.split import split_reward

        return split_reward(quest.reward_cents, quest.currency, quest.helper_share_pct).as_dict()

    def get_structured(self, quest: Quest) -> dict:
        data = quest.structured or {}
        return {key: data.get(key) for key in ("structured_ask", "qualifications", "tags")}

    @extend_schema_field(MeetupSerializer(allow_null=True))
    def get_meetup(self, quest: Quest) -> dict | None:
        from quests.checkin import requester_view

        return requester_view(quest)

    @extend_schema_field(DeadlineSerializer(allow_null=True))
    def get_deadline(self, quest: Quest) -> dict | None:
        from quests.deadlines import current

        return current(quest)

    @extend_schema_field(PaymentSerializer)
    def get_payment(self, quest: Quest) -> dict:
        from rewards.payments import view

        return view(quest)

    def get_viewer_token(self, quest: Quest) -> str:
        from quests.access import viewer_token

        return viewer_token(quest)


class ManualScoutPickSerializer(serializers.Serializer):
    scout_id = serializers.IntegerField()


class ScoutDispatchSerializer(serializers.Serializer):
    route_id = serializers.UUIDField()
    scout = serializers.DictField(help_text="{id, display_name}")
    scout_link = serializers.URLField(help_text="Copy link for the Scout (always available, even if email failed)")


class ConfirmRequest(serializers.Serializer):
    done = serializers.BooleanField(default=True, help_text="Did the favor actually happen? false = not yet")
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=280, help_text="Optional; emails and phone numbers are removed"
    )


class ConfirmResult(serializers.Serializer):
    status = serializers.ChoiceField(choices=Quest.Status.choices)
    requester_confirmed = serializers.BooleanField()
    helper_confirmed = serializers.BooleanField()
