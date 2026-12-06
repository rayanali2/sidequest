#!/bin/bash
# Runs as root on the VM (push.sh calls it). Installs what OneAway needs and writes the services and Caddy.
# Idempotent: a second run only refreshes the service files and the Caddyfile.
# usage: vm-setup.sh <web host> <api host>
set -euo pipefail
WEB_HOST=$1
API_HOST=$2
HERE=$(cd "$(dirname "$0")" && pwd)

# 1 GB of RAM runs Django, Next.js and Caddy; swap covers npm ci and migrations.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q /swapfile /etc/fstab || echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi

export DEBIAN_FRONTEND=noninteractive
if ! command -v caddy >/dev/null || ! command -v sqlite3 >/dev/null || ! command -v rsync >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq caddy sqlite3 rsync curl xz-utils ca-certificates >/dev/null
fi

# Node 22 from nodejs.org, checked against its published checksum.
if ! node --version 2>/dev/null | grep -q '^v22\.'; then
  base=https://nodejs.org/dist/latest-v22.x
  line=$(curl -fsSL "$base/SHASUMS256.txt" | grep -E 'node-v22\.[0-9.]+-linux-x64\.tar\.xz$')
  file=${line##* }
  curl -fsSL -o "/tmp/$file" "$base/$file"
  echo "${line%% *}  /tmp/$file" | sha256sum -c - >/dev/null
  tar -xJf "/tmp/$file" -C /usr/local --strip-components=1
  rm -f "/tmp/$file"
fi

if ! command -v uv >/dev/null; then
  curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh >/dev/null
fi

id oneaway >/dev/null 2>&1 || useradd --system --home-dir /opt/oneaway --shell /usr/sbin/nologin oneaway
install -d -o oneaway -g oneaway /opt/oneaway /opt/oneaway/app /var/lib/oneaway
install -d -o root -g oneaway -m 750 /etc/oneaway

# One secret per server, made here and never copied anywhere: signed links and contact hashes survive redeploys.
if [ ! -s /etc/oneaway/secret.env ]; then
  umask 027
  printf 'DJANGO_SECRET_KEY=%s\n' "$(head -c 48 /dev/urandom | base64 | tr -d '\n/+=')" > /etc/oneaway/secret.env
  chgrp oneaway /etc/oneaway/secret.env
fi

install -m 644 "$HERE/oneaway-backend.service" "$HERE/oneaway-web.service" /etc/systemd/system/
sed -e "s/@WEB_HOST@/$WEB_HOST/" -e "s/@API_HOST@/$API_HOST/" "$HERE/Caddyfile" > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --quiet oneaway-backend oneaway-web caddy
systemctl reload-or-restart caddy
