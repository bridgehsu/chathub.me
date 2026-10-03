# ChatDB

多平台翻译客服工作台。各工程**独立** `package.json`，分别安装与启动。

## 仓库结构

```
apps/
  backend/     # API（Fastify + Prisma）  cd apps/backend && pnpm …
  admin/       # 管理后台                 cd apps/admin && pnpm …
  desktop/     # Electron 客户端          cd apps/desktop && pnpm …
docs/          # VitePress 文档           cd docs && pnpm …
config/        # 共享 tsconfig / eslint / prettier（被各工程引用）
scripts/       # 一键初始化 ./scripts/setup.sh
```

## 首次初始化

```bash
./scripts/setup.sh
# 可选：--start（后端+管理端） / --desktop（后端+桌面）
```

脚本会在 `apps/backend`、`apps/admin`、`apps/desktop`、`docs` 各自执行 `pnpm install`。

## 分端开发

```bash
# 后端 :4000
cd apps/backend
set -a; . .env; set +a
pnpm dev

# 管理端 :5174
cd apps/admin && pnpm dev

# 桌面端
cd apps/desktop
pnpm build:main    # 改 electron 后
pnpm dev:full      # 或 pnpm dev + 另开窗口 pnpm start

# 文档站
cd docs && pnpm dev
```

| 端 | 地址 |
|----|------|
| 后端 API | http://localhost:4000 |
| API 文档 | http://localhost:4000/docs |
| 管理端 | http://localhost:5174 |
| 桌面渲染层 | http://localhost:5175 |

管理员见 `apps/backend/.env` 的 `HX_SEED_ADMIN_PASSWORD`（用户名 `admin`）。

## Backend 常用命令

```bash
cd apps/backend
pnpm prisma:generate
pnpm prisma:migrate
HX_SEED_ADMIN_PASSWORD=your-password pnpm seed
pnpm build && pnpm start
pnpm deploy          # Docker 部署到 10.0.0.200
```

Docker 文件在 `apps/backend/docker/`（构建上下文为 `apps/backend`）。

健康检查：`GET /health`、`GET /version`。

## 桌面端

```bash
cd apps/desktop
pnpm scan:send-guard   # Send Guard 静态扫描
pnpm build
bash bin/build.sh win  # 等打包目标
```

## Docs

```bash
cd docs
pnpm dev
pnpm build
```

## MinIO 匿名读

```shell
mc alias set myminio http://10.0.0.200:9000 root '<MINIO_ROOT_PASSWORD>'
mc anonymous set download myminio/chatdb
mc anonymous get myminio/chatdb
```
