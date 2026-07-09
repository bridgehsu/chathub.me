# HX Translator Backend

`apps/backend` 是 HX Translator 的后端服务，基于 `Fastify + Prisma + TypeScript`。

## 目录说明

- `src/server.ts`：服务入口
- `src/config.ts`：环境变量校验
- `src/db.ts`：Prisma Client 单例
- `prisma/schema.prisma`：数据库 schema
- `prisma/seed.ts`：初始化 tenant / admin / 权限矩阵 / 默认 DLP policies

## 本地开发

在仓库根目录执行：

```bash
pnpm install
pnpm --filter @hx/backend dev
```

开发环境默认会读取 `apps/backend/.env`。可先复制示例文件：

```bash
cp apps/backend/.env.example apps/backend/.env
```

## 环境变量

必须配置以下变量：

- `HX_MASTER_KEY`
- `HX_LOOKUP_KEY`
- `HX_JWT_SECRET`
- `DATABASE_URL`

可选变量：

- `PORT`
- `HX_CORS_ORIGINS`
- `GOOGLE_TRANSLATE_API_KEY`
- `NODE_ENV`

示例配置见 [`.env.example`](./.env.example)。

注意：

- `HX_MASTER_KEY` 必须是 `base64` 编码后的 32 字节
- 启动时会进行严格校验，缺失或非法值会直接失败

## 数据库

当前仓库支持 Prisma migration 和 seed。

### 生成 Prisma Client

```bash
pnpm --filter @hx/backend prisma:generate
```

### 执行迁移

开发环境可以使用：

```bash
pnpm --filter @hx/backend prisma:migrate
```

生产环境建议使用 `prisma migrate deploy` 方式执行已存在的迁移，不要在生产库上跑交互式开发迁移。

### 初始化数据

seed 需要额外提供管理员初始密码：

```bash
HX_SEED_ADMIN_PASSWORD=your-password pnpm --filter @hx/backend seed
```

可选指定管理员邮箱：

```bash
HX_SEED_ADMIN_EMAIL=admin@example.com
```

seed 会创建：

- 默认 tenant
- `admin` 用户
- 权限矩阵
- 默认 DLP policies

## 构建与启动

### 构建

```bash
pnpm --filter @hx/backend build
```

### 启动

```bash
pnpm --filter @hx/backend start
```

服务默认监听 `HOST:$PORT`，其中 `HOST` 当前默认是 `0.0.0.0`，`PORT` 默认是 `4000`。

## 推荐部署流程

1. 准备 Node.js 22.13+ 和 `pnpm@11.7.0`
2. 配置生产环境变量
3. 准备数据库，并设置 `DATABASE_URL`
4. 安装依赖
5. 执行 Prisma migration
6. 必要时执行 seed
7. 构建后启动服务
8. 通过 `/health` 和 `/version` 做启动后验证

### 推荐命令顺序

```bash
pnpm install
pnpm --filter @hx/backend prisma:generate
pnpm --filter @hx/backend build
pnpm --filter @hx/backend prisma:migrate
pnpm --filter @hx/backend start
```

生产环境如果继续使用 SQLite 需要自行评估单机持久化和备份策略；如果后续切换 PostgreSQL，则应改用对应的生产迁移方式，并在发布前先完成备份和回滚检查。

## Docker Compose 部署

仓库当前的 Prisma schema 仍然是 `sqlite`，所以这里提供的是“容器内 SQLite + 持久化 volume”的可运行方案。

### 文件

- [`Dockerfile`](./Dockerfile)
- [`docker-compose.yml`](./docker-compose.yml)
- [`.env.docker.example`](./.env.docker.example)

### 使用方式

```bash
cd apps/backend
cp .env.docker.example .env
docker compose up -d --build
```

### 重置管理员密码

在当前 `docker compose` 项目目录执行：

```bash
NEW_PASS='your-new-password' ./bin/reset-admin-password.sh
```

也可以把密码作为第一个参数传入：

```bash
./bin/reset-admin-password.sh 'your-new-password'
```

### 容器内执行的内容

- 构建 backend 镜像
- 启动时执行 `prisma migrate deploy`
- 启动 `node dist/src/server.js`
- 使用 volume 持久化 SQLite 数据文件

## 健康检查

- `GET /health`
- `GET /version`

这两个接口不需要鉴权，适合挂到负载均衡器或容器编排系统的健康检查中。

## 部署注意事项

- 当前仓库的可运行 Docker Compose 方案使用 SQLite volume；如果你要上 PostgreSQL，需要先把 Prisma schema 和迁移切到 Postgres
- 后端启动前会校验密钥与数据库配置，配置不完整会直接退出
- 后端监听地址由 `HOST` 控制，Docker Compose 已显式设置为 `0.0.0.0`；如果本地只想回环监听，可以手动把 `HOST` 改成 `127.0.0.1`
- 日志默认脱敏，但仍应避免把真实密钥写入环境、镜像或 shell 历史
