#!/usr/bin/env bash
#
# HX Translator 一键初始化脚本
# 作用：启用 pnpm → 安装依赖 → 生成后端 .env(含密钥)→ 初始化 SQLite 数据库 → seed 管理员
#
# 用法：
#   ./setup.sh            # 仅初始化(装依赖 + 建库 + seed)，不启动服务
#   ./setup.sh --start    # 初始化后再拉起 backend + admin-web
#   ./setup.sh --desktop  # 初始化后拉起 backend + 渲染层 + 弹出 Electron 桌面窗口
#
# 说明：
#   - 只依赖本地 SQLite 文件，无需外部数据库。
#   - 后端 tsx 不自动读 .env，本脚本会显式 source 后再跑 seed/服务。
#   - GOOGLE_TRANSLATE_API_KEY 可选(留空也能启动，只是真实翻译不可用)。

set -euo pipefail

# —— 定位仓库根目录(脚本所在目录) ——
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

BACKEND_DIR="$ROOT/apps/backend"
ENV_FILE="$BACKEND_DIR/.env"

log()  { printf '\033[1;36m[setup]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn ]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

# ——————————————————————————————————————————————
# 1. 准备 pnpm(优先 corepack，其次已装的 pnpm，最后 npx)
# ——————————————————————————————————————————————
setup_pnpm() {
  # 已有可用的 pnpm 就直接用(避免 corepack 强制 packageManager 里锁定的版本，
  # 该版本可能要求更高的 Node)。
  if command -v pnpm >/dev/null 2>&1 && pnpm -v >/dev/null 2>&1; then
    PNPM="pnpm"
    log "使用已安装的 pnpm $(pnpm -v)"
    return
  fi

  # 选择与当前 Node 兼容的 pnpm 大版本：Node<22.13 用 pnpm@10，否则用 11。
  local node_major node_minor pnpm_major
  node_major="$(node -p 'process.versions.node.split(".")[0]')"
  node_minor="$(node -p 'process.versions.node.split(".")[1]')"
  if [ "$node_major" -gt 22 ] || { [ "$node_major" -eq 22 ] && [ "$node_minor" -ge 13 ]; }; then
    pnpm_major="11"
  else
    pnpm_major="10"
    warn "当前 Node $(node -v) < v22.13，改用 pnpm@10(与 lockfile 9.0 兼容)"
  fi

  log "用 npm 安装 pnpm@${pnpm_major}…"
  npm install -g "pnpm@${pnpm_major}" >/dev/null 2>&1 || die "pnpm 安装失败，请手动：npm install -g pnpm@${pnpm_major}"
  # 关闭 pnpm 自动切换到 packageManager 锁定版本(否则会切回需要 Node22 的 11.7.0)
  pnpm config set manage-package-manager-versions false >/dev/null 2>&1 || true
  hash -r 2>/dev/null || true
  command -v pnpm >/dev/null 2>&1 && pnpm -v >/dev/null 2>&1 || die "pnpm 仍不可用"
  PNPM="pnpm"
  log "使用 pnpm $(pnpm -v)"
}

# ——————————————————————————————————————————————
# 2. 校验必要工具
# ——————————————————————————————————————————————
check_tools() {
  command -v node >/dev/null 2>&1 || die "未找到 node(需 >=20)"
  command -v openssl >/dev/null 2>&1 || die "未找到 openssl(用于生成密钥)"
  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$major" -ge 20 ] || die "Node 版本过低(当前 $(node -v))，需 >= 20"
}

# ——————————————————————————————————————————————
# 3. 安装依赖
# ——————————————————————————————————————————————
install_deps() {
  # 国内网络下 electron/二进制走镜像，避免 GitHub 下载 socket hang up
  export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://registry.npmmirror.com/-/binary/electron/}"
  log "安装依赖(pnpm install)…"
  # electron postinstall 失败不应阻断后端/后台的初始化，故容错处理
  $PNPM install || warn "pnpm install 有 postinstall 失败(通常是 electron 二进制)，稍后单独补装"

  # 确认 electron 二进制就绪；未就绪则用镜像补装(仅桌面客户端需要)
  local edir
  edir="$(find node_modules/.pnpm -maxdepth 2 -type d -name 'electron@*' 2>/dev/null | head -1)/node_modules/electron"
  if [ -n "$edir" ] && [ ! -d "$edir/dist" ]; then
    warn "electron 二进制未就绪，用镜像补装…"
    ( cd "$edir" && node install.js ) || warn "electron 补装失败(不影响 backend/admin-web，桌面客户端需手动补装)"
  fi
}

# ——————————————————————————————————————————————
# 4. 生成后端 .env(若不存在)
# ——————————————————————————————————————————————
ADMIN_PASSWORD=""
setup_env() {
  if [ -f "$ENV_FILE" ]; then
    log ".env 已存在，跳过生成：$ENV_FILE"
    # 尝试从已有 .env 读回 admin 密码用于结尾提示
    ADMIN_PASSWORD="$(grep -E '^HX_SEED_ADMIN_PASSWORD=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '"' || true)"
    return
  fi
  log "生成后端 .env 与随机密钥…"
  local master lookup jwt admin_pw
  master="$(openssl rand -base64 32)"      # 必须解码为 32 字节
  lookup="$(openssl rand -base64 32)"
  jwt="$(openssl rand -base64 48)"
  admin_pw="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
  ADMIN_PASSWORD="$admin_pw"

  cat > "$ENV_FILE" <<EOF
# 由 setup.sh 自动生成 —— 请勿提交
HX_MASTER_KEY="${master}"
HX_LOOKUP_KEY="${lookup}"
HX_JWT_SECRET="${jwt}"
DATABASE_URL="file:./dev.db"
PORT=4000
NODE_ENV=development
HX_CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174,http://localhost:5175,http://127.0.0.1:5175"
# 可选：真实 Google 翻译(留空后端也能启动)
GOOGLE_TRANSLATE_API_KEY=
# seed 用管理员初始密码
HX_SEED_ADMIN_PASSWORD="${admin_pw}"
HX_SEED_ADMIN_EMAIL="admin@hx.local"
EOF
  log "已写入 $ENV_FILE"
}

# ——————————————————————————————————————————————
# 5. 初始化数据库(prisma generate + migrate + seed)
#    tsx 不自动读 .env，这里显式 source 后再执行。
# ——————————————————————————————————————————————
init_db() {
  log "初始化数据库(Prisma / SQLite)…"
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a

  # 生产 schema 是 PostgreSQL（prisma/migrations = PG 方言）；本地 dev/test 走
  # prepare-sqlite.mjs 派生的 SQLite 影子 schema + SQLite 方言 Prisma Client。
  $PNPM --filter @hx/backend exec node scripts/prepare-sqlite.mjs
  log "同步数据库结构(db push, SQLite)…"
  $PNPM --filter @hx/backend exec prisma db push --schema prisma/schema.sqlite.prisma --skip-generate
  log "写入初始数据(tenant + admin + 权限矩阵 + 默认 DLP 策略)…"
  $PNPM --filter @hx/backend exec tsx prisma/seed.ts
}

# ——————————————————————————————————————————————
# 6. (可选)启动服务
# ——————————————————————————————————————————————
start_services() {
  log "启动后端(:4000) 与 后台 Web(:5173)…"
  set -a; . "$ENV_FILE"; set +a

  # 后端后台运行，前端前台运行；Ctrl-C 时一并结束后端
  $PNPM --filter @hx/backend dev &
  local backend_pid=$!
  trap 'kill "$backend_pid" 2>/dev/null || true' EXIT INT TERM
  sleep 2
  $PNPM --filter @hx/admin-web dev
}

# 端口是否已有进程监听
port_listening() { lsof -iTCP:"$1" -sTCP:LISTEN -nP >/dev/null 2>&1; }

# ——————————————————————————————————————————————
# 6b. (可选)启动 Electron 桌面客户端(--desktop)
#     后端 + 渲染层(vite) 后台运行，编译主进程后弹出 Electron 窗口。
# ——————————————————————————————————————————————
BACKEND_LOG="/tmp/hx-backend.log"
RENDERER_LOG="/tmp/hx-desktop-renderer.log"
DESKTOP_BACKEND_PID=""
DESKTOP_RENDERER_PID=""

desktop_cleanup() {
  [ -n "$DESKTOP_RENDERER_PID" ] && kill "$DESKTOP_RENDERER_PID" 2>/dev/null || true
  [ -n "$DESKTOP_BACKEND_PID" ]  && kill "$DESKTOP_BACKEND_PID"  2>/dev/null || true
  # 兜底清理后台残留(仅清本项目相关)
  pkill -f "tsx watch src/server.ts" 2>/dev/null || true
}

start_desktop() {
  set -a; . "$ENV_FILE"; set +a
  export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://registry.npmmirror.com/-/binary/electron/}"
  trap desktop_cleanup EXIT INT TERM

  # 1) 后端(:4000)：已在跑就复用，否则后台启动并等待就绪
  if port_listening 4000; then
    log "后端已在 :4000 运行，复用"
  else
    log "启动后端(:4000)…"
    : > "$BACKEND_LOG"
    $PNPM --filter @hx/backend dev > "$BACKEND_LOG" 2>&1 &
    DESKTOP_BACKEND_PID=$!
    local i
    for i in $(seq 1 30); do grep -q "Server listening" "$BACKEND_LOG" 2>/dev/null && break; sleep 1; done
    grep -q "Server listening" "$BACKEND_LOG" 2>/dev/null || warn "后端未见 listening 日志，继续(见 $BACKEND_LOG)"
  fi

  # 2) 编译 Electron 主进程/预加载(改了 electron/*.ts 需要)
  log "编译 Electron 主进程…"
  $PNPM --filter @hx/desktop build:main

  # 3) 渲染层 vite：已在跑就复用，否则后台启动并从日志解析实际端口
  local vite_url=""
  if port_listening 5175; then
    log "渲染层已在 :5175 运行，复用"
    vite_url="http://localhost:5175"
  else
    log "启动渲染层(vite)…"
    : > "$RENDERER_LOG"
    $PNPM --filter @hx/desktop dev > "$RENDERER_LOG" 2>&1 &
    DESKTOP_RENDERER_PID=$!
    local i
    for i in $(seq 1 30); do grep -qE "Local:\s+http" "$RENDERER_LOG" 2>/dev/null && break; sleep 1; done
    # 从 vite 日志解析实际端口(未必是 5175，被占用会自增)
    vite_url="$(grep -oE 'http://localhost:[0-9]+' "$RENDERER_LOG" | head -1)"
    [ -n "$vite_url" ] || { warn "未解析到渲染层地址，回退 5175(见 $RENDERER_LOG)"; vite_url="http://localhost:5175"; }
  fi
  log "渲染层地址 = ${vite_url}"

  # 4) 弹出 Electron 窗口(前台运行；Ctrl-C 或关窗后触发 cleanup)
  log "启动 Electron 桌面窗口…"
  VITE_DEV_SERVER_URL="$vite_url" $PNPM --filter @hx/desktop start
}

print_summary() {
  cat <<EOF

============================================================
 ✅ 初始化完成
============================================================
 后端地址   : http://localhost:4000
 后台 Web   : http://localhost:5173  (pnpm dev:admin)
 客户端     : pnpm dev:desktop  (Electron)

 管理员登录 :
   用户名   : admin
   密码     : ${ADMIN_PASSWORD:-见 apps/backend/.env 的 HX_SEED_ADMIN_PASSWORD}

 手动启动(注意后端需先加载 .env)：
   # 后端
   set -a; . apps/backend/.env; set +a; ${PNPM} --filter @hx/backend dev
   # 后台 Web
   ${PNPM} dev:admin
   # 桌面客户端(Electron 窗口，一条命令)
   ./setup.sh --desktop

 提示：真实翻译需在 apps/backend/.env 填 GOOGLE_TRANSLATE_API_KEY(可选)。
============================================================
EOF
}

main() {
  check_tools
  setup_pnpm
  install_deps
  setup_env
  init_db
  print_summary
  case "${1:-}" in
    --start)   start_services ;;
    --desktop) start_desktop ;;
  esac
}

main "$@"
