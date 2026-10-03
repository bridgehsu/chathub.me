---
name: hx-backend
description: >-
  HX backend (apps/backend) conventions: Fastify routes, Prisma, Zod, JWT/RBAC,
  audit metadata-only, env secrets, OpenAPI, vitest inject. Use when editing
  backend routes, prisma schema, auth, rbac, audit, translation, or monitor APIs.
---

# HX Backend 规范

适用范围：`apps/backend/**`。

## 目录与职责

| 路径 | 用途 |
|------|------|
| `src/server.ts` | Fastify 组装、CORS、错误处理、注册路由 |
| `src/<domain>/routes.ts` | 领域路由（auth、users、monitor…） |
| `src/auth/` | 登录、JWT、`requireAuth` |
| `src/rbac/` | `matrix.ts` 能力表、`requirePermission` |
| `src/common/audit.ts` | 审计写入与 metadata 消毒 |
| `src/common/config.ts` | Zod 校验环境变量 |
| `src/common/db.ts` | Prisma 单例 `getPrisma()` |
| `prisma/` | schema、migrations、seed（勿提交 `*.db` / `*.tmp`） |
| `scripts/` | `prepare-sqlite.mjs` 等正式工具 |
| `bin/deploy.sh` | Docker 远程部署 |
| `docker/` | Dockerfile、compose |
| `test/` | `app.inject()` 集成测试 |
| `storage/` | 本地 TTS 等运行时产物（gitignore） |

## 必须遵守

1. **ESM / 导入**：`module: NodeNext`；相对路径必须带 `.js`（`from "../common/db.js"`）。
2. **路由导出**：`export async function xxxRoutes(app: FastifyInstance)`，在 `server.ts` `app.register`；路径为根级（`/auth/login`、`/monitor/devices`），**不要**默认挂 `/api`（网关再加前缀）。
3. **鉴权链**：需要登录用 `requireAuth`；需要能力用 `requirePermission("CAP")`。新能力先写入 `rbac/matrix.ts`，并考虑 seed/权限表。
4. **校验**：请求体用 Zod；失败返回统一 envelope，带 `reqId`。
5. **响应**：`{ ok: true, data }` / `{ ok: false, error, reqId }`；对外字段倾向 **snake_case**。
6. **Prisma**：改 schema 必加 migration；查询用显式 `select`，勿把 hash/密文整行返回客户端。
7. **审计**：业务写操作调用 `writeAudit`；metadata **禁止**聊天正文、token、密码、DOM HTML；沿用 `common/audit.ts` 白名单/禁词。
8. **密钥**：`HX_*`、`GOOGLE_TRANSLATE_API_KEY`、enrollment token 等只存在于后端 env；日志与 API **永不回传**明文密钥。
9. **错误处理**：全局 handler 不向客户端泄露 stack；500 用 `internal_error`。
10. **翻译/监控入参**：禁止原始消息字段（见 `translation/sanitize.ts` 同类禁词）；敏感内容检测失败要 400 并审计。

## 新增 API checklist

```
- [ ] routes.ts + server.ts register
- [ ] Zod schema + 统一 envelope
- [ ] requireAuth / requirePermission
- [ ] Prisma model + migration（如需）
- [ ] writeAudit（写操作）
- [ ] OpenAPI paths（若项目已登记该域）
- [ ] test/*.test.ts 用 buildServer + inject
```

## 反例

```ts
// ❌ reply.send(err.stack)
// ✅ reply.status(500).send({ ok: false, error: "internal_error", reqId: req.id })

// ❌ 返回 passwordHash / agentToken 明文
// ✅ select 安全字段；token 仅注册时一次性返回
```
