# HX Translator

多平台翻译客服工作台（Electron 客户端 + Web 后台）。当前阶段：**MVP 1 / T1 — 设计 token + 基础组件**。

参见 `docs/` 下的 PRD、架构、里程碑、UI 参考、安全合规文档。

## Monorepo

| 包 | 说明 |
|----|------|
| `packages/design-tokens` | 星空系列设计 token（CSS 变量，单一来源） |
| `packages/ui` | 基础组件库 + 组件总览页 Gallery |
| `packages/shared-types` | 共享类型 |
| `packages/mock-data` | 静态 mock 数据 |
| `apps/backend` | 后端 API（Fastify + SQLite） |
| `apps/admin-web` | 后台 Web（HX 后台） |
| `apps/desktop` | 客户端（Electron 外壳） |

## 本地开发

**环境要求**：Node.js >= 20、pnpm >= 10

### 首次初始化

```bash
pnpm install
./setup.sh
```

`setup.sh` 会安装依赖、生成 `apps/backend/.env`、初始化 SQLite 并 seed 管理员账号。也可按需使用：

- `./setup.sh --start` — 初始化后启动后端 + 后台 Web
- `./setup.sh --desktop` — 初始化后启动后端 + 桌面客户端

### 启动三个端（手动）

本地调试需同时运行 **后端**、**后台 Web**、**桌面客户端**，建议开三个终端：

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

## 其他命令

- `pnpm typecheck` / `pnpm lint` / `pnpm build`
- 后端 API 文档（Swagger UI）：启动 backend 后访问 http://localhost:4000/docs

> 红线：当前不接 WhatsApp/Telegram/Instagram、不接真实翻译/发送/鉴权/数据库/代理/指纹，不做 overlay 气泡翻译。




## MinIO匿名读

**先配置 MinIO 连接**
```shell
mc alias set myminio http://192.168.1.200:9000 root '<MINIO_ROOT_PASSWORD>'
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

