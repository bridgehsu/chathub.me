#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

BUILD_MODE="${1:-production}"
DEPLOY_HOST="${DEPLOY_HOST:-10.0.0.200}"
DEPLOY_PORT="${DEPLOY_PORT:-22}"
DEPLOY_USER="root"
DEPLOY_DIR="/home/chatdb-ui/admin"
DEPLOY_PASSWORD="Go8^eahKf2*mad&1kJi"

LOCAL_DIST="$APP_DIR/dist"
LOCAL_ZIP="$APP_DIR/dist.zip"
SSH_OPTS=(
  -p "${DEPLOY_PORT}"
  -o PreferredAuthentications=password
  -o PubkeyAuthentication=no
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
)
SCP_OPTS=(
  -P "${DEPLOY_PORT}"
  -o PreferredAuthentications=password
  -o PubkeyAuthentication=no
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
)

command -v pnpm >/dev/null 2>&1 || {
  echo "pnpm is required but not installed." >&2
  exit 1
}
command -v sshpass >/dev/null 2>&1 || {
  echo "sshpass is required but not installed." >&2
  exit 1
}
command -v zip >/dev/null 2>&1 || {
  echo "zip is required but not installed." >&2
  exit 1
}

case "$BUILD_MODE" in
  production|prod)
    BUILD_MODE="production"
    BUILD_COMMAND=(pnpm --dir "$APP_DIR" build)
    ;;
  test)
    BUILD_COMMAND=(pnpm --dir "$APP_DIR" build:test)
    ;;
  *)
    echo "Usage: $0 [production|test]" >&2
    exit 1
    ;;
esac

rm -rf "$LOCAL_DIST" "$LOCAL_ZIP"

"${BUILD_COMMAND[@]}"

cd "$APP_DIR"
zip -qr dist.zip dist

echo "Deploying to ${DEPLOY_USER}@${DEPLOY_HOST}:${DEPLOY_DIR}"

sshpass -p "$DEPLOY_PASSWORD" ssh "${SSH_OPTS[@]}" \
  "$DEPLOY_USER@$DEPLOY_HOST" \
  "mkdir -p '$DEPLOY_DIR'"

sshpass -p "$DEPLOY_PASSWORD" scp "${SCP_OPTS[@]}" \
  "$LOCAL_ZIP" \
  "$DEPLOY_USER@$DEPLOY_HOST:$DEPLOY_DIR/dist.zip"

sshpass -p "$DEPLOY_PASSWORD" ssh "${SSH_OPTS[@]}" \
  "$DEPLOY_USER@$DEPLOY_HOST" \
  "cd '$DEPLOY_DIR' && rm -rf dist && unzip -o dist.zip >/dev/null && rm -f dist.zip"

rm -f "$LOCAL_ZIP"
