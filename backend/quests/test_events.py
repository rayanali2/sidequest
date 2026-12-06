from django.test import TestCase

from quests.events import REDACTED, event_recorded, record_event, sanitize_data, sanitize_text
from quests.models import Event


class SanitizeTests(TestCase):
    def test_emails_and_phones_redacted(self) -> None:
        text = sanitize_text("Ping runbo@example.com or (416) 555-0100 / +1 416 555 0100")
        self.assertNotIn("example.com", text)
        self.assertNotIn("555", text)
        self.assertEqual(text.count(REDACTED), 3)

    def test_dates_and_amounts_survive(self) -> None:
        text = "Met on 2026-12-05 at 14:30, $16.00 to the Helper, 1600 cents"
        self.assertEqual(sanitize_text(text), text)

    def test_data_drops_blocked_keys_and_redacts_nested_strings(self) -> None:
        data = sanitize_data(
            {"email": "a@b.co", "contacts": [1, 2], "note": "call 416-555-0100", "nested": [{"phone": "x", "ok": 1}]}
        )
        self.assertEqual(data, {"note": f"call {REDACTED}", "nested": [{"ok": 1}]})


class RecordEventTests(TestCase):
    def test_record_sanitizes_and_announces_after_commit(self) -> None:
        received: list[Event] = []

        def listener(sender, event, **kwargs):
            received.append(event)

        event_recorded.connect(listener)
        self.addCleanup(event_recorded.disconnect, listener)

        with self.captureOnCommitCallbacks(execute=True):
            event = record_event(
                type="scout_picked",
                actor="QuestMaster",
                actor_kind=Event.ActorKind.AI,
                summary="Picked Adarsh; reach him at adarsh@example.com",
                data={"phone": "+14165550100", "reason": "knows founders"},
            )
            self.assertEqual(received, [])  # nothing announced before commit

        self.assertEqual(received, [event])
        stored = Event.objects.get(pk=event.pk)
        self.assertNotIn("example.com", stored.summary)
        self.assertEqual(stored.data, {"reason": "knows founders"})

    def test_unknown_type_rejected(self) -> None:
        with self.assertRaises(ValueError):
            record_event(type="quest_teleported", actor_kind="SYSTEM")

    def test_summary_truncated(self) -> None:
        event = record_event(type="ai_call", actor_kind="SYSTEM", summary="x" * 900)
        self.assertEqual(len(event.summary), 500)
