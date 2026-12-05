from django.urls import path

from accounts import views

urlpatterns = [
    path("me", views.me, name="me"),
    path("me/payouts", views.me_payouts, name="me-payouts"),
    path("invites/friend", views.create_friend_invite, name="friend-invite"),
    path("invites/friend/<str:token>", views.friend_invite_preview, name="friend-invite-preview"),
    path("invites/friend/<str:token>/accept", views.accept_friend_invite, name="friend-invite-accept"),
    path("friends", views.friends, name="friends"),
    path("friends/<int:friendship_id>/confirm", views.confirm_friend, name="friend-confirm"),
    path("friends/<int:friendship_id>", views.remove_friend, name="friend-remove"),
    path("consents", views.consents, name="consents"),
    path("consents/<int:requester_id>", views.update_consent, name="consent-update"),
]
