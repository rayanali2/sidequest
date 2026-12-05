from django.contrib import admin
from django.urls import include, path

from rewards.webhooks import stripe_webhook

urlpatterns = [
    path("admin/", admin.site.urls),
    path("webhooks/stripe", stripe_webhook, name="stripe-webhook"),
    path("api/", include("core.urls")),
    path("api/", include("quests.urls")),
    path("api/", include("accounts.urls")),
    path("api/", include("contacts.urls")),
]

handler404 = "core.errors.json_404"
handler500 = "core.errors.json_500"
