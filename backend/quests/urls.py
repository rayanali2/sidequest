from django.urls import path

from quests import helper_views, scout_views, views

urlpatterns = [
    path("quests", views.quests, name="quests"),
    path("quests/split-preview", views.split_preview, name="split-preview"),
    path("quests/<uuid:quest_id>", views.quest_detail, name="quest-detail"),
    path("quests/<uuid:quest_id>/run", views.quest_run, name="quest-run"),
    path("quests/<uuid:quest_id>/payment", views.quest_payment, name="quest-payment"),
    path("quests/<uuid:quest_id>/checkin-code", views.quest_checkin_code, name="quest-checkin-code"),
    path("quests/<uuid:quest_id>/confirm", views.quest_confirm, name="quest-confirm"),
    path("quests/<uuid:quest_id>/cancel", views.quest_cancel, name="quest-cancel"),
    path("quests/<uuid:quest_id>/reschedule", views.quest_reschedule, name="quest-reschedule"),
    path("quests/<uuid:quest_id>/scout-link", views.quest_scout_link, name="quest-scout-link"),
    path("quests/<uuid:quest_id>/scouts", views.quest_eligible_scouts, name="quest-eligible-scouts"),
    path("quests/<uuid:quest_id>/scout", views.quest_pick_scout, name="quest-pick-scout"),
    path("quests/<uuid:quest_id>/events", views.quest_events, name="quest-events"),
    path("quests/<uuid:quest_id>/events/stream", views.quest_event_stream, name="quest-event-stream"),
    path("metrics", views.metrics, name="metrics"),
    path("scout/<str:token>", scout_views.scout_card, name="scout-card"),
    path("scout/<str:token>/contacts", scout_views.scout_contacts, name="scout-contacts"),
    path("scout/<str:token>/vouch", scout_views.scout_vouch, name="scout-vouch"),
    path("scout/<str:token>/forward", scout_views.scout_forward, name="scout-forward"),
    path("scout/<str:token>/decline", scout_views.scout_decline, name="scout-decline"),
    path("helper/<str:token>", helper_views.helper_card, name="helper-card"),
    path("helper/<str:token>/accept", helper_views.helper_accept, name="helper-accept"),
    path("helper/<str:token>/decline", helper_views.helper_decline, name="helper-decline"),
    path("helper/<str:token>/opt-out", helper_views.helper_opt_out, name="helper-opt-out"),
    path("helper/<str:token>/checkin", helper_views.helper_checkin, name="helper-checkin"),
    path("helper/<str:token>/confirm", helper_views.helper_confirm, name="helper-confirm"),
    path("helper/<str:token>/claim", helper_views.helper_claim, name="helper-claim"),
    path("checkin/<str:code>", helper_views.checkin_code, name="checkin-code"),
]
