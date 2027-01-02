#!/usr/bin/env bash
# Deploy on the VPS itself (no GitHub Actions): pull main, build the images on the server, restart the stack.
#   bash /opt/plato/src/deploy/deploy.sh
# Server layout: /opt/plato/.env (secrets, written by hand), /opt/plato/src (this repo at main).
# Compose runs inside src so the build contexts resolve; .env is symlinked in so the API gets its settings.
set -euo pipefail
ROOT=/opt/plato
SRC=$ROOT/src
REPO=https://github.com/YoussifSalama/plato-native.git

[ -f "$ROOT/.env" ] || { echo "missing $ROOT/.env (copy deploy/env.example and fill it)"; exit 1; }
[ -d "$SRC/.git" ] || git clone -q "$REPO" "$SRC"
git -C "$SRC" fetch -q origin
git -C "$SRC" checkout -q main
git -C "$SRC" reset -q --hard origin/main
# carry on with the version of this script that was just pulled
[ "${1:-}" = --pulled ] || exec bash "$SRC/deploy/deploy.sh" --pulled
ln -sfn "$ROOT/.env" "$SRC/.env"
cd "$SRC"
echo "== deploying $(git log --oneline -1)"
export API_IMAGE=plato-api:local WEB_IMAGE=plato-web:local ADMIN_IMAGE=plato-admin:local
docker compose -p plato build --pull api web admin
docker compose -p plato up -d --remove-orphans
docker compose -p plato up -d --no-deps --force-recreate caddy   # it reads the Caddyfile only when it starts
docker image prune -f >/dev/null
docker builder prune -f --filter until=72h >/dev/null 2>&1 || true   # build cache from older deploys; weekly job does the rest
docker compose -p plato ps
echo "== done: https://$(grep '^LANDING_DOMAIN=' .env | cut -d= -f2)  app https://$(grep '^WEB_DOMAIN=' .env | cut -d= -f2)  api https://$(grep '^API_DOMAIN=' .env | cut -d= -f2)  admin https://$(grep '^ADMIN_DOMAIN=' .env | cut -d= -f2)"
