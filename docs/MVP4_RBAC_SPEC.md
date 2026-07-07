# HX Translator — MVP 4 RBAC 规范

> 强约束：rbac-audit。三角色：Admin / Manager / Agent。Admin 操作同样被审计。

---

## 1. 角色
- **Admin**：管理所有账号/权限/系统设置/审计；全局；全程审计。
- **Manager**：查看授权团队（MVP 4 先按 `tenant_id` 模拟范围）数据、分配会话、管理素材（后续）；可辅助子账号登录（后续）。
- **Agent**：只处理自己账号或被分配的会话；默认不可查看敏感原文。

## 2. 权限矩阵（capability × role）
| capability | Admin | Manager | Agent |
|------------|:-----:|:-------:|:-----:|
| `user.read` | ✅(全局) | ✅(团队只读) | ✅(仅自己) |
| `user.create` | ✅ | ❌ | ❌ |
| `user.update_role` | ✅ | ❌ | ❌ |
| `user.disable` | ✅ | ❌ | ❌ |
| `permission.read` | ✅ | ✅ | ✅ |
| `audit.read_global` | ✅ | ❌ | ❌ |
| `audit.read_scope` | ✅ | ✅(团队) | ❌ |
| `audit.read_self` | ✅ | ✅ | ✅(仅自己) |
| `audit.write_event` | ✅ | ✅ | ✅(metadata-only) |
| `settings.read` | ✅ | ✅ | ✅ |
| `settings.write` | ✅ | ❌ | ❌ |
| `view_raw_pii` | ✅ | ✅ | ❌(默认拒绝) |
| `account_env.assign` | ✅ | ✅(团队) | ❌ |

> 权限矩阵存 `Permission` 表（role × capability × allowed），seed 写入；`permission_version` 随矩阵变更递增（token payload 含版本，便于失效）。

## 3. 校验中间件
- `requireAuth`：校验 access token；注入 `req.user = {id, role, tenant_id, permission_version}`。
- `requirePermission(capability, scopeResolver?)`：
  1. 查角色是否拥有 capability；
  2. `scopeResolver` 决定资源归属：`self` / `tenant` / `global`；
  3. Agent 资源必须 `owner == self` 或被分配；Manager 限 `tenant`；Admin 全局。
  4. 不满足 → **403** + 写 `*_DENIED` 审计（含 actor/capability/target/reason_code）。

## 4. 资源归属规则
- `GET /users`：Admin→全租户；Manager→本租户只读；Agent→仅返回自己。
- `GET /audit/logs`：Admin→全局；Manager→本租户；Agent→仅自己事件。
- `view_raw_pii`（敏感原文，MVP 4 仅占位接口）：Agent → 直接 403 + `SENSITIVE_VIEW_DENIED`；Admin/Manager → `SENSITIVE_VIEW_ALLOWED`（需 reason_code）。

## 5. 高危操作 reason_code
导出 / 查看敏感原文 / 删除 / 改角色 / 配置代理 必须带 reason_code（如 `ROLE_CHANGE`、`VIEW_RAW_PII`、`EXPORT_CONTACT`）。无 reason_code → 拒绝。

## 6. 禁止
- 任何角色绕过审计（含 Admin）。
- Agent 访问他人会话；Manager 越授权范围。
- 普通用户删除/修改审计日志。
- 高危操作无 reason_code。

## 7. 验收（对接 rbac-audit）
- 三角色边界测试强制（Agent 越权 403、Manager 限范围、Admin 全局且被审计）。
- 权限拒绝产生审计记录。
- 高危操作带 reason_code。
- 审计 append-only、普通用户不可删。

```json
{ "actor": {"id":"u1","role":"agent"}, "action":"user.read", "target_scope":"self", "decision":"allow", "reason_code":"", "audited": true, "append_only": true }
```
