#!/usr/bin/env bash
# 把 Gitea secret DEPLOY_SSH_KEY 写成仅当前 job 可读的私钥文件，并写入 GITHUB_ENV。
set -euo pipefail

if [[ -z "${DEPLOY_SSH_KEY:-}" ]]; then
  echo "missing secret DEPLOY_SSH_KEY" >&2
  exit 1
fi

dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
key_file="$dir/chatdb_deploy_key"
umask 077
# 兼容 secret 里是真实换行，或误存成字面量 \n
if [[ "$DEPLOY_SSH_KEY" == *$'\\n'* && "$DEPLOY_SSH_KEY" != *$'\n'* ]]; then
  printf '%b\n' "$DEPLOY_SSH_KEY" > "$key_file"
else
  printf '%s\n' "$DEPLOY_SSH_KEY" > "$key_file"
fi
chmod 600 "$key_file"

mkdir -p "$HOME/.ssh"
touch "$HOME/.ssh/known_hosts"
chmod 700 "$HOME/.ssh"

{
  echo "DEPLOY_SSH_KEY=$key_file"
} >> "${GITHUB_ENV:-/dev/stderr}"

echo "wrote deploy key to $key_file"
