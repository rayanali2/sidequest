#!/bin/bash
# Runs as root on the VM (push.sh calls it) after the new code is unpacked in /opt/oneaway/incoming.
# Installs dependencies, migrates the database and restarts both services.
set -euo pipefail
APP=/opt/oneaway/app
as_app() { runuser -u oneaway -- env HOME=/opt/oneaway UV_PYTHON_INSTALL_DIR=/opt/oneaway/python UV_CACHE_DIR=/opt/oneaway/.cache/uv npm_config_cache=/opt/oneaway/.cache/npm "$@"; }

rsync -a --delete --exclude backend/.venv --exclude web/node_modules /opt/oneaway/incoming/ "$APP/"
chown -R oneaway:oneaway "$APP"
rm -rf /opt/oneaway/incoming

cd "$APP/backend"
as_app uv sync --frozen --no-dev --quiet
# Read the env files the way systemd does (KEY=value per line), not as shell: values like "Name <a@b>" stay intact.
for f in /etc/oneaway/backend.env /etc/oneaway/secret.env /etc/oneaway/stripe.env /etc/oneaway/demo.env; do
  [ -f "$f" ] || continue
  while IFS= read -r line; do
    [[ $line =~ ^[A-Z][A-Z0-9_]*= ]] && export "$line"
  done < "$f"
done
as_app .venv/bin/python manage.py migrate --noinput | tail -1

cd "$APP/web"
as_app npm ci --no-audit --no-fund --loglevel=error

systemctl restart oneaway-backend oneaway-web
for i in $(seq 1 60); do
  curl -fs -o /dev/null http://127.0.0.1:8000/api/health && curl -fs -o /dev/null http://127.0.0.1:3000/ && break
  sleep 1
done
echo "backend: $(curl -s http://127.0.0.1:8000/api/health)"
echo "web: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/)"
