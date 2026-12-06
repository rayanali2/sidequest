#!/usr/bin/env bash
# Clean-start check (SID-127): does a fresh copy of this repo come up with one command?
#
# Copies the repo as a fresh clone would see it (no .env, no node_modules, no build output) into a temp
# folder, copies .env.example to .env, runs `docker compose up --build` under its own project name and
# ports (so it never touches a stack you already have running), then checks:
#   - Postgres, backend and the timeouts worker come up healthy, and migrations ran
#   - the seed created the labeled test personas
#   - a quest can be created and run through the API with no keys at all
#   - the web app answers and reaches the backend
#   - nothing printed a stack trace on the way
# Everything it started is removed at the end, volumes included. Run: `make compose-smoke`.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
PROJECT="oneaway-smoke-$$"
BACKEND_PORT=${SMOKE_BACKEND_PORT:-18000}
WEB_PORT=${SMOKE_WEB_PORT:-13000}
POSTGRES_PORT=${SMOKE_POSTGRES_PORT:-15432}
API="http://localhost:$BACKEND_PORT/api"
compose() { docker compose -p "$PROJECT" --project-directory "$WORK" "$@"; }

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "--- compose-smoke FAILED; last backend/timeouts/web logs ---" >&2
    compose logs --tail 40 backend timeouts web >&2 || true
  fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }
fail() { echo "FAIL: $1" >&2; exit 1; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

step "Fresh copy of the repo (tracked files only, as a clone would have)"
(cd "$ROOT" && git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - 2>/dev/null) | tar -xf - -C "$WORK"
[ ! -e "$WORK/.env" ] || fail ".env is tracked in git"
cp "$WORK/.env.example" "$WORK/.env"
cat >> "$WORK/.env" <<ENV
# compose-smoke overrides: its own ports, and seed the labeled test personas on start
BACKEND_PORT=$BACKEND_PORT
WEB_PORT=$WEB_PORT
POSTGRES_PORT=$POSTGRES_PORT
NEXT_PUBLIC_BACKEND_URL=http://localhost:$BACKEND_PORT
SEED_DEMO=true
ENV

step "docker compose up --build (waits for health checks)"
compose up --build -d --wait --wait-timeout 600

step "Backend is healthy and migrations ran"
health=$(curl -fsS "$API/health")
[ "$(echo "$health" | json "d['status']+'/'+d['database']")" = "ok/ok" ] || fail "health says: $health"

step "Seed created the labeled test personas"
me=$(curl -fsS -H "X-Dev-User: demo_rayan" "$API/me")
[ "$(echo "$me" | json "d['display_name']")" = "Rayan" ] || fail "seeded persona missing: $me"
friends=$(curl -fsS -H "X-Dev-User: demo_rayan" "$API/friends" | json "len(d)")
[ "$friends" -ge 1 ] || fail "seeded friendships missing"

step "A quest can be created and run with no API keys"
quest=$(curl -fsS -X POST -H "X-Dev-User: demo_rayan" -H "Content-Type: application/json" \
  -d '{"ask":"A 5-minute intro chat with a founder, at Stan HQ today","location":"Stan HQ"}' "$API/quests")
quest_id=$(echo "$quest" | json "d['id']")
curl -fsS -X POST -H "X-Dev-User: demo_rayan" "$API/quests/$quest_id/run" >/dev/null
status=""
for _ in $(seq 1 30); do
  status=$(curl -fsS -H "X-Dev-User: demo_rayan" "$API/quests/$quest_id" | json "d['status']")
  [ "$status" = "SCOUTING" ] && break
  sleep 1
done
[ "$status" = "SCOUTING" ] || fail "the run never reached a Scout (status: $status)"
events=$(curl -fsS -H "X-Dev-User: demo_rayan" "$API/quests/$quest_id/events" | json "[e['type'] for e in d['events']]")
echo "$events" | grep -q "scout_picked" || fail "no scout_picked event: $events"

step "The timeouts worker is running"
[ "$(compose ps --format '{{.State}}' timeouts)" = "running" ] || fail "timeouts service isn't running"

step "The web app answers and reaches the backend"
curl -fsS -o /dev/null "http://localhost:$WEB_PORT/" || fail "web didn't answer on :$WEB_PORT"
mode=$(curl -fsS "http://localhost:$WEB_PORT/api/mode" | json "d['mode']")
[ "$mode" = "human" ] || fail "web couldn't reach the backend (mode: $mode)"

step "No stack traces while starting without keys"
if compose logs backend timeouts 2>&1 | grep -n "Traceback"; then fail "a service printed a stack trace"; fi

printf '\ncompose-smoke: ok (quest %s reached %s)\n' "$quest_id" "$status"
