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
| `apps/admin-web` | 后台 Web（HX 后台）组件总览页 |
| `apps/desktop` | 客户端（Electron 外壳）组件总览页 |

## 命令
- `pnpm install`
- `pnpm typecheck` / `pnpm lint` / `pnpm build`
- `pnpm dev:admin`（后台 Web）/ `pnpm dev:desktop`（Electron 客户端）

> 红线：当前不接 WhatsApp/Telegram/Instagram、不接真实翻译/发送/鉴权/数据库/代理/指纹，不做 overlay 气泡翻译。
