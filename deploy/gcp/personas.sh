#!/bin/bash
# The deployed server as a hackathon demo: the seeded test personas (demo_rayan, Adarsh, Runbo) can sign in with
# X-Dev-User (PERSONA_SIGNIN; real accounts are unaffected), and the seed is (re)made with Adarsh's and Runbo's
# emails pointing at real inboxes, STAGE_SCOUT_EMAIL / STAGE_HELPER_EMAIL from .env, so their invites arrive for real.
#   deploy/gcp/personas.sh on      switch on and seed fresh (also the reset between runs)
#   deploy/gcp/personas.sh off     switch off (the seeded rows stay, unusable without the switch)
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
VM=${VM:-oneaway}
HERE=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=${ENV_FILE:-$HERE/../../.env}
case ${1:-} in
  off) "$HERE/demo-env.sh" PERSONA_SIGNIN; echo "Persona sign-in on the server: off"; exit 0 ;;
  on) ;;
  *) echo "usage: $0 on|off" >&2; exit 2 ;;
esac
value() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tr -d "\"' " | head -1; }
args=(--reset)
scout=$(value STAGE_SCOUT_EMAIL || true); [ -n "$scout" ] && args+=(--scout-email "$scout")
helper=$(value STAGE_HELPER_EMAIL || true); [ -n "$helper" ] && args+=(--helper-email "$helper")
"$HERE/demo-env.sh" PERSONA_SIGNIN true
gcloud --project "$P" --quiet compute ssh "$VM" --zone "$Z" --command "sudo systemd-run --wait --pipe --collect -q \
  -p User=oneaway -p Group=oneaway -p WorkingDirectory=/opt/oneaway/app/backend \
  -p EnvironmentFile=/etc/oneaway/backend.env -p EnvironmentFile=/etc/oneaway/secret.env \
  -p EnvironmentFile=-/etc/oneaway/stripe.env -p EnvironmentFile=-/etc/oneaway/demo.env \
  /opt/oneaway/app/backend/.venv/bin/python manage.py seed_demo $(printf '%q ' "${args[@]}")"
echo "Persona sign-in on the server: on (demo_rayan, demo_adarsh, demo_jimmy), seeded fresh"
