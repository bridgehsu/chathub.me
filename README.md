# HX Translator

多平台翻译客服工作台（Electron 客户端 + Web 后台 + Fastify 后端）。

参见 `docs/` 下的 PRD、架构、里程碑、UI 参考、安全合规文档。

## Monorepo

| 路径 | 说明 |
|------|------|
| `apps/backend` | 后端 API（Fastify + Prisma） |
| `apps/admin-web` | 后台 Web（HX 后台） |
| `apps/desktop` | 客户端（Electron 外壳） |
| `packages/*` | 共享包（design-tokens / ui / shared-types / mock-data / translation-core） |

## 本地开发

**环境要求**：Node.js >= 20、pnpm >= 10（生产建议 Node.js 22.13+、`pnpm@11.7.0`）

### 首次初始化

```bash
pnpm install
./setup.sh
```

`setup.sh` 会安装依赖、生成 `apps/backend/.env`、初始化数据库并 seed 管理员账号。也可按需使用：

- `./setup.sh --start` — 初始化后启动后端 + 后台 Web
- `./setup.sh --desktop` — 初始化后启动后端 + 桌面客户端

### 启动三个端（手动）

本地调试需同时运行 **后端**、**后台 Web**、**桌面客户端**，建议开多个终端：

```bash
# 终端 1 — 后端 API（:4000，需先加载 .env）
set -a; . apps/backend/.env; set +a; pnpm --filter @hx/backend dev

# 终端 2 — 后台 Web（:5174）
pnpm dev:admin

# 终端 3 — 桌面客户端渲染层（:5175）
pnpm --filter @hx/desktop build:main   # 首次或修改 electron/*.ts 后需编译
pnpm dev:desktop

# 终端 4 — 弹出 Electron 窗口（依赖终端 3 的 Vite 地址）
env -u ELECTRON_RUN_AS_NODE VITE_DEV_SERVER_URL=http://localhost:5175 pnpm --filter @hx/desktop start
```

| 端 | 地址 |
|----|------|
| 后端 API | http://localhost:4000 |
| 后端接口文档 | http://localhost:4000/docs |
| 后台 Web | http://localhost:5174 |
| 桌面渲染层 | http://localhost:5175 |

管理员初始密码见 `apps/backend/.env` 中的 `HX_SEED_ADMIN_PASSWORD`（用户名 `admin`）。

> **Electron 提示**：若 shell 中存在 `ELECTRON_RUN_AS_NODE=1`（部分 IDE 终端会设置），启动桌面窗口时需 `env -u ELECTRON_RUN_AS_NODE`，否则 `app.whenReady` 会报错。

### 其他命令

- `pnpm typecheck` / `pnpm lint` / `pnpm build`
- 后端 API 文档（Swagger UI）：启动 backend 后访问 http://localhost:4000/docs

---

## Backend（`apps/backend`）

基于 `Fastify + Prisma + TypeScript`。

### 目录说明

- `apps/backend/src/server.ts`：服务入口
- `apps/backend/src/config.ts`：环境变量校验
- `apps/backend/src/db.ts`：Prisma Client 单例
- `apps/backend/prisma/schema.prisma`：数据库 schema
- `apps/backend/prisma/seed.ts`：初始化 tenant / admin / 权限矩阵 / 默认 DLP policies

### 单独启动后端

在仓库根目录执行：

```bash
pnpm install
pnpm --filter @hx/backend dev
```

开发环境默认读取 `apps/backend/.env`。可先复制示例文件：

```bash
cp apps/backend/.env.example apps/backend/.env
```

### 环境变量

必须配置：

- `HX_MASTER_KEY`
- `HX_LOOKUP_KEY`
- `HX_JWT_SECRET`
- `DATABASE_URL`

可选：

- `PORT`
- `HX_CORS_ORIGINS`
- `GOOGLE_TRANSLATE_API_KEY`
- `NODE_ENV`

示例配置见 [`apps/backend/.env.example`](./apps/backend/.env.example)。

注意：

- `HX_MASTER_KEY` 必须是 `base64` 编码后的 32 字节
- 启动时会进行严格校验，缺失或非法值会直接失败

