from django.contrib import admin

from contacts.models import Contact, Suppression


@admin.register(Contact)
class ContactAdmin(admin.ModelAdmin):
    list_display = ("display_name", "owner", "source", "title", "company", "enriched_at")
    list_filter = ("source",)
    search_fields = ("display_name", "company", "title")


@admin.register(Suppression)
class SuppressionAdmin(admin.ModelAdmin):
    list_display = ("contact_hash", "opted_out_at")
