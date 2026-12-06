#!/bin/bash
# Set (or, with no value, remove) one line in the server's /etc/oneaway/demo.env, then restart both services.
# demo.env holds the demo-only switches (TEST_MODE_LABELS, PERSONA_SIGNIN); both services read it last and it
# survives `make deploy`. Used by labels.sh and personas.sh.
# usage: deploy/gcp/demo-env.sh KEY [VALUE]
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
VM=${VM:-oneaway}
key=${1:?usage: $0 KEY [VALUE]}
value=${2:-}
[[ $key =~ ^[A-Z][A-Z0-9_]*$ && $value =~ ^[A-Za-z0-9_.-]*$ ]] || { echo "bad key or value" >&2; exit 2; }
add=""
[ -n "$value" ] && add="echo $key=$value | sudo tee -a /etc/oneaway/demo.env >/dev/null"
gcloud --project "$P" --quiet compute ssh "$VM" --zone "$Z" --command "set -e
sudo touch /etc/oneaway/demo.env
sudo sed -i '/^$key=/d' /etc/oneaway/demo.env
$add
sudo chown root:oneaway /etc/oneaway/demo.env && sudo chmod 640 /etc/oneaway/demo.env
sudo systemctl daemon-reload
sudo systemctl restart oneaway-backend oneaway-web"
