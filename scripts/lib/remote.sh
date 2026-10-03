# 供部署脚本 source。不要直接执行。
# 环境变量：
#   DEPLOY_HOST   默认 10.0.0.200
#   DEPLOY_USER   默认 root
#   DEPLOY_PORT   默认 22
#   DEPLOY_SSH_KEY  私钥文件路径（推荐）
#   SSH_PASSWORD    可选；仅当没有密钥时用 sshpass（禁止把密码写进仓库）

chatdb_remote_init() {
  DEPLOY_HOST="${DEPLOY_HOST:-10.0.0.200}"
  DEPLOY_USER="${DEPLOY_USER:-root}"
  DEPLOY_PORT="${DEPLOY_PORT:-22}"

  CHATDB_SSH_BASE=(
    ssh
    -p "$DEPLOY_PORT"
    -o StrictHostKeyChecking=accept-new
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts"
  )

  if [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
    if [[ ! -f "$DEPLOY_SSH_KEY" ]]; then
      echo "DEPLOY_SSH_KEY is not a file: $DEPLOY_SSH_KEY" >&2
      return 1
    fi
    CHATDB_SSH_BASE+=(-i "$DEPLOY_SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes)
    CHATDB_AUTH=key
  elif [[ -n "${SSH_PASSWORD:-}" ]]; then
    command -v sshpass >/dev/null 2>&1 || {
      echo "SSH_PASSWORD set but sshpass is not installed" >&2
      return 1
    }
    CHATDB_SSH_BASE=(
      sshpass -e
      ssh
      -p "$DEPLOY_PORT"
      -o PreferredAuthentications=password
      -o PubkeyAuthentication=no
      -o StrictHostKeyChecking=accept-new
      -o UserKnownHostsFile="$HOME/.ssh/known_hosts"
    )
    CHATDB_AUTH=password
  else
    CHATDB_SSH_BASE+=(-o BatchMode=yes)
    CHATDB_AUTH=agent
  fi
}

chatdb_ssh() {
  if [[ "${CHATDB_AUTH:-}" == "password" ]]; then
    SSHPASS="$SSH_PASSWORD" "${CHATDB_SSH_BASE[@]}" "$DEPLOY_USER@$DEPLOY_HOST" "$@"
  else
    "${CHATDB_SSH_BASE[@]}" "$DEPLOY_USER@$DEPLOY_HOST" "$@"
  fi
}

# 用法: chatdb_rsync SRC... DEST_RELATIVE_OR_ABSOLUTE
# DEST 写完整 user@host:path 时请用下面的 chatdb_rsync_to
chatdb_rsync_to() {
  local src="$1"
  local dest="$2"
  local ssh_e
  if [[ "${CHATDB_AUTH:-}" == "password" ]]; then
    ssh_e="sshpass -e ssh -p ${DEPLOY_PORT} -o PreferredAuthentications=password -o PubkeyAuthentication=no -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${HOME}/.ssh/known_hosts"
    SSHPASS="$SSH_PASSWORD" rsync -az -e "$ssh_e" "$src" "$DEPLOY_USER@$DEPLOY_HOST:$dest"
  elif [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
    ssh_e="ssh -p ${DEPLOY_PORT} -i ${DEPLOY_SSH_KEY} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${HOME}/.ssh/known_hosts"
    rsync -az -e "$ssh_e" "$src" "$DEPLOY_USER@$DEPLOY_HOST:$dest"
  else
    ssh_e="ssh -p ${DEPLOY_PORT} -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${HOME}/.ssh/known_hosts"
    rsync -az -e "$ssh_e" "$src" "$DEPLOY_USER@$DEPLOY_HOST:$dest"
  fi
}
