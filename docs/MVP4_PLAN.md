# HX Translator — MVP 4 方案（后台 Auth / RBAC / 审计 / 加密存储）

> 版本：v1.0 · 日期：2026-06-29 · 阶段：MVP 4
> 配套：BACKEND_ARCHITECTURE / RBAC_SPEC / AUTH_SPEC / AUDIT_SPEC / ENCRYPTION_SPEC / TEST_PLAN
> 强约束 skills：rbac-audit、local-db-sync、security-and-hardening、api-and-interface-design

---

## 1. 目标
建立 HX Translator 后台基础能力：客户端用后台创建的子账号登录；具备 Admin/Manager/Agent 权限、操作日志（审计）、系统设置、字段级加密存储。

## 2. 范围（做什么）
- `apps/backend`：Node + TypeScript + Fastify + Prisma + SQLite（Postgres-compatible schema）。
- Auth：账号密码登录、access/refresh token、登出失效、`/auth/me`。
- RBAC：三角色 + 权限校验 middleware；权限拒绝写审计。
- 审计：`audit_logs` 表 + API；**metadata-only**，加密存储，append-only。
- 加密：AES-256-GCM 字段级加解密 + hashForLookup；master key 缺失则启动失败。
- 后台五页接入 backend（mock→real）。
- 客户端登录改为调用 backend。
- MVP 3 气泡操作接入审计（**仅 metadata**）。

## 3. 非范围（继续禁止）
不做真实翻译/Google Cloud Translation/真实 AI/真实发送/自动发送；不上传 WhatsApp 聊天正文；不做消息入库；不做真实客户数据同步；不接 Telegram/Instagram；不改 MVP 3 气泡替换核心逻辑（除接审计 metadata）。

## 4. 为什么 SQLite 起步 + 如何预留 PostgreSQL
- **SQLite 起步**：本机开发简单、快速闭环、便于测试、零外部依赖。
- **Postgres 预留**：Prisma `provider` 仅切换 datasource；schema 设计约束：
  - 主键用 `String @id`（cuid/uuid），不依赖自增整型语义差异；
  - 时间用 `DateTime`（Prisma 跨库一致）；
  - 枚举用 `String` + 应用层校验（SQLite 无原生 enum；Postgres 可后续升 enum）；
  - JSON 敏感数据**不**用 SQLite 的弱 JSON，统一存**加密 blob 字符串**（`*_encrypted`）；
  - 索引显式声明（`@@index`），命名 snake_case（`@@map`/`@map` 映射 Postgres 友好表/列名）；
  - 不使用 SQLite 特有函数/类型；迁移脚本版本化 + rollback 说明。

## 5. 阶段拆分
| 子任务 | 交付 |
|--------|------|
| M4.0 | 7 份方案文档（本批） |
| M4.1 | Backend skeleton（Fastify/health/version/config/env 校验/Prisma/脱敏 logger/error handler/request id） |
| M4.2 | Prisma schema + migration + seed（默认 tenant + admin） |
| M4.3 | Encryption module（encryptJson/decryptJson/hashForLookup + 单测） |
| M4.4 | Auth API（login/refresh/logout/me + 测试） |
| M4.5 | RBAC middleware + User management API |
| M4.6 | Audit API（events/logs，metadata-only 加密） |
| M4.7 | Admin Web 接入 backend（五页） |
| M4.8 | Desktop 登录接入 backend |
| M4.9 | MVP 3 审计 metadata 接入 |
| M4.10 | 验收（CHECKLIST + ACCEPTANCE） |

## 6. 禁止上传的数据（贯穿）
聊天正文、联系人姓名、手机号/邮箱/地址/银行卡/加密货币地址/助记词原文、截图、DOM HTML、输入框内容原文。审计与同步**只允许 metadata**（见 AUDIT_SPEC）。

## 7. 回滚方案
- backend 为独立 `apps/backend`，可整体下线/回退；客户端/后台在 backend 不可用时**降级显示错误态**，不影响 WhatsApp 功能与 MVP 3 本地能力。
- Prisma migration 版本化，每个 migration 提供 rollback 说明（down）。
- 客户端登录可特性开关回退 mock 登录（`HX_BACKEND_ENABLED`）。
- MVP 3 审计接入为 best-effort：审计失败不阻断本地气泡功能。
