---
name: hx-desktop
description: >-
  HX Desktop (apps/desktop) Electron+Vite conventions: main/preload/renderer
  isolation, IPC hx:*, send-guard, redaction/DLP, ApiClient, WhatsApp
  WebContentsView. Use when editing desktop renderer, electron main/preload,
  WA integration, translation DOM, or desktop IPC.
---

# HX Desktop（桌面端）规范

适用范围：`apps/desktop/**`（含 `electron/` 与 `src/` renderer）。

## 进程边界（硬约束）

| 层 | 路径 | 允许 |
|----|------|------|
| Main | `electron/main.ts` 等 | Node、文件系统、WA 注入、redaction、send-guard、ffmpeg |
| Preload | `electron/preload.ts`、`wa-preload.ts` | 仅 `contextBridge` 暴露白名单 API |
| Renderer | `src/**` | React UI + `window.hx.*` + HTTP ApiClient；**无 Node** |

必须保持：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；**不要**使用 `<webview>`（WA 用 `WebContentsView`）。

## 必须遵守

1. **IPC 命名**：`hx:<domain>:<action>`（如 `hx:wa:open-environment`）。Renderer 只走 `window.hx`；禁止向页面暴露裸 `ipcRenderer`。
2. **类型**：`src/global.d.ts` 同步声明 `window.hx`；preload 与声明一致。
3. **构建**：Renderer Vite；Main/Preload 用 `electron/tsconfig.json` 编译到 `dist-electron/`（CommonJS）。相对导入在 renderer 侧带 `.js`。
4. **Send Guard**：改 WA 发送相关代码后，确认 `pnpm scan:send-guard`（`apps/desktop`）仍通过；禁止绕过 `wa-send-guard.ts` 直接模拟发送。
5. **隐私 / 脱敏**：聊天原文、敏感字段只在 main 侧脱敏链路处理；审计与 renderer 侧优先 **fingerprint / hash / 已脱敏文本**；禁止把明文聊天打进日志或 IPC 广播。
6. **API**：`src/api/apiClient.ts` + 领域 `*Api.ts`；token 刷新、401 事件 `hx-desktop:unauthorized`；主进程出站 URL 用 `resolveApiBaseUrl`（注意网关 `/api` 前缀）。
7. **UI**：使用本端 `src/lib/hx/`（`@hx/ui` / design-tokens / translation-core，与 Admin 解耦）；壳层在 `src/workspace/`。
8. **密钥**：后端 master key / Google key **永不**进 renderer、preload 或打包可读明文；仅 `VITE_*` 可进前端构建。
9. **测试**：main 逻辑放 `electron/__tests__/`；renderer 放 `src/**/*.test.ts`；改脱敏/发送守卫必补测。

## 改 WA / 翻译相关 checklist

```
- [ ] 逻辑放在正确进程（DOM/发送 → main；展示 → renderer）
- [ ] preload 白名单是否需扩展（尽量少）
- [ ] 无明文聊天日志 / 无禁用 IPC 泄露
- [ ] send-guard-scan 通过
- [ ] 对应 __tests__ 更新
```

## 反例

```ts
// ❌ preload: contextBridge.exposeInMainWorld("electron", { ipcRenderer })
// ✅ 仅暴露 hx.wa / hx.auth 等窄接口

// ❌ renderer 直接拼 WhatsApp 发送 DOM
// ✅ 经 send-guard / main 注入脚本
```
