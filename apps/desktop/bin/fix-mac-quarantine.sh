#!/usr/bin/env bash
# 清除 macOS 隔离属性（Gatekeeper quarantine），修复「已损坏，请移到废纸篓」。
# 适用于：未 Apple 公证的内网分发包，从网站/企微/浏览器下载后。
#
# 用法:
#   bash bin/fix-mac-quarantine.sh
#   bash bin/fix-mac-quarantine.sh "/Applications/HX Translator.app"
#   bash bin/fix-mac-quarantine.sh "/path/to/HX Translator-xxx-arm64.dmg"
set -euo pipefail

TARGET="${1:-/Applications/HX Translator.app}"

if [[ ! -e "${TARGET}" ]]; then
  echo "找不到: ${TARGET}"
  echo "请传入 .app 或 .dmg 的完整路径。"
  exit 1
fi

echo "==> 清除隔离属性: ${TARGET}"
xattr -cr "${TARGET}"
echo "==> 完成。若是 .app，可直接打开；若是 .dmg，请重新挂载后再拖到应用程序。"
