#!/usr/bin/env bash
# Gitea Actions：远端从 Registry pull 镜像并 compose up。
# 需要：BACKEND_IMAGE、REGISTRY_HOST、DEPLOY_SSH_KEY（文件路径）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DOCKER="$ROOT/apps/backend/docker"
REMOTE_DIR="${REMOTE_DIR:-/home/chatdb-backend}"

# shellcheck source=../lib/remote.sh
source "$ROOT/scripts/lib/remote.sh"
chatdb_remote_init

BACKEND_IMAGE="${BACKEND_IMAGE:?BACKEND_IMAGE required}"
REGISTRY_HOST="${REGISTRY_HOST:?REGISTRY_HOST required}"
REGISTRY_USER="${REGISTRY_USER:-}"
REGISTRY_PASSWORD="${REGISTRY_PASSWORD:-}"

command -v rsync >/dev/null || { echo "need rsync" >&2; exit 1; }
[[ -f "$DOCKER/docker-compose.yml" ]] || { echo "missing $DOCKER/docker-compose.yml" >&2; exit 1; }

echo "==> mkdir $DEPLOY_HOST:$REMOTE_DIR (auth=$CHATDB_AUTH)"
chatdb_ssh "mkdir -p '$REMOTE_DIR'"
chatdb_rsync_to "$DOCKER/docker-compose.yml" "$REMOTE_DIR/docker-compose.yml"

if [[ -n "$REGISTRY_USER" && -n "$REGISTRY_PASSWORD" ]]; then
  printf '%s' "$REGISTRY_PASSWORD" | chatdb_ssh "docker login '$REGISTRY_HOST' -u '$REGISTRY_USER' --password-stdin"
fi

echo "==> pull $BACKEND_IMAGE"
chatdb_ssh "cd '$REMOTE_DIR' && export BACKEND_IMAGE='$BACKEND_IMAGE' && docker compose --env-file .env -f docker-compose.yml pull && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans && docker compose --env-file .env ps"
echo "done: $BACKEND_IMAGE @ $DEPLOY_HOST"
