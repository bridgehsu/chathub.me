# HX Translator — MVP 4 测试计划

> 强约束：rbac-audit、security-and-hardening、local-db-sync、debugging-and-error-recovery。

---

## 1. 测试类型
| 类型 | 内容 |
|------|------|
| 静态门禁 | typecheck / lint / build / send-guard 静态扫描 |
| 单元 | 加密模块、密码 hash、token、RBAC 矩阵、metadata 白名单过滤 |
| 集成 | Fastify `inject`：auth/users/audit/settings 端到端（内存或临时 SQLite） |
| 安全 | 越权 403 + 审计、登录枚举防护、metadata PII 注入被拒、缺 key 启动失败、日志无明文 |
| 迁移 | migration 可运行 + rollback 说明；seed 默认 tenant+admin |

## 2. 用例

### M4.1 skeleton
- `GET /health`→200；`GET /version`→版本；缺必需 env → 启动失败；logger 默认脱敏。

### M4.2 schema/migration
- `prisma migrate` 成功；seed 建默认 tenant + admin（密码来自 env）；唯一约束（username/email_hash per tenant）；索引存在。

### M4.3 encryption
- encrypt/decrypt 往返；IV 随机；篡改失败；缺 key 抛错；hashForLookup 确定性；日志无明文（断言）。

### M4.4 auth
- login 成功/失败（不暴露用户存在、恒定时延）；refresh 轮换；旧 refresh 失效；logout revoke；me 正确；过期 access 拒绝；permission_version 失效；login/logout 写审计。

### M4.5 rbac/users
- Admin 建/改/停用用户；Manager 只读团队；Agent 仅自己；Agent 越权 `POST /users`→403 + `USER_CREATE` deny 审计；`requirePermission` 矩阵覆盖。

### M4.6 audit
- `POST /audit/events` 注入 user/role/tenant；metadata 白名单过滤；**注入手机号/邮箱/聊天正文 → 被丢弃或事件拒绝**；`GET /audit/logs` 按角色过滤（Agent 仅自己、Manager 租户、Admin 全局）；默认不返回明文 metadata；append-only（无删除 API）。

### M4.7 admin web
- 五页接 backend；backend 不可用 → 错误态；不影响 WhatsApp；AI 不自动发送固定开启不可关闭。

### M4.8 desktop login
- 登录调 backend→工作台；me 恢复登录；logout 清 token；角色显示；`HX_BACKEND_ENABLED=0` 回退 mock；不影响 WhatsApp session/MVP3。

### M4.9 mvp3 audit metadata
- 气泡 enable/disable/restore/rescan → `POST /audit/events`（仅白名单 metadata）；断言**无聊天正文/PII/DOM/截图**上传；审计失败不阻断本地气泡功能。

## 3. 红线校验（贯穿）
- 无真实翻译/AI/发送/自动发送/消息入库/聊天正文上传。
- 审计/日志无 PII 原文；`.env`/key 不提交；密文/token/密码不入日志。

## 4. 三层根因（遇错必用）
L1 表象 → L2 直接根因 → L3 系统根因 → 修复 → 重验。

## 5. 通过标准
`MVP4_ACCEPTANCE.json` `overall=pass`，且 `no_whatsapp_chat_body_uploaded / audit_no_chat_text_uploaded / mvp3_audit_metadata_only / no_real_send_logic / no_auto_send_logic = true`；静态门禁 + 单元 + 集成全过。

## 6. 工具
- backend：vitest（unit + Fastify inject 集成）；临时 SQLite（`file::memory:` 或 tmp 文件）。
- 前端接入：现有 Vite/React；Playwright/手动核对错误态（不截 WhatsApp）。