### 数据库

#### 生成 Prisma Client

```bash
pnpm --filter @hx/backend prisma:generate
```

#### 执行迁移

开发环境：

```bash
pnpm --filter @hx/backend prisma:migrate
```

生产环境建议使用 `prisma migrate deploy` 执行已有迁移，不要在生产库上跑交互式开发迁移。

#### 初始化数据

seed 需要额外提供管理员初始密码：

```bash
HX_SEED_ADMIN_PASSWORD=your-password pnpm --filter @hx/backend seed
```

可选指定管理员邮箱：

```bash
HX_SEED_ADMIN_EMAIL=admin@example.com
```

seed 会创建：默认 tenant、`admin` 用户、权限矩阵、默认 DLP policies。

### 构建与启动

```bash
pnpm --filter @hx/backend build
pnpm --filter @hx/backend start
```

服务默认监听 `HOST:$PORT`（`HOST` 默认 `0.0.0.0`，`PORT` 默认 `4000`）。

### 推荐部署流程

1. 准备 Node.js 22.13+ 和 `pnpm@11.7.0`
2. 配置生产环境变量
3. 准备数据库，并设置 `DATABASE_URL`
4. 安装依赖
5. 执行 Prisma migration
6. 必要时执行 seed
7. 构建后启动服务
8. 通过 `/health` 和 `/version` 做启动后验证

```bash
pnpm install
pnpm --filter @hx/backend prisma:generate
pnpm --filter @hx/backend build
pnpm --filter @hx/backend prisma:migrate
pnpm --filter @hx/backend start
```

生产若继续使用 SQLite，需自行评估单机持久化与备份；若切 PostgreSQL，应改用对应生产迁移方式，并在发布前完成备份与回滚检查。

### Docker Compose 部署

Docker 相关文件均在 `apps/backend/docker/`：

- [`apps/backend/docker/Dockerfile`](./apps/backend/docker/Dockerfile)
- [`apps/backend/docker/docker-compose.yml`](./apps/backend/docker/docker-compose.yml)
- [`apps/backend/docker/.env.docker.example`](./apps/backend/docker/.env.docker.example)
- [`apps/backend/bin/depoly.sh`](./apps/backend/bin/depoly.sh) — 部署到 `10.0.0.200`

本地 compose：

```bash
cd apps/backend/docker
cp .env.docker.example .env   # 或复用 ../.env
docker compose up -d --build
```

一键部署到 `10.0.0.200`（本机构建镜像 → 传到远端 → compose up）：

```bash
pnpm --filter @hx/backend deploy
```

可通过环境变量覆盖：`REMOTE_HOST` / `REMOTE_USER` / `REMOTE_DIR` / `SSH_PASSWORD`。

容器内会：构建 backend 镜像、启动时 `prisma db push`、运行 `node dist/src/server.js`、用 volume 持久化数据目录。

### 健康检查

- `GET /health`
- `GET /version`

这两个接口不需要鉴权，适合挂到负载均衡器或容器编排系统的健康检查中。

### 部署注意事项

- 当前 Docker Compose 默认方案使用 volume；若上 PostgreSQL，需确保 Prisma schema / 迁移与 `DATABASE_URL` 一致
- 后端启动前会校验密钥与数据库配置，配置不完整会直接退出
- Docker Compose 已将 `HOST` 设为 `0.0.0.0`；本地若只想回环监听，可改为 `127.0.0.1`
- 日志默认脱敏，但仍应避免把真实密钥写入环境、镜像或 shell 历史

---

## MinIO 匿名读

**先配置 MinIO 连接**

```shell
mc alias set myminio http://10.0.0.200:9000 root '<MINIO_ROOT_PASSWORD>'
```

**给 bucket 开公开读**

```shell
mc anonymous set download myminio/hx-translator
```

**验证**

```shell
mc anonymous get myminio/hx-translator
```

## 桌面端打包命令

```shell
bash bin/build.sh win
bash bin/build.sh mac-intel-dmg
bash bin/build.sh mac-arm-app
bash bin/build.sh all
```
