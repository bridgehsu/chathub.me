#!/usr/bin/env bash
# CentOS/RHEL 用 dnf/yum；Debian 容器才走 apt。不要假设 runner 是 Ubuntu。
set -euo pipefail

if command -v rsync >/dev/null 2>&1 && command -v ssh >/dev/null 2>&1; then
  echo "rsync and ssh already present"
  exit 0
fi

run_pkg() {
  if command -v sudo >/dev/null 2>&1 && [[ "$(id -u)" -ne 0 ]]; then
    sudo "$@"
  else
    "$@"
  fi
}

if command -v dnf >/dev/null 2>&1; then
  run_pkg dnf install -y rsync openssh-clients
elif command -v yum >/dev/null 2>&1; then
  run_pkg yum install -y rsync openssh-clients
elif command -v apt-get >/dev/null 2>&1; then
  run_pkg apt-get update
  run_pkg apt-get install -y rsync openssh-client
else
  echo "cannot install rsync: need dnf, yum, or apt-get" >&2
  exit 1
fi
