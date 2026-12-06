#!/bin/bash
# Turn the server's test-mode wording off for a demo, or back on. "off" drops "Stripe test mode" / "test money"
# from the Scout and Helper pages, the emails and the server's text in the app, as on the stage
# (TEST_MODE_LABELS=off). Keep it "on" whenever people outside the team use the server. Survives redeploys.
# usage: deploy/gcp/labels.sh off|on     (or: make deploy-labels LABELS=off)
set -euo pipefail
case ${1:-} in
  off) "$(dirname "$0")/demo-env.sh" TEST_MODE_LABELS off ;;
  on) "$(dirname "$0")/demo-env.sh" TEST_MODE_LABELS ;;
  *) echo "usage: $0 off|on" >&2; exit 2 ;;
esac
echo "Test-mode labels on the server: $1"
