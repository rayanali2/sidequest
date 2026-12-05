from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("core.urls")),
    path("api/", include("quests.urls")),
    path("api/", include("accounts.urls")),
    path("api/", include("contacts.urls")),
]

handler404 = "core.errors.json_404"
handler500 = "core.errors.json_500"
