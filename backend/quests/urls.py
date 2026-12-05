from django.urls import path

from quests import views

urlpatterns = [
    path("quests", views.quests, name="quests"),
    path("quests/split-preview", views.split_preview, name="split-preview"),
    path("quests/<uuid:quest_id>", views.quest_detail, name="quest-detail"),
    path("quests/<uuid:quest_id>/events", views.quest_events, name="quest-events"),
    path("quests/<uuid:quest_id>/events/stream", views.quest_event_stream, name="quest-event-stream"),
    path("metrics", views.metrics, name="metrics"),
]
