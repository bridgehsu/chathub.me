#!/usr/bin/env bash
# 本机构建镜像 → SSH 传到远端 load → compose up（远端不 build）
#   pnpm deploy
#   SKIP_BUILD=1 pnpm deploy
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
APP="$ROOT/apps/backend"
DOCKER="$APP/docker"
ENV_LOCAL="$APP/.env"

HOST="${REMOTE_HOST:-10.0.0.200}"
USER="${REMOTE_USER:-root}"
PORT="${REMOTE_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/home/chatdb-backend}"
IMAGE="${IMAGE_NAME:-chatdb-backend:latest}"
PLATFORM="${DOCKER_PLATFORM:-linux/amd64}"
NODE_IMAGE="${NODE_IMAGE:-node:22-bullseye-slim}"
# 远端容器访问宿主机代理（不要用 127.0.0.1）
PROXY="${REMOTE_TRANSLATION_HTTPS_PROXY:-http://${HOST}:7890}"
PASS="${SSH_PASSWORD:-${PASSWORD:-Go8^eahKf2*mad&1kJi}}"

ssh_base=(ssh -p "$PORT"
  -o PreferredAuthentications=password
  -o PubkeyAuthentication=no
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null)

run()  { SSHPASS="$PASS" sshpass -e "${ssh_base[@]}" "$USER@$HOST" "$@"; }
copy() { SSHPASS="$PASS" sshpass -e rsync -az -e "ssh -p $PORT -o PreferredAuthentications=password -o PubkeyAuthentication=no -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null" "$@"; }

command -v sshpass >/dev/null || { echo "need sshpass" >&2; exit 1; }
command -v rsync   >/dev/null || { echo "need rsync" >&2; exit 1; }
command -v docker  >/dev/null || { echo "need docker" >&2; exit 1; }
[[ -f "$ENV_LOCAL" ]] || { echo "missing $ENV_LOCAL" >&2; exit 1; }
[[ -f "$DOCKER/Dockerfile" && -f "$DOCKER/docker-compose.yml" ]] || { echo "missing docker files" >&2; exit 1; }

echo "==> 1/4 mkdir $HOST:$REMOTE_DIR"
run "mkdir -p '$REMOTE_DIR'"

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  echo "==> 2/4 build $IMAGE ($PLATFORM)"
  docker build --platform "$PLATFORM" \
    --add-host=host.docker.internal:host-gateway \
    --build-arg "NODE_IMAGE=$NODE_IMAGE" \
    -t "$IMAGE" -f "$DOCKER/Dockerfile" "$APP"
else
  echo "==> 2/4 skip build (use local $IMAGE)"
  docker image inspect "$IMAGE" >/dev/null
fi

echo "==> 3/4 transfer image + compose + env"
docker save "$IMAGE" | gzip -1 | run "gunzip | docker load"
copy "$DOCKER/docker-compose.yml" "$USER@$HOST:$REMOTE_DIR/docker-compose.yml"
copy "$ENV_LOCAL" "$USER@$HOST:$REMOTE_DIR/.env"
# 远端 .env 里的代理改成宿主机可达地址
run "sed -i.bak -e 's|^TRANSLATION_HTTPS_PROXY=.*|TRANSLATION_HTTPS_PROXY=$PROXY|' -e 's|^WA_PROXY_URL=.*|WA_PROXY_URL=$PROXY|' '$REMOTE_DIR/.env'; grep -q '^TRANSLATION_HTTPS_PROXY=' '$REMOTE_DIR/.env' || echo 'TRANSLATION_HTTPS_PROXY=$PROXY' >> '$REMOTE_DIR/.env'"

echo "==> 4/4 compose up"
run "cd '$REMOTE_DIR' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans && docker compose --env-file .env ps && docker compose --env-file .env logs --no-color --tail=40"

echo "done: $IMAGE @ $HOST"
