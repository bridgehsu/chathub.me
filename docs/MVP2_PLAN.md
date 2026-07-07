# HX Translator — MVP 2 方案（Electron + WhatsApp Web 登录壳）

> 版本：v1.0 · 日期：2026-06-29 · 阶段：MVP 2（仅登录壳 + WebContentsView 容器 + 只读 DOM 诊断采样）
> 配套：`MVP2_WEB_CONTENTS_VIEW_ARCHITECTURE.md`、`MVP2_SECURITY_BOUNDARY.md`、`MVP2_TEST_PLAN.md`
> 强约束 skills：electron-webview-architecture、platform-dom-adapter（仅采样）、privacy-redaction、send-guard、security-and-hardening、debugging-and-error-recovery、browser-testing-with-devtools、incremental-implementation

---

## 1. MVP 2 目标
做一个**安全、可诊断、可回滚**的 WhatsApp Web 登录壳，为 MVP 3 的 DOM Adapter 与「原气泡内部替换」做准备。

## 2. 范围（做什么）
- 在 Electron **主进程** 创建 WhatsApp **WebContentsView**，加载 `https://web.whatsapp.com`。
- 把该容器嵌入现有客户端**聊天区**对应区域；左侧平台栏 / 会话环境栏 / 右侧工具栏（React UI）保留。
- 扫码登录；独立 `persist:` session 分区；重启客户端保持登录态。
- 「清除 WhatsApp Session」开发控件（二次确认）。
- 加载/错误/崩溃状态展示；重新加载；DevTools（仅开发模式）。
- 当前 URL host / title / load 状态展示。
- **只读** DOM Adapter 诊断采样 → 输出 `DOM_DIAGNOSTIC.json`（仅计数与诊断，无聊天正文）。
- Send Guard 静态扫描门禁（无任何发送路径）。

## 3. 非范围（不做，留 MVP 3+）
不做：翻译、脱敏（运行时引擎）、气泡内容替换、消息入库、真实发送、后台账号系统、真实代理连接、真实指纹修改、Telegram/Instagram、真实 AI。

## 4. 为什么采用 WebContentsView（而非 `<webview>` / `BrowserView`）
- **`<webview>` tag**：Electron 官方已不建议使用（架构复杂、安全/性能问题多、生命周期与崩溃处理不可靠）。弃用。
- **BrowserView**：已被 `WebContentsView` 取代（deprecated 路线）。弃用。
- **WebContentsView（Electron ≥30，本项目 Electron 33）**：
  - 由**主进程统一管理**加载、刷新、DevTools、session、bounds，控制面更清晰。
  - 与 `BaseWindow` / `BrowserWindow.contentView` 组合，作为**独立 WebContents**挂在窗口视图树上，和 React 渲染层物理隔离。
  - 更现代、生命周期可控、崩溃可监听可回滚。

## 5. 架构总览
```
BrowserWindow (BaseWindow)
├─ contentView (root View)
│  ├─ React Renderer WebContents  ← 现有 HX UI（平台栏/环境栏/工具栏/聊天区占位框）
│  └─ WhatsApp WebContentsView    ← persist:hx-whatsapp-default，覆盖"聊天区"矩形
│        加载 https://web.whatsapp.com（只读诊断注入，无 DOM 改写）
└─ main 进程统一管理：bounds 同步 / reload / devtools / clearSession / status / diagnostic
```
- React 渲染层测量「聊天区」DOM 矩形 → 经 IPC 上报 → 主进程 `whatsappView.setBounds(rect)`。
- 容器之上**不叠加** overlay/遮罩/浮层；翻译/脱敏一律留待 MVP 3 在原气泡内部实现。

## 6. 阶段拆分与交付
| 子任务 | 交付 |
|--------|------|
| M2.0 | 4 份方案文档（本批） |
| M2.1 | WebContentsView 容器骨架（加载 + 嵌入 + 安全基线 + bounds 同步） |
| M2.2 | session 持久化 + 清除 Session（二次确认 + 诊断日志） |
| M2.3 | 加载/等待扫码/已登录/失败/网络错误/崩溃 状态 + 重载 + DevTools + URL/title/load 展示 |
| M2.4 | 只读 DOM 诊断采样 → `DOM_DIAGNOSTIC.json` |
| M2.5 | Send Guard 静态扫描门禁（禁止发送/插入/点击发送/Enter 自动发送） |
| M2.6 | 证据 + `MVP2_CHECKLIST.md` + `MVP2_ACCEPTANCE.json` + 4 张截图 |

## 7. 回滚方案
- WhatsApp 容器以**特性开关**包裹（`HX_WA_ENABLED`）：异常时关闭容器，客户端回退到 MVP 1 的 mock 聊天区（T3 状态），其余 UI 不受影响。
- 注入诊断脚本**版本化**（`adapterVersion`）+ 一键回滚到上一版；注入失败输出诊断 JSON，不静默。
- WebContentsView 接入为增量提交，可按 commit 回退；session 数据保留或单独清除。
- Send Guard 静态扫描为**硬门禁**：扫描命中即构建失败，阻止任何发送路径合入。

## 8. 红线（继续生效）
不接 Telegram/Instagram/翻译 API/真实 AI；不写发送/自动发送/真实鉴权/真实 DB/真实代理/真实指纹；不做真实翻译/脱敏/消息入库/气泡 DOM 替换；不用 overlay/遮罩/浮层；不修改 WhatsApp 气泡内容；不点击发送按钮；不模拟发送快捷键；不读取/导出真实敏感聊天；不把聊天正文写入普通日志。
