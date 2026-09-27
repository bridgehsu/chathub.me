#!/usr/bin/env bash
set -euo pipefail

# apps/backend/bin -> monorepo root
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
REMOTE_HOST="${REMOTE_HOST:-10.0.0.200}"
REMOTE_USER="${REMOTE_USER:-root}"
REMOTE_PORT="${REMOTE_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/opt/hx-translator}"
DOCKER_DIR_LOCAL="${ROOT_DIR}/apps/backend/docker"
BACKEND_DIR="${REMOTE_DIR}/apps/backend/docker"
COMPOSE_FILE="${BACKEND_DIR}/docker-compose.yml"
IMAGE_NAME="${IMAGE_NAME:-hx-backend:latest}"

SSH_PASSWORD="${SSH_PASSWORD:-${PASSWORD:-Go8^eahKf2*mad&1kJi}}"

LOCAL_ENV_FILE="${ROOT_DIR}/apps/backend/.env"
if [[ -f "${LOCAL_ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${LOCAL_ENV_FILE}"
  set +a
fi

if [[ -z "${SSH_PASSWORD}" ]]; then
  echo "Missing SSH_PASSWORD. Export SSH_PASSWORD before running this script." >&2
  exit 1
fi

if ! command -v sshpass >/dev/null 2>&1; then
  echo "sshpass is required but not installed." >&2
  exit 1
fi

if ! command -v rsync >/dev/null 2>&1; then
  echo "rsync is required but not installed." >&2
  exit 1
fi

if [[ ! -f "${DOCKER_DIR_LOCAL}/docker-compose.yml" ]]; then
  echo "Cannot find apps/backend/docker/docker-compose.yml from ${ROOT_DIR}" >&2
  exit 1
fi

if [[ ! -f "${DOCKER_DIR_LOCAL}/Dockerfile" ]]; then
  echo "Cannot find apps/backend/docker/Dockerfile from ${ROOT_DIR}" >&2
  exit 1
fi

SSH_OPTS=(
  -p "${REMOTE_PORT}"
  -o PreferredAuthentications=password
  -o PubkeyAuthentication=no
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
)

RSYNC_SSH_CMD="ssh -p ${REMOTE_PORT} -o PreferredAuthentications=password -o PubkeyAuthentication=no -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null"

echo "Deploy target: ${REMOTE_USER}@${REMOTE_HOST}:${BACKEND_DIR}"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "mkdir -p '${BACKEND_DIR}'"

echo "Building local image ${IMAGE_NAME}"
# 服务器是 linux/amd64；本机若为 Apple Silicon，必须显式交叉构建，否则远端会 exec format error。
# BuildKit 里默认解析不了 host.docker.internal；若 Docker Desktop 代理指向它，需要注入 host-gateway。
docker build \
  --platform "${DOCKER_PLATFORM:-linux/amd64}" \
  --add-host=host.docker.internal:host-gateway \
  --build-arg NODE_IMAGE="${NODE_IMAGE:-node:22-bullseye-slim}" \
  -t "${IMAGE_NAME}" \
  -f "${DOCKER_DIR_LOCAL}/Dockerfile" \
  "${ROOT_DIR}"

echo "Transferring image to remote"
docker save "${IMAGE_NAME}" | sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "docker load"

sshpass -p "${SSH_PASSWORD}" rsync -az \
  -e "${RSYNC_SSH_CMD}" \
  "${DOCKER_DIR_LOCAL}/docker-compose.yml" \
  "${REMOTE_USER}@${REMOTE_HOST}:${COMPOSE_FILE}"

REMOTE_ENV_FILE="${BACKEND_DIR}/.env"

if [[ ! -f "${LOCAL_ENV_FILE}" ]]; then
  echo "Local .env not found (required for remote upload): ${LOCAL_ENV_FILE}" >&2
  exit 1
fi

echo "Uploading .env to remote"
sshpass -p "${SSH_PASSWORD}" rsync -az \
  -e "${RSYNC_SSH_CMD}" \
  "${LOCAL_ENV_FILE}" \
  "${REMOTE_USER}@${REMOTE_HOST}:${REMOTE_ENV_FILE}"

# 容器里的 127.0.0.1 是容器自己，不是宿主机 Clash。
# 远程默认改写为宿主机 LAN 地址；可用 REMOTE_TRANSLATION_HTTPS_PROXY 覆盖。
REMOTE_TRANSLATION_HTTPS_PROXY="${REMOTE_TRANSLATION_HTTPS_PROXY:-http://${REMOTE_HOST}:7890}"
echo "Rewriting remote TRANSLATION_HTTPS_PROXY to ${REMOTE_TRANSLATION_HTTPS_PROXY}"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" \
  "grep -q '^TRANSLATION_HTTPS_PROXY=' '${REMOTE_ENV_FILE}' \
    && sed -i.bak 's|^TRANSLATION_HTTPS_PROXY=.*|TRANSLATION_HTTPS_PROXY=${REMOTE_TRANSLATION_HTTPS_PROXY}|' '${REMOTE_ENV_FILE}' \
    || echo 'TRANSLATION_HTTPS_PROXY=${REMOTE_TRANSLATION_HTTPS_PROXY}' >> '${REMOTE_ENV_FILE}'; \
   grep -q '^WA_PROXY_URL=' '${REMOTE_ENV_FILE}' \
    && sed -i.bak 's|^WA_PROXY_URL=.*|WA_PROXY_URL=${REMOTE_TRANSLATION_HTTPS_PROXY}|' '${REMOTE_ENV_FILE}' \
    || true"

echo "Deploying backend with docker compose"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" \
  "cd '${BACKEND_DIR}' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate --remove-orphans"

echo "Checking service status"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" \
  "cd '${BACKEND_DIR}' && docker compose --env-file .env -f docker-compose.yml ps && docker compose --env-file .env -f docker-compose.yml logs --no-color --tail=40"
