#!/bin/bash
# Set up, or reset between runs, the judge demo on the deployed server (manage.py setup_judge_demo).
# The Requester is your account in the app; it must have signed in once. Adarsh's and Runbo's backup inboxes come from
# STAGE_SCOUT_EMAIL / STAGE_HELPER_EMAIL in .env when set. Runs with the service's own env files, printing none of them.
# usage: deploy/gcp/judge-reset.sh you@example.com     (or: make judge-demo-reset REQUESTER=you@example.com)
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
VM=${VM:-oneaway}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
ENV_FILE=${ENV_FILE:-$ROOT/.env}
requester=${1:-}
[ -n "$requester" ] || { echo "usage: $0 <the Requester's email, as signed in to the app>" >&2; exit 2; }
value() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tr -d "\"' " | head -1; }
args=(--requester-email "$requester")
scout=$(value STAGE_SCOUT_EMAIL || true); [ -n "$scout" ] && args+=(--scout-email "$scout")
helper=$(value STAGE_HELPER_EMAIL || true); [ -n "$helper" ] && args+=(--helper-email "$helper")
gcloud --project "$P" --quiet compute ssh "$VM" --zone "$Z" --command "sudo systemd-run --wait --pipe --collect -q \
  -p User=oneaway -p Group=oneaway -p WorkingDirectory=/opt/oneaway/app/backend \
  -p EnvironmentFile=/etc/oneaway/backend.env -p EnvironmentFile=/etc/oneaway/secret.env \
  -p EnvironmentFile=-/etc/oneaway/stripe.env -p EnvironmentFile=-/etc/oneaway/demo.env \
  /opt/oneaway/app/backend/.venv/bin/python manage.py setup_judge_demo $(printf '%q ' "${args[@]}")"
