# HX Translator — MVP 2 WebContentsView 架构

> 配套 `MVP2_PLAN.md`。遵循 electron-webview-architecture 安全基线。

---

## 1. 视图树与进程分层

```
main 进程
 └─ BrowserWindow (= BaseWindow)
     contentView (root View)
       ├─ [base] React Renderer WebContents   // HX UI（已存在）
       │     preload: electron/preload.ts（最小 hx.* 只读元信息）
       └─ [child] WhatsApp WebContentsView      // 新增
             session: persist:hx-whatsapp-default
             preload: electron/wa-preload.ts（最小诊断桥，默认不暴露任何可改 DOM 能力）
             url: https://web.whatsapp.com
```

- **main**：创建/销毁 WhatsApp `WebContentsView`、`setBounds`、reload、openDevTools、clearStorageData、状态事件、注入只读诊断脚本。
- **React renderer**：仅 UI；测量聊天区矩形并上报；展示状态/诊断按钮；**不持有** WhatsApp WebContents 的任何危险句柄。
- **WhatsApp WebContents**：加载官方 web.whatsapp.com；HX 侧**只读诊断**，不改 DOM、不发送。

## 2. 安全基线（强制）
| 配置 | 值 | 适用 |
|------|----|------|
| `contextIsolation` | `true` | React renderer + WhatsApp view |
| `nodeIntegration` | `false` | 两者 |
| `sandbox` | `true` | 两者（WhatsApp view 必须 true） |
| `webSecurity` | `true` | 两者 |
| `webviewTag` | `false` | 主窗口（确认不使用 webview tag） |
| `BrowserView` | 不使用 | 用 WebContentsView 取代 |

## 3. 边界：WebContentsView 与主 UI
- WhatsApp 容器为**独立 WebContents**，与 React renderer 不共享 JS 上下文、不共享 session。
- 位置由 React 测量聊天区 rect → IPC `hx:wa:set-bounds` → main `view.setBounds()`；窗口 resize 时重算。
- React UI **不** overlay 在 WhatsApp 之上做翻译（红线）；仅在容器**外**（顶部语言条/工具栏）展示 HX 控件。
- 容器特性开关 `HX_WA_ENABLED`：关闭时回退 MVP 1 mock 聊天区。

## 4. session partition 设计
- 分区名：`persist:hx-whatsapp-default`（持久化）。
- 多账号预留：`persist:hx-whatsapp-<envId>`，每环境独立 cookie/storage/cache，互不串号。
- 重启后登录态保持（持久化 partition）。
- 清除：`session.clearStorageData()` + 二次确认 + 写诊断日志（无聊天正文）。

## 5. preload 注入边界
- WhatsApp view 的 `wa-preload.ts`：**默认不暴露任何 API**到页面（page 拿不到 HX 能力）。诊断通过 main 端 `webContents.executeJavaScript(readonlyScript, true)` 执行，结果仅回主进程。
- React 的 `preload.ts`：仅通过 `contextBridge` 暴露**白名单** `hx.wa.*`（见 §6），**不**暴露 `ipcRenderer`、`require`、`process`。

## 6. IPC 白名单（renderer ↔ main）
| channel | 方向 | 参数（schema 校验） | 说明 |
|---------|------|--------------------|------|
| `hx:wa:set-bounds` | R→M | `{x,y,width,height}` number | 同步聊天区矩形 |
| `hx:wa:reload` | R→M | — | 重新加载 |
| `hx:wa:open-devtools` | R→M | — | 仅 dev 模式生效 |
| `hx:wa:clear-session` | R→M(invoke) | `{confirm:true}` | 清除 session（已二次确认） |
| `hx:wa:get-status` | R→M(invoke) | — | 返回 `{state,urlHost,title}` |
| `hx:wa:run-diagnostic` | R→M(invoke) | — | 返回只读 `DOM_DIAGNOSTIC` |
| `hx:wa:status` | M→R(event) | `{state,urlHost,title}` | 加载/扫码/登录/错误/崩溃 推送 |

- 任何未列出的 channel 一律拒绝并记录（不透传任意 channel）。
- 无 `invoke(channel,...)` 通用桥。

## 7. DevTools 诊断方式
- 仅开发模式（`!app.isPackaged`）允许 `hx:wa:open-devtools` → `whatsappView.webContents.openDevTools({mode:'detach'})`。
- 监听 `did-start-loading` / `did-finish-load` / `did-fail-load` / `render-process-gone` / `page-title-updated` 派生状态事件。
- console/network 诊断经 DevTools 人工观察；HX 不抓取 console 内容入库。

## 8. DOM Adapter 诊断采样范围（只读）
- 通过 main 注入**版本化只读脚本**（`adapterVersion`），用 `querySelectorAll` 计数候选，不写 DOM、不取正文。
- 仅统计：是否进入主界面、候选消息气泡数、文本节点数、图片消息候选数、输入框候选数、发送按钮候选数、selector 命中摘要。
- 失败/失效 → `warnings`/`errors`，不静默。

## 9. 注入脚本版本化与回滚
- 诊断脚本带 `version` 字段；保留上一版本，可一键回滚；注入失败输出诊断 JSON。

## 10. 架构 JSON（对接 electron-webview-architecture 输出格式）
```json
{
  "layers": {
    "main": ["create/destroy WhatsApp WebContentsView", "setBounds", "reload", "openDevTools(dev)", "clearStorageData", "status events", "inject readonly diagnostic"],
    "preload_exposed_api": ["hx.wa.setBounds", "hx.wa.reload", "hx.wa.openDevTools", "hx.wa.clearSession", "hx.wa.getStatus", "hx.wa.runDiagnostic", "hx.wa.onStatus"],
    "renderer": ["measure chat-area rect", "render status/diagnostic controls", "no WhatsApp WebContents handle"]
  },
  "ipc_whitelist": ["hx:wa:set-bounds", "hx:wa:reload", "hx:wa:open-devtools", "hx:wa:clear-session", "hx:wa:get-status", "hx:wa:run-diagnostic", "hx:wa:status"],
  "session_partitions": ["persist:hx-whatsapp-default", "persist:hx-whatsapp-<envId>"],
  "injection_scripts": [{ "name": "wa-readonly-diagnostic", "version": "wa-diag-1.0.0", "rollbackable": true }],
  "security_flags": { "contextIsolation": true, "nodeIntegration": false, "sandbox": true, "webSecurity": true, "webviewTag": false }
}
```
