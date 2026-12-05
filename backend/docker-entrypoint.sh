#!/bin/sh
# Apply migrations (retrying while Postgres finishes starting), then serve Django over ASGI.
set -e

tries=0
until python manage.py migrate --noinput; do
  tries=$((tries + 1))
  if [ "$tries" -ge 15 ]; then
    echo "Database still unavailable after $tries tries; giving up." >&2
    exit 1
  fi
  echo "Database not ready, retrying in 2s ($tries)..." >&2
  sleep 2
done

if [ "${SEED_DEMO:-false}" = "true" ]; then
  python manage.py seed_demo
fi

exec uvicorn config.asgi:application --host 0.0.0.0 --port 8000 --proxy-headers
