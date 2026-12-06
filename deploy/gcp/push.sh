#!/bin/bash
# Deploy the committed code at REF (default: HEAD) to the VM made by create.sh.
# Builds the web here, copies backend + web over SSH, writes the server's env files from the repo's .env
# (keys only; nothing local such as the database or debug settings), migrates and restarts.
# usage: deploy/gcp/push.sh            (PROJECT, ZONE, VM, REF and ENV_FILE can be overridden from the environment)
set -euo pipefail
P=${PROJECT:-stan-516601}
Z=${ZONE:-us-central1-a}
R=${Z%-*}
VM=${VM:-oneaway}
REF=${REF:-HEAD}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
ENV_FILE=${ENV_FILE:-$ROOT/.env}
g() { gcloud --project "$P" --quiet "$@"; }
on_vm() { g compute ssh "$VM" --zone "$Z" --command "$1"; }

IP=$(g compute addresses describe "$VM-ip" --region "$R" --format="value(address)")
WEB_HOST="${IP//./-}.sslip.io"
API_HOST="api.$WEB_HOST"
echo "Deploying $(git -C "$ROOT" rev-parse --short "$REF") to $VM ($IP)"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/src" "$WORK/env"
chmod 700 "$WORK/env"
git -C "$ROOT" archive "$REF" backend web deploy | tar -x -C "$WORK/src"

# Build the web here (1 GB on the VM is tight for a Next.js build). No NEXT_PUBLIC_ value is baked in:
# the server reads SUPABASE_URL and friends at run time from web.env.
(
  cd "$WORK/src/web"
  unset NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_BACKEND_URL NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  npm ci --no-audit --no-fund --loglevel=error
  npm run build >/dev/null
  rm -rf node_modules .next/cache
)

# The server's env files. Only the keys and tunables below are taken from .env; everything that
# describes this laptop (database, debug, ports, local Stripe forwarding) is set for the server instead.
python3 - "$ENV_FILE" "$WORK/env" "$WEB_HOST" "$API_HOST" <<'PY'
import re, sys
from pathlib import Path

src, out, web, api = sys.argv[1:]
values = {}
if Path(src).exists():
    for line in Path(src).read_text().splitlines():
        m = re.match(r"\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$", line)
        if not m:
            continue
        v = m.group(2).strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        else:
            v = re.sub(r"\s+#.*$", "", v)
        values[m.group(1)] = v

KEEP = re.compile(r"^(OPENROUTER_|EXA_|BRAVE_|RESEND_|TWILIO_|SUPABASE_|RANK_|MAX_|INVITE_|CHECKIN_|TIMEOUT_"
                  r"|STRIPE_(SECRET_KEY|PUBLISHABLE_KEY|DEMO_CARD|DEMO_PAYOUTS|TIMEOUT_S|RETRY_S)$"
                  r"|STAND_IN_MODE$|TEST_MODE_LABELS$)")
backend = {k: v for k, v in values.items() if KEEP.match(k) and v}
key = backend.get("STRIPE_SECRET_KEY", "")
if key and not key.startswith("sk_test_"):
    sys.exit("Refusing to deploy: STRIPE_SECRET_KEY is not a test-mode key.")
backend.update({
    "DJANGO_DEBUG": "false",
    "DEV_AUTH_ENABLED": "false",
    "DJANGO_ALLOWED_HOSTS": f"{api},127.0.0.1,localhost",
    "DATABASE_URL": "sqlite:////var/lib/oneaway/db.sqlite3",
    "PUBLIC_BASE_URL": f"https://{web}",
    "QUESTMASTER_FIXTURES": "false",
})
webenv = {
    "ONEAWAY_BACKEND": "django",
    "ONEAWAY_DJANGO_URL": "http://127.0.0.1:8000",
    "ONEAWAY_PUBLIC_ORIGIN": f"https://{web}",
    "ONEAWAY_DEV_SIGNIN": "false",
    "SUPABASE_URL": values.get("SUPABASE_URL") or values.get("NEXT_PUBLIC_SUPABASE_URL", ""),
    "SUPABASE_ANON_KEY": values.get("SUPABASE_ANON_KEY") or values.get("NEXT_PUBLIC_SUPABASE_ANON_KEY", ""),
}
for k in ("TEST_MODE_LABELS", "ONEAWAY_OPERATOR_CODE"):
    if values.get(k):
        webenv[k] = values[k]

def write(name, env):
    body = "".join(f"{k}={v}\n" for k, v in sorted(env.items()) if "\n" not in v)
    path = Path(out) / name
    path.write_text(body)
    path.chmod(0o600)

write("backend.env", backend)
write("web.env", webenv)
print("backend.env:", ", ".join(sorted(backend)))
print("web.env:", ", ".join(sorted(webenv)))
PY

# Code and env files travel in one SSH stream; the env files land root-owned, readable by the service only.
tar -C "$WORK" -czf "$WORK/bundle.tgz" src env
g compute scp --zone "$Z" "$WORK/bundle.tgz" "$VM:/tmp/oneaway-bundle.tgz" >/dev/null
on_vm "set -e
sudo rm -rf /tmp/oneaway-unpack && sudo mkdir -m 700 /tmp/oneaway-unpack
sudo tar -xzf /tmp/oneaway-bundle.tgz -C /tmp/oneaway-unpack && rm -f /tmp/oneaway-bundle.tgz
sudo bash /tmp/oneaway-unpack/src/deploy/gcp/vm-setup.sh '$WEB_HOST' '$API_HOST'
sudo install -o root -g oneaway -m 640 /tmp/oneaway-unpack/env/backend.env /tmp/oneaway-unpack/env/web.env /etc/oneaway/
sudo rm -rf /opt/oneaway/incoming && sudo mv /tmp/oneaway-unpack/src /opt/oneaway/incoming && sudo rm -rf /tmp/oneaway-unpack
sudo bash /opt/oneaway/incoming/deploy/gcp/vm-release.sh"

echo "web: https://$WEB_HOST"
echo "api: https://$API_HOST"
