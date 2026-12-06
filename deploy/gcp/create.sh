#!/bin/bash
# Create the one small VM OneAway runs on: an e2-micro (inside Google's free tier in us-central1), a static IP,
# and a firewall rule for 80/443. Safe to run again: anything that already exists is left alone.
# usage: deploy/gcp/create.sh            (PROJECT, ZONE and VM can be overridden from the environment)
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
R=${Z%-*}
VM=${VM:-oneaway}
g() { gcloud --project "$P" --quiet "$@"; }

g services enable compute.googleapis.com

if ! g compute addresses describe "$VM-ip" --region "$R" >/dev/null 2>&1; then
  g compute addresses create "$VM-ip" --region "$R"
fi
IP=$(g compute addresses describe "$VM-ip" --region "$R" --format="value(address)")

if ! g compute firewall-rules describe "$VM-web" >/dev/null 2>&1; then
  g compute firewall-rules create "$VM-web" --allow tcp:80,tcp:443 --target-tags "$VM" --description "OneAway: Caddy (HTTPS)"
fi

if ! g compute instances describe "$VM" --zone "$Z" >/dev/null 2>&1; then
  g compute instances create "$VM" --zone "$Z" --machine-type e2-micro \
    --image-family debian-12 --image-project debian-cloud \
    --boot-disk-size 30GB --boot-disk-type pd-standard \
    --address "$IP" --tags "$VM"
fi

echo "VM $VM is at $IP"
echo "  web: https://${IP//./-}.sslip.io"
echo "  api: https://api.${IP//./-}.sslip.io"
echo "Next: deploy/gcp/push.sh"
