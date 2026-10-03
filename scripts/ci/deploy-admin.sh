#!/usr/bin/env bash
# Gitea Actions：把已构建的 apps/admin/dist rsync 到 Nginx 静态目录。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOCAL_DIST="$ROOT/apps/admin/dist"
DEPLOY_DIR="${DEPLOY_DIR:-/home/chatdb-ui/admin}"

# shellcheck source=../lib/remote.sh
source "$ROOT/scripts/lib/remote.sh"
chatdb_remote_init

command -v rsync >/dev/null 2>&1 || { echo "need rsync" >&2; exit 1; }
[[ -d "$LOCAL_DIST" ]] || { echo "missing $LOCAL_DIST" >&2; exit 1; }

echo "Deploying $LOCAL_DIST -> ${DEPLOY_USER}@${DEPLOY_HOST}:${DEPLOY_DIR}/dist (auth=$CHATDB_AUTH)"
chatdb_ssh "mkdir -p '$DEPLOY_DIR'"
chatdb_rsync_to "$LOCAL_DIST/" "$DEPLOY_DIR/dist/"
echo "done: admin @ $DEPLOY_HOST"
