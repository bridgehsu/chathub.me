#!/usr/bin/env bash
# 桌面端开发一键启动：编译 Electron 主进程 → 启动 Vite dev server → 启动 Electron。
# 用法: bash bin/dev.sh
#       pnpm dev:full
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
VITE_PORT=5175
VITE_URL="http://127.0.0.1:${VITE_PORT}/"

cd "${PROJECT_DIR}"

echo "==> [1/3] 编译 Electron 主进程..."
pnpm build:main

echo "==> [2/3] 启动 Vite dev server (port ${VITE_PORT})..."
pnpm dev &
VITE_PID=$!

cleanup() {
  echo ""
  echo "==> 退出：关闭 Vite dev server (pid ${VITE_PID})..."
  kill "${VITE_PID}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "==> 等待 Vite dev server 就绪..."
until curl -sf "${VITE_URL}" > /dev/null 2>&1; do sleep 0.5; done
echo "    Vite 已就绪：${VITE_URL}"

echo "==> [3/3] 启动 Electron (开发模式)..."
env -u ELECTRON_RUN_AS_NODE \
  HX_ENV=development \
  ELECTRON_IS_DEV=true \
  NODE_ENV=development \
  VITE_DEV_SERVER_URL="${VITE_URL}" \
  electron .
