from rest_framework import serializers

from quests.event_types import EventType
from quests.models import Event, Quest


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
