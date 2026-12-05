from rest_framework import serializers

from contacts.models import Contact


class ContactSerializer(serializers.ModelSerializer):
    """A Scout's own contact, shown only to that Scout (never to Requesters)."""

    class Meta:
        model = Contact
        fields = [
            "id",
            "display_name",
            "email",
            "phone",
            "title",
            "company",
            "profile_url",
            "tags",
            "source",
            "provenance",
            "public_profile",
            "enriched_at",
        ]
        # The cached public work profile and its sources: shown to the Scout who owns the contact only.
        read_only_fields = ["id", "source", "provenance", "public_profile", "enriched_at"]


class ContactCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    email = serializers.CharField(required=False, allow_blank=True)
    phone = serializers.CharField(required=False, allow_blank=True)
    title = serializers.CharField(required=False, allow_blank=True, max_length=200)
    company = serializers.CharField(required=False, allow_blank=True, max_length=200)
    profile_url = serializers.CharField(required=False, allow_blank=True, max_length=200)
    tags = serializers.ListField(child=serializers.CharField(max_length=40), required=False, max_length=20)


class ImportResultSerializer(serializers.Serializer):
    created = serializers.IntegerField()
    updated = serializers.IntegerField()
    unchanged = serializers.IntegerField()
    errors = serializers.ListField(child=serializers.DictField(), help_text="Per-row problems: {row, error}")


class ContactSummarySerializer(serializers.Serializer):
    total = serializers.IntegerField()
    by_source = serializers.DictField(child=serializers.IntegerField())
    enriched = serializers.IntegerField()


class FileUploadSerializer(serializers.Serializer):
    file = serializers.FileField()


class GoogleImportSerializer(serializers.Serializer):
    provider_token = serializers.CharField(
        help_text="Google provider token from Supabase sign-in; used once, never stored"
    )
