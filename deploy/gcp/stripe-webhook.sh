#!/bin/bash
# Point the Stripe sandbox's webhooks at the deployed API and give the server the signing secret.
# Stripe shows a signing secret only once, when the endpoint is made, so an existing endpoint for this URL is
# replaced. The secret goes straight into /etc/oneaway/stripe.env on the VM; it is never printed or saved here.
# usage: deploy/gcp/stripe-webhook.sh   (ENV_FILE: the .env holding STRIPE_SECRET_KEY, a sk_test_ key)
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
R=${Z%-*}
VM=${VM:-oneaway}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
ENV_FILE=${ENV_FILE:-$ROOT/.env}
g() { gcloud --project "$P" --quiet "$@"; }

KEY=$(sed -n 's/^STRIPE_SECRET_KEY=//p' "$ENV_FILE" | tr -d "\"' ")
case $KEY in sk_test_*) ;; *) echo "STRIPE_SECRET_KEY in $ENV_FILE must be a test-mode key." >&2; exit 1 ;; esac
IP=$(g compute addresses describe "$VM-ip" --region "$R" --format="value(address)")
URL="https://api.${IP//./-}.sslip.io/webhooks/stripe"
stripe_api() { curl -fsS -u "$KEY:" "$@"; }

for id in $(stripe_api "https://api.stripe.com/v1/webhook_endpoints?limit=100" \
  | python3 -c 'import json,sys; u=sys.argv[1]; print(" ".join(e["id"] for e in json.load(sys.stdin)["data"] if e["url"]==u))' "$URL"); do
  stripe_api -X DELETE "https://api.stripe.com/v1/webhook_endpoints/$id" >/dev/null
done

# Platform events only: PaymentIntents and Transfers. Connected-account updates (account.updated) need a separate
# Connect endpoint with its own secret; the claim page reads the account back itself, so it is left out.
stripe_api https://api.stripe.com/v1/webhook_endpoints \
  -d url="$URL" -d description="OneAway deployed API ($VM)" \
  $(for e in payment_intent.created payment_intent.amount_capturable_updated payment_intent.payment_failed payment_intent.processing \
      payment_intent.requires_action payment_intent.succeeded payment_intent.canceled transfer.created transfer.reversed; do
      printf -- '-d enabled_events[]=%s ' "$e"; done) \
  | python3 -c 'import json,sys; print("STRIPE_WEBHOOK_SECRET=" + json.load(sys.stdin)["secret"])' \
  | g compute ssh "$VM" --zone "$Z" --command \
    "sudo install -o root -g oneaway -m 640 /dev/stdin /etc/oneaway/stripe.env && sudo systemctl restart oneaway-backend"
echo "Stripe sandbox now sends webhooks to $URL"
