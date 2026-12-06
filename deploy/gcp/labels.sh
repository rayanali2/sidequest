#!/bin/bash
# Turn the server's test-mode wording off for a demo, or back on. "off" drops "Stripe test mode" / "test money"
# from the Scout and Helper pages, the emails and the server's text in the app, as on the stage
# (TEST_MODE_LABELS=off). Keep it "on" whenever people outside the team use the server. Survives redeploys.
# usage: deploy/gcp/labels.sh off|on     (or: make deploy-labels LABELS=off)
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
VM=${VM:-oneaway}
case ${1:-} in
  off) cmd="echo TEST_MODE_LABELS=off | sudo install -o root -g oneaway -m 640 /dev/stdin /etc/oneaway/demo.env" ;;
  on) cmd="sudo rm -f /etc/oneaway/demo.env" ;;
  *) echo "usage: $0 off|on" >&2; exit 2 ;;
esac
gcloud --project "$P" --quiet compute ssh "$VM" --zone "$Z" --command "set -e
$cmd
sudo systemctl daemon-reload
sudo systemctl restart oneaway-backend oneaway-web"
echo "Test-mode labels on the server: $1"
