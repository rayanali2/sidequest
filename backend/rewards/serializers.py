"""Response shapes for money surfaces (Stripe test mode). Every one carries the test-mode label."""

from rest_framework import serializers

from rewards.models import LedgerEntry


class ShareSerializer(serializers.Serializer):
    """One person's share after completion: allocated, sent, unclaimed, retrying, reversed or not paid."""

    role = serializers.ChoiceField(choices=LedgerEntry.Role.choices)
    amount_cents = serializers.IntegerField()
    currency = serializers.CharField()
    simulated = serializers.BooleanField(help_text="Always true: Stripe test mode, never real money")
    status = serializers.ChoiceField(choices=LedgerEntry.Status.choices)
    transfer_id = serializers.CharField(allow_null=True, help_text="Stripe test-mode Transfer id once sent")
    label = serializers.CharField(help_text='e.g. "Helper share: $16.00 CAD · unclaimed · Stripe test mode"')


class PayoutStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(
        choices=["NONE", "PENDING", "READY"], help_text="No account / onboarding not finished / can receive"
    )
    onboarding_url = serializers.URLField(
        allow_null=True, help_text="Stripe-hosted onboarding (test mode): open it in the browser; single use"
    )
    test_mode = serializers.BooleanField()
    label = serializers.CharField()


class ClaimSerializer(serializers.Serializer):
    share = ShareSerializer()
    account = PayoutStatusSerializer()
    can_claim = serializers.BooleanField(help_text="Show the 'Claim your reward' button")
