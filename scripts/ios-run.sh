#!/usr/bin/env bash
# Build the Requester's iOS app for a simulator, install it, and open it signed in as the test persona
# (Rayan), talking to a local backend. For trying the app by hand next to `make real-stack` (see DEMO.md).
#
#   scripts/ios-run.sh http://127.0.0.1:8000 "iPhone 17e"      (or: make ios-run API=... SIM=...)
#
# Supabase is switched off for this build only, so the test persona works even when Config/Local.xcconfig
# points at a real Supabase project; that file is not touched. Debug build, unsigned, simulator only.
# TEST_MODE_LABELS=off in the environment drops the app's "Stripe test mode" wording (the stage demo does this).
set -euo pipefail

api="${1:-http://localhost:8000}"
sim="${2:-iPhone 17e}"
root="$(cd "$(dirname "$0")/.." && pwd)"
build="${TMPDIR:-/tmp}/oneaway-ios-run"
bundle="com.oneaway.requester"
labels="${TEST_MODE_LABELS:-on}"

if ! curl -fsS "$api/api/health" >/dev/null 2>&1; then
  echo "No backend at $api. Start one first: make real-stack (it prints the API to use), or make migrate seed backend-offline." >&2
  exit 1
fi

udid="$(xcrun simctl list devices available | grep -F "    $sim (" | head -1 | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}' || true)"
if [ -z "$udid" ]; then
  echo "No simulator named \"$sim\". Pick one from: xcrun simctl list devices available" >&2
  exit 1
fi

echo "Building OneAway for $sim against $api (a minute the first time)..."
xcodebuild build -quiet -project "$root/ios/OneAway.xcodeproj" -scheme OneAway -configuration Debug \
  -destination "id=$udid" -derivedDataPath "$build" CODE_SIGNING_ALLOWED=NO \
  API_BASE_URL="$api" SUPABASE_URL= SUPABASE_ANON_KEY= TEST_MODE_LABELS="$labels"

xcrun simctl boot "$udid" 2>/dev/null || true
# Xcode 27 has no Simulator.app; its simulator window is DeviceHub.
open -a /Applications/Xcode.app/Contents/Applications/DeviceHub.app 2>/dev/null || open -a Simulator 2>/dev/null || true
xcrun simctl install "$udid" "$build/Build/Products/Debug-iphonesimulator/OneAway.app"
xcrun simctl terminate "$udid" "$bundle" 2>/dev/null || true
xcrun simctl launch "$udid" "$bundle" --test-persona >/dev/null
echo "OneAway is open in $sim, signed in as Rayan, using $api"
