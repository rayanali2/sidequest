from django.contrib import admin

from quests.models import Completion, Event, Invite, Quest, Route


@admin.register(Quest)
class QuestAdmin(admin.ModelAdmin):
    list_display = ("ask", "requester", "status", "reward_type", "reward_cents", "currency", "created_at")
    list_filter = ("status", "mode", "reward_type")


@admin.register(Route)
class RouteAdmin(admin.ModelAdmin):
    list_display = ("quest", "scout", "position", "status", "actor", "helper_choice")
    list_filter = ("status", "actor")


@admin.register(Invite)
class InviteAdmin(admin.ModelAdmin):
    list_display = ("route", "role", "channel", "expires_at", "redeemed_at")
    exclude = ("token_hash",)


@admin.register(Completion)
class CompletionAdmin(admin.ModelAdmin):
    list_display = ("quest", "checked_in_at", "requester_confirmed_at", "helper_confirmed_at", "pin_attempts")
    exclude = ("checkin_token_hash", "pin_hash")


@admin.register(Event)
class EventAdmin(admin.ModelAdmin):
    """Read-only: events are append-only."""

    list_display = ("id", "timestamp", "quest", "type", "actor_kind", "actor", "summary")
    list_filter = ("actor_kind", "type")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
