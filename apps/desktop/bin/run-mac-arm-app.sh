#!/usr/bin/env bash
# 运行已打包的 M 系列 .app 应用包。
# 用法: bash bin/run-mac-arm-app.sh [可选: .app 路径]
# 或:   pnpm run:mac-arm-app
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DEFAULT_APP="${PROJECT_DIR}/release/mac-arm64/HX Translator.app"

APP="${1:-${DEFAULT_APP}}"

if [[ ! -d "${APP}" ]]; then
  echo "未找到应用包: ${APP}"
  echo ""
  echo "请先打包:"
  echo "  bash bin/build.sh mac-arm-app"
  echo "或:"
  echo "  pnpm dist:mac-arm-app"
  exit 1
fi

VERSION="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "${APP}/Contents/Info.plist" 2>/dev/null || echo unknown)"
ARCH="$(file "${APP}/Contents/MacOS/"* 2>/dev/null | grep -Eo 'arm64|x86_64' | head -1 || echo unknown)"
SIZE="$(du -sh "${APP}" | awk '{print $1}')"

echo "==> 启动 HX Translator"
echo "    路径: ${APP}"
echo "    版本: ${VERSION}"
echo "    架构: ${ARCH}"
echo "    大小: ${SIZE}"
echo ""

open "${APP}"
