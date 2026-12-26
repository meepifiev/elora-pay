#!/usr/bin/env bash
# Deploy the payments server: copy the source to the server, install dependencies, restart.
# First time only: ./deploy/deploy.sh --setup
# Orders live in PostgreSQL on the server (database elora_pay), games and prices in /etc/elora-pay/games.json:
# a deploy touches neither.
set -euo pipefail
HOST=elora  # ~/.ssh/config alias
APP_DIR=/srv/elora-pay
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--setup" ]; then
  ssh "$HOST" 'mkdir -p /tmp/elora-pay-deploy'
  scp deploy/server-setup.sh deploy/elora-pay.service deploy/nginx-elora-pay.conf "$HOST":/tmp/elora-pay-deploy/
  ssh "$HOST" 'bash /tmp/elora-pay-deploy/server-setup.sh'
fi

rsync -az --delete \
  --exclude node_modules --exclude deploy --exclude test --exclude .git --exclude .claude \
  --exclude '.env*' --exclude games.json --exclude .DS_Store \
  ./ "$HOST":"$APP_DIR"/

ssh "$HOST" "set -e
  chown -R elora:elora $APP_DIR
  cd $APP_DIR
  runuser -u elora -- env HOME=/home/elora bash -lc 'npm ci --omit=dev --no-audit --no-fund'
  systemctl restart elora-pay
  sleep 2
  curl -s -o /dev/null -w 'local /health -> %{http_code}\n' http://127.0.0.1:3002/health"
echo "Deployed: https://pay.elora-entertainment.ru"
