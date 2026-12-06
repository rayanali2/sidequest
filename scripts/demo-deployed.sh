#!/bin/bash
# The demo on the deployed server, in one command: Rayan in the iOS app (simulator, signed in as demo_rayan, no
# test-mode wording), and real emails with public links, so Adarsh's and Runbo's invites open on any phone.
#
#   make demo-deployed            (SIM="iPhone 17e"; run it again between runs for a fresh seed)
#
# 1. The server: persona sign-in on, demo people seeded fresh, Adarsh's and Runbo's emails pointed at
#    STAGE_SCOUT_EMAIL / STAGE_HELPER_EMAIL from .env (deploy/gcp/personas.sh on).
# 2. This Mac: the app built against the deployed API and opened in the simulator as demo_rayan.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
api="${DEMO_API_ORIGIN:-https://api.34-122-232-9.sslip.io}"
web="${DEMO_WEB_ORIGIN:-https://34-122-232-9.sslip.io}"
sim="${SIM:-iPhone 17e}"
value() { [ -f "$root/.env" ] && sed -n "s/^$1=//p" "$root/.env" | tr -d "\"' " | head -1; }

"$root/deploy/gcp/personas.sh" on
IOS_AUTH_MODE=local TEST_MODE_LABELS=off "$root/scripts/ios-run.sh" "$api" "$sim"

scout=$(value STAGE_SCOUT_EMAIL || true)
helper=$(value STAGE_HELPER_EMAIL || true)
cat <<TEXT

OneAway on the deployed server ($web), real email
  Rayan (Requester)  the app on the $sim simulator, signed in as demo_rayan
  Adarsh (Scout)     his email goes to ${scout:-adarsh.demo@example.com (set STAGE_SCOUT_EMAIL in .env for a real inbox)}
  Runbo (Helper)     his email goes to ${helper:-runbo.demo@example.com (set STAGE_HELPER_EMAIL in .env for a real inbox)}
  Open those emails on any phone: the links are public.

The run
  1. Rayan: New quest. "I want an intro to a CEO", Cash, 100 (the split shows), Find my person, then hold it.
  2. Adarsh's email arrives: Open Scout link. Runbo is picked; one line, Vouch, Send it for me.
  3. Runbo's email arrives: Open Helper link, Yes, I'll help.
  4. Rayan: Show check-in code. Type the PIN on Runbo's page, Check in. It happened on both; Rayan's Receipt.
Between runs: make demo-deployed again (a fresh seed; the app stays signed in as demo_rayan).
TEXT
