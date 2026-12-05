from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from accounts.models import Friendship, RoutingConsent, User


@admin.register(User)
class OneAwayUserAdmin(UserAdmin):
    fieldsets = UserAdmin.fieldsets + (
        (
            "OneAway",
            {"fields": ("supabase_sub", "display_name", "photo_url", "enrichment_allowed", "stripe_account_id")},
        ),
    )
    list_display = ("username", "display_name", "email", "supabase_sub", "enrichment_allowed")


@admin.register(Friendship)
class FriendshipAdmin(admin.ModelAdmin):
    list_display = ("user_a", "user_b", "status", "confirmed_by_a", "confirmed_by_b", "created_at")
    list_filter = ("status",)


@admin.register(RoutingConsent)
class RoutingConsentAdmin(admin.ModelAdmin):
    list_display = ("scout", "requester", "routing_allowed", "mention_allowed", "updated_at")
