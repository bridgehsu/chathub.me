# HX Translator — MVP 4 后台架构

> 配套 MVP4_PLAN。强约束：api-and-interface-design、security-and-hardening。

---

## 1. 技术栈
- Node.js + TypeScript + **Fastify**（REST）。
- **Prisma** ORM + **SQLite**（dev；Postgres-compatible schema）。
- 密码 hash：**Argon2id**（优先），依赖问题降级 bcrypt。
- Token：JWT（access）+ 随机 refresh（仅存 hash）。
- 校验：zod / Fastify schema（请求体/参数 schema 校验）。
- 测试：vitest（unit + integration via Fastify `inject`）。

## 2. 目录（apps/backend）
```
apps/backend/
├── prisma/schema.prisma         # schema（M4.2）
├── prisma/seed.ts               # 默认 tenant + admin（M4.2）
├── src/
│   ├── server.ts                # Fastify 实例 + 插件注册
│   ├── config.ts                # env 加载 + 校验（缺 key 启动失败）
│   ├── logger.ts                # 默认脱敏 logger
│   ├── db.ts                    # Prisma client 单例
│   ├── crypto/encryption.ts     # AES-256-GCM（M4.3）
│   ├── auth/                    # login/refresh/logout/me（M4.4）
│   ├── rbac/                    # requireAuth/requirePermission/matrix（M4.5）
│   ├── users/                   # 用户管理 API（M4.5）
│   ├── audit/                   # 审计 events/logs（M4.6）
│   └── routes/health.ts         # /health /version（M4.1）
├── .env.example                 # 示例（不提交真实 .env）
└── package.json
```

## 3. API 边界（第一版）
| Method Path | 说明 | 鉴权 |
|-------------|------|------|
| `GET /health` | 健康检查 | 公开 |
| `GET /version` | 版本 | 公开 |
| `POST /auth/login` | 登录 | 公开 |
| `POST /auth/refresh` | 刷新 token | refresh token |
| `POST /auth/logout` | 登出（revoke refresh） | access token |
| `GET /auth/me` | 当前用户 | access token |
| `GET /users` | 用户列表 | Admin / Manager(受限) |
| `POST /users` | 新建子账号 | Admin |
| `PATCH /users/:id` | 改角色/资料 | Admin |
| `POST /users/:id/disable` | 停用 | Admin |
| `GET /permissions` | 权限矩阵 | 认证用户（只读） |
| `POST /audit/events` | 写审计（metadata-only） | 认证用户 |
| `GET /audit/logs` | 查审计（按权限过滤） | Admin/Manager/Agent(范围不同) |
| `GET/PUT /settings` | 系统设置 | Admin（写）/ 认证（读） |

- 统一响应 envelope：`{ ok, data?, error? }`；错误码不泄漏实现细节。
- 全部写操作 / 敏感读操作返回前**先写审计**。
- 越权返回 **403** 并写审计（`*_DENIED`）。

## 4. 鉴权流程（概览，详见 AUTH_SPEC）
```
login(username,password)
  → 校验 password_hash(Argon2id)
  → 签发 access JWT(15m) + refresh(随机, 只存 hash, 7d)
  → 写 AUTH_LOGIN 审计
refresh(refresh_token)
  → 比对 token_hash + 未过期 + 未 revoke → 轮换 refresh（旧 revoke，发新）
logout(access)
  → revoke 当前 refresh → 写 AUTH_LOGOUT
me(access) → 返回 {user_id, role, tenant_id, permission_version}
```

## 5. config / key 管理
- `config.ts` 启动时校验必需 env：`HX_MASTER_KEY`（32 字节，base64）、`HX_JWT_SECRET`、`DATABASE_URL`。
- **缺任一 → 启动失败**（fail-fast，明确报错，不打印 key 值）。
- `.env` 不提交（`.gitignore`）；提供 `.env.example`（占位）。
- 生产预留：master key 由 KMS/Vault 注入；schema 含 `version` 支持 key rotation。

## 6. logger（默认脱敏）
- 统一 logger，写日志前过滤敏感字段：禁止打印 password、token、master key、`*_encrypted`、`*_hash` 原值、聊天正文。
- request id 注入每条日志；错误 handler 返回安全错误，详细堆栈仅本地 dev 级别。

## 7. 与客户端/后台前端的边界
- backend 只管账号/权限/审计/系统设置；**不接 WhatsApp、不接翻译、不接聊天内容**。
- Admin Web / Desktop 经 REST 调 backend；backend 不可用 → 前端降级错误态，不影响 WhatsApp/MVP3 本地功能。

## 8. 回滚
- backend 独立可下线；migration 版本化 + rollback；客户端 `HX_BACKEND_ENABLED=0` 回退 mock 登录。
