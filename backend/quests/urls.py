from django.urls import path

from quests import views

urlpatterns = [
    path("quests", views.quests, name="quests"),
    path("quests/split-preview", views.split_preview, name="split-preview"),
    path("quests/<uuid:quest_id>", views.quest_detail, name="quest-detail"),
    path("quests/<uuid:quest_id>/run", views.quest_run, name="quest-run"),
    path("quests/<uuid:quest_id>/scouts", views.quest_eligible_scouts, name="quest-eligible-scouts"),
    path("quests/<uuid:quest_id>/scout", views.quest_pick_scout, name="quest-pick-scout"),
    path("quests/<uuid:quest_id>/events", views.quest_events, name="quest-events"),
    path("quests/<uuid:quest_id>/events/stream", views.quest_event_stream, name="quest-event-stream"),
    path("metrics", views.metrics, name="metrics"),
]
