#!/bin/bash
# Email + password sign-in, tapped in a simulator, with no Supabase project and no keys:
# the fake Supabase on :54322, a throwaway backend that trusts its tokens on :8020 (a fresh SQLite file,
# every outside-service key blanked), then the app built pointed at both, running SignInFlowTests only.
# Ports differ from `make fake-supabase` / `make backend` so it runs next to them.
#   usage: [SHOTS=folder] scripts/ios-ui-signin.sh ["iPhone 17e"]   (SHOTS saves a screenshot of the sign-in screen there)
set -euo pipefail
SIM=${1:-iPhone 17e}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d)
FAKE=54322
API=8020
trap '{ kill $(jobs -p); wait; } 2>/dev/null || true; rm -rf "$TMP"' EXIT

python3 "$ROOT/scripts/fake-supabase.py" $FAKE > "$TMP/fake-supabase.log" 2>&1 &

cd "$ROOT/backend"
export DATABASE_URL="sqlite:///$TMP/db.sqlite3" SUPABASE_JWT_SECRET=fake-supabase-secret-for-local-runs-only \
  SUPABASE_URL= SUPABASE_JWKS_URL= STRIPE_SECRET_KEY= STRIPE_PUBLISHABLE_KEY= STRIPE_WEBHOOK_SECRET= \
  OPENROUTER_API_KEY= EXA_API_KEY= BRAVE_SEARCH_API_KEY= RESEND_API_KEY= TWILIO_ACCOUNT_SID= \
  TWILIO_AUTH_TOKEN= TWILIO_API_KEY_SID= TWILIO_API_KEY_SECRET= QUESTMASTER_FIXTURES=true
uv run python manage.py migrate -v 0
uv run uvicorn config.asgi:application --port $API > "$TMP/backend.log" 2>&1 &
for _ in $(seq 60); do
  curl -sf -o /dev/null http://127.0.0.1:$API/api/health && curl -s -o /dev/null http://127.0.0.1:$FAKE/auth/v1/settings && break
  sleep 1
done

cd "$ROOT/ios"
status=0  # pipefail: a failing xcodebuild fails the run even though grep matched lines
# Signed to run locally, not unsigned: the Supabase SDK keeps the session in the Keychain, which an
# unsigned simulator app can't use (it would sign up, then call the API with no token).
TEST_RUNNER_SCREENSHOT_DIR="${SHOTS:-}" TEST_RUNNER_FAKE_SUPABASE=1 xcodebuild test -project OneAway.xcodeproj -scheme OneAway \
  -destination "platform=iOS Simulator,name=$SIM" -only-testing:OneAwayUITests/SignInFlowTests \
  CODE_SIGN_IDENTITY=- API_BASE_URL="http://127.0.0.1:$API" \
  SUPABASE_URL="http://127.0.0.1:$FAKE" SUPABASE_ANON_KEY=anon-fake \
  | grep -E "Test Case|error:|TEST (SUCCEEDED|FAILED)|skipped" || status=$?
if [ $status -ne 0 ]; then
  echo "--- backend log"; tail -20 "$TMP/backend.log"
  echo "--- fake Supabase log"; tail -20 "$TMP/fake-supabase.log"
fi
exit $status
