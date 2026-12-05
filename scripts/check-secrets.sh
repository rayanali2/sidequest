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

# Nothing that holds values may be tracked: only .env.example files belong in git.
if git ls-files | grep -E '(^|/)\.env($|\.)' | grep -vE '(^|/)\.env\.example$'; then
  echo "ERROR: a .env file is tracked (above). Keep keys in local .env files and git-ignore them." >&2
  status=1
fi

# Key-shaped strings anywhere in tracked files (OpenRouter/OpenAI, xAI, AWS, GitHub, Slack, JWTs, private keys).
KEY_SHAPES='sk-or-v1-[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{32,}|xai-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|xox[bp]-[0-9A-Za-z-]{20,}|eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.|-----BEGIN [A-Z ]*PRIVATE KEY-----'
if git grep -nIE "$KEY_SHAPES" -- . ':!scripts/check-secrets.sh' ':!*package-lock.json' ':!*.png'; then
  echo "ERROR: a key-shaped string is committed (above)." >&2
  status=1
fi

[ "$status" -eq 0 ] && echo "check-secrets: ok"
exit "$status"
