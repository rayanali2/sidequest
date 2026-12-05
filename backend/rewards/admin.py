from django.contrib import admin

from rewards.models import LedgerEntry


@admin.register(LedgerEntry)
class LedgerEntryAdmin(admin.ModelAdmin):
    list_display = ("quest", "recipient_role", "amount_cents", "currency", "status", "simulated", "stripe_transfer_id")
    list_filter = ("status", "recipient_role")

    def has_delete_permission(self, request, obj=None):
        return False
