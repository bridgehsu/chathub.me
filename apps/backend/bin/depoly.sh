#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
REMOTE_HOST="${REMOTE_HOST:-192.168.1.200}"
REMOTE_USER="${REMOTE_USER:-root}"
REMOTE_PORT="${REMOTE_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/opt/hx-translator}"
BACKEND_DIR="${REMOTE_DIR}/apps/backend"
COMPOSE_FILE="${BACKEND_DIR}/docker-compose.yml"
IMAGE_NAME="${IMAGE_NAME:-hx-backend:latest}"

SSH_PASSWORD="${SSH_PASSWORD:-${PASSWORD:-}}"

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

if [[ ! -f "${ROOT_DIR}/apps/backend/docker-compose.yml" ]]; then
  echo "Cannot find apps/backend/docker-compose.yml from ${ROOT_DIR}" >&2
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

echo "Syncing source to ${REMOTE_USER}@${REMOTE_HOST}:${REMOTE_DIR}"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "mkdir -p '${BACKEND_DIR}'"

echo "Building local image ${IMAGE_NAME}"
docker build -t "${IMAGE_NAME}" -f "${ROOT_DIR}/apps/backend/Dockerfile" "${ROOT_DIR}"

echo "Transferring image to remote"
docker save "${IMAGE_NAME}" | sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "docker load"

sshpass -p "${SSH_PASSWORD}" rsync -az \
  -e "${RSYNC_SSH_CMD}" \
  "${ROOT_DIR}/apps/backend/docker-compose.yml" \
  "${REMOTE_USER}@${REMOTE_HOST}:${COMPOSE_FILE}"

REMOTE_ENV_FILE="${BACKEND_DIR}/.env"

sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "cat > '${REMOTE_ENV_FILE}' <<'EOF'
NODE_ENV=production
BACKEND_PORT=${BACKEND_PORT:-4000}
HX_MASTER_KEY=${HX_MASTER_KEY:?set HX_MASTER_KEY}
HX_LOOKUP_KEY=${HX_LOOKUP_KEY:?set HX_LOOKUP_KEY}
HX_JWT_SECRET=${HX_JWT_SECRET:?set HX_JWT_SECRET}
HX_CORS_ORIGINS=${HX_CORS_ORIGINS:-http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174}
GOOGLE_TRANSLATE_API_KEY=${GOOGLE_TRANSLATE_API_KEY:-}
EOF"

echo "Deploying backend with docker compose"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "cd '${BACKEND_DIR}' && docker compose --env-file .env -f docker-compose.yml up -d --no-build --force-recreate"

echo "Checking service status"
sshpass -p "${SSH_PASSWORD}" ssh "${SSH_OPTS[@]}" "${REMOTE_USER}@${REMOTE_HOST}" "cd '${BACKEND_DIR}' && docker compose --env-file .env -f docker-compose.yml ps && docker compose --env-file .env -f docker-compose.yml logs --no-color --tail=40"
