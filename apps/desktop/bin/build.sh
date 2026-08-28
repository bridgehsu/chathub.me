#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_DIR}"

# 国内默认走 npmmirror，避免 electron-builder 从 GitHub 下载卡死（勿设 ELECTRON_CUSTOM_DIR，bash 会吃掉 {{ }}）
export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}"
export ELECTRON_BUILDER_BINARIES_MIRROR="${ELECTRON_BUILDER_BINARIES_MIRROR:-https://npmmirror.com/mirrors/electron-builder-binaries/}"
export ELECTRON_CACHE="${ELECTRON_CACHE:-${HOME}/Library/Caches/electron}"
export ELECTRON_BUILDER_CACHE="${ELECTRON_BUILDER_CACHE:-${HOME}/Library/Caches/electron-builder}"
unset ELECTRON_CUSTOM_DIR

TARGET="${1:-help}"

clean() {
  rm -rf dist dist-electron release
}

build_app() {
  pnpm run build
}

build_windows_exe() {
  if [[ "$(uname -s)" == "Darwin" ]]; then
    echo "Note: building Windows NSIS on macOS. installer.nsh sets CRCCheck off so the uninstaller can run (electron-builder#4875). Prefer building on Windows for production when possible."
  fi
  # 交叉编译需额外拉取 ffmpeg.exe，否则 Windows 上 TTS 语音会回退成 MP3 附件
  node "${SCRIPT_DIR}/ensure-win-ffmpeg.cjs"
  NODE_OPTIONS="--require ${SCRIPT_DIR}/electron-get-patch.cjs" pnpm exec electron-builder --win --x64
}

build_macos_dmg() {
  local arch="${1:-x64}"
  local qa_args=()
  if [[ "${HX_QA_CRASH_BUILD:-false}" == "true" ]]; then
    qa_args+=(--config.extraMetadata.qaCrashTestEnabled=true)
    echo "==> 构建 QA 崩溃测试包（正式包不会启用测试入口）"
  fi
  # 无 Developer ID 时用 ad-hoc 签名（identity=-）。M 系列未签名会报「已损坏」。
  # 注意：网站下载仍带 quarantine，内网分发需用户执行 bin/fix-mac-quarantine.sh，或走 Apple 公证。
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  # Prefer local Electron dist to avoid network download failures
  local electron_dist=""
  if [[ -d "${PROJECT_DIR}/node_modules/electron/dist/Electron.app" ]]; then
    # 解压后 symlink 常被展开，会导致 codesign: bundle format is ambiguous
    node "${SCRIPT_DIR}/repair-electron-frameworks.cjs"
    electron_dist="--config.electronDist=${PROJECT_DIR}/node_modules/electron/dist"
  fi
  # set -u 下空数组 "${qa_args[@]}" 会报 unbound variable
  NODE_OPTIONS="--require ${SCRIPT_DIR}/electron-get-patch.cjs" pnpm exec electron-builder --mac --${arch} \
    --config.mac.identity=- \
    ${electron_dist} ${qa_args[@]+"${qa_args[@]}"}
}

build_macos_app() {
  local arch="${1:-arm64}"
  local qa_args=()
  if [[ "${HX_QA_CRASH_BUILD:-false}" == "true" ]]; then
    qa_args+=(--config.extraMetadata.qaCrashTestEnabled=true)
    echo "==> 构建 QA 崩溃测试包（正式包不会启用测试入口）"
  fi
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  local electron_dist=""
  if [[ -d "${PROJECT_DIR}/node_modules/electron/dist/Electron.app" ]]; then
    node "${SCRIPT_DIR}/repair-electron-frameworks.cjs"
    electron_dist="--config.electronDist=${PROJECT_DIR}/node_modules/electron/dist"
  fi
  NODE_OPTIONS="--require ${SCRIPT_DIR}/electron-get-patch.cjs" pnpm exec electron-builder --mac --dir --${arch} \
    --config.mac.identity=- \
    ${electron_dist} ${qa_args[@]+"${qa_args[@]}"}
}

usage() {
  cat <<'EOF'
Usage:
  bash bin/build.sh win
  bash bin/build.sh mac-arm-dmg      # M 系列 .dmg 安装包
  bash bin/build.sh mac-arm-app      # M 系列 .app 应用包
  bash bin/build.sh mac-intel-dmg

快捷命令（package.json）:
  pnpm dist:mac-arm-dmg              # 同 mac-arm-dmg
  pnpm dist:mac-arm-app              # 同 mac-arm-app
  pnpm run:mac-arm-app               # 运行已打包的 .app

Targets:
  win               Build Windows .exe installer (wizard: optional desktop shortcut, unchecked by default)
  mac-intel-dmg     Build Intel Mac .dmg
  mac-arm-dmg       Build Apple Silicon .dmg
  mac-arm-app       Build Apple Silicon .app bundle
  mac-intel-app     Build Intel .app bundle
  all               Build win + mac-intel-dmg + mac-arm-app
EOF
}

case "${TARGET}" in
  win)
    clean
    build_app
    build_windows_exe
    ;;
  mac-intel-dmg)
    clean
    build_app
    build_macos_dmg x64
    ;;
  mac-arm-dmg)
    clean
    build_app
    build_macos_dmg arm64
    ;;
  mac-arm-app)
    clean
    build_app
    build_macos_app arm64
    ;;
  mac-intel-app)
    clean
    build_app
    build_macos_app x64
    ;;
  all)
    clean
    build_app
    build_windows_exe
    build_macos_dmg x64
    build_macos_app arm64
    ;;
  help|-h|--help|"")
    usage
    ;;
  *)
    echo "Unknown target: ${TARGET}"
    usage
    exit 1
    ;;
esac

if [[ "${TARGET}" != "help" && "${TARGET}" != "-h" && "${TARGET}" != "--help" && -n "${TARGET}" ]]; then
  echo "Build finished. Output is in ${PROJECT_DIR}/release"
fi
