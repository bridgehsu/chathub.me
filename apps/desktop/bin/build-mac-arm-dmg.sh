#!/usr/bin/env bash
# M 系列（Apple Silicon / arm64）DMG 安装包构建脚本。
# 用法: bash bin/build-mac-arm-dmg.sh
# 或:   pnpm dist:mac-arm-dmg
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

export CSC_IDENTITY_AUTO_DISCOVERY=false

echo "==> 开始构建 M 系列 DMG（arm64，ad-hoc 签名）..."
bash "${SCRIPT_DIR}/build.sh" mac-arm-dmg

VERSION="$(node -p "require('${PROJECT_DIR}/package.json').version")"
RELEASE_DIR="${PROJECT_DIR}/release"

echo ""
echo "==> 构建完成，输出目录: ${RELEASE_DIR}"
shopt -s nullglob
DMGS=("${RELEASE_DIR}"/*-"${VERSION}"-arm64.dmg "${RELEASE_DIR}"/*arm64*.dmg)
if ((${#DMGS[@]} > 0)); then
  for f in "${DMGS[@]}"; do
    echo "    DMG: ${f}"
    ls -lh "${f}"
  done
else
  echo "    未找到 DMG 文件，请检查 release/ 目录"
  ls -lah "${RELEASE_DIR}" || true
fi

APP="${RELEASE_DIR}/mac-arm64/HX Translator.app"
if [[ -d "${APP}" ]]; then
  echo ""
  echo "==> 签名信息:"
  codesign -dv --verbose=2 "${APP}" 2>&1 | head -20 || true
fi

echo ""
echo "注意：从网站/企微下载后 macOS 会打 quarantine，仍可能提示「已损坏」。"
echo "内网临时处理（目标机器执行）:"
echo "  xattr -cr \"/Applications/HX Translator.app\""
echo "  或: bash bin/fix-mac-quarantine.sh"
echo "长期方案：Apple Developer ID 签名 + notarize 公证后再上架下载。"
