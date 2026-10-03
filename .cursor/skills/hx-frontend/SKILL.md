---
name: hx-frontend
description: >-
  HX Admin Web (apps/admin) frontend conventions: pages/api/rbac, @hx/ui
  tokens, Vite routing, ApiClient, vitest. Use when editing admin, React
  pages, admin API clients, sidebar nav, or frontend UI in this monorepo.
---

# HX Frontend（Admin Web）规范

适用范围：`apps/admin/**`。UI / tokens / mock / types 内联在 `src/lib/hx/`（与桌面端解耦，改一端不影响另一端）。

## 目录与职责

| 路径 | 用途 |
|------|------|
| `src/app/` | 根组件 `App.tsx`、全局样式 |
| `src/pages/` | 一页一文件（功能页） |
| `src/components/` | 可复用 UI（登录、AsyncView 等） |
| `src/shell/` | 壳层导航 `AdminShell.tsx` |
| `src/lib/hx/` | 本端私有 `@hx/ui` / design-tokens / mock-data / shared-types |
| `src/api/` | `apiClient`、`*Api.ts`、`types.ts`、`errors.ts` |
| `src/auth/` | `AuthContext`、`rbac.ts`（仅 UI 能力） |
| `src/state/` | 导航等轻量状态 |
| `test/` | Vitest（`*.test.ts`，node 环境） |

## 必须遵守

1. **包名 / ESM**：`@hx/admin`；相对导入带 `.js` 后缀（如 `./errors.js`）。
2. **UI**：优先用 `@hx/ui`（解析到 `src/lib/hx/ui`）；布局色值用 design-tokens 的 `--hx-*`。改 `src/lib/hx/**` 只影响管理端。
3. **路由**：`BrowserRouter` + `useAdminNav` 用 URL 映射 `nav.active`；**不要**另起一套 `<Routes>` 分叉。新页面：在 `PATH_BY_NAV_KEY`、`src/lib/hx/mock-data` 的 `adminNavFull`、`AdminShell` 条件渲染、`navCaps` 四处对齐。
4. **RBAC**：`navCaps` / `can()` 只控制展示；真实权限以后端 `MONITOR_*` / `USERS_*` 等为准，不可只靠隐藏入口。
5. **API**：新接口写 `src/api/*Api.ts`，经 `apiClient`；类型放 `types.ts`，DTO **只含安全字段**（无 password_hash、聊天正文、明文 PII）。
6. **异步页**：优先 `useAsync` + `AsyncView` 处理 loading/error/empty/data。
7. **日志**：禁止打印 token、密码、响应体中的敏感字段。
8. **脚本**：在 `apps/admin` 下跑 `pnpm typecheck`；相关逻辑加 `test/*.test.ts`。

## 新增页面 checklist

```
- [ ] mock-data adminNavFull 增加 nav key（active）
- [ ] useAdminNav PATH_BY_NAV_KEY / NAV_KEY_BY_PATH
- [ ] rbac navCaps + AdminShell NAV_CAP_KEY + 条件渲染
- [ ] pages/XxxPage.tsx + api/*Api.ts + types
- [ ] 后端能力已存在或同步加 RBAC
```

## 反例

```tsx
// ❌ 在页面里直接 fetch + 手写 Authorization
// ✅ 使用 apiClient / *Api.ts

// ❌ 在 types 里加 raw_text / password_hash
// ✅ 只暴露展示用安全字段
```
