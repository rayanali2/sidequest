#!/bin/sh
# Fails if backend-only secrets are referenced by client code (web/ or ios/),
# or if a NEXT_PUBLIC_ variable exposes one. Runs in CI (SID-34) and via `make check-secrets`.
set -eu
cd "$(dirname "$0")/.."

BACKEND_ONLY='OPENROUTER_API_KEY|EXA_API_KEY|BRAVE_SEARCH_API_KEY|SUPABASE_JWT_SECRET|RESEND_API_KEY|TWILIO_AUTH_TOKEN|TWILIO_ACCOUNT_SID|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|DJANGO_SECRET_KEY|LINK_SIGNING_SECRET|DATABASE_URL'
status=0

if grep -rEn "($BACKEND_ONLY)" web ios \
    --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
    --include='*.swift' --include='*.plist' --include='*.xcconfig' \
    --exclude-dir=node_modules --exclude-dir=.next 2>/dev/null; then
  echo "ERROR: backend-only secret referenced in client code (above)." >&2
  status=1
fi

if grep -rEn "NEXT_PUBLIC_[A-Z_]*(SECRET|TOKEN|PRIVATE|API_KEY|PASSWORD)" . \
    --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git --exclude-dir=.venv 2>/dev/null; then
  echo "ERROR: a NEXT_PUBLIC_ variable looks like a secret (above)." >&2
  status=1
fi

[ "$status" -eq 0 ] && echo "check-secrets: ok"
exit "$status"
