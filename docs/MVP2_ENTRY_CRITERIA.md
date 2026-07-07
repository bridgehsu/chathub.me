# HX Translator — MVP 2 准入清单（Entry Criteria）

> MVP 2 = Electron + WhatsApp WebView（登录壳 + WebView 容器 + DOM Adapter 仅诊断采样）。
> 全部满足后方可进入 MVP 2 实现。

## A. 闸门（必须为真）
| # | 准入条件 | 当前状态 |
|---|----------|----------|
| 1 | MVP 1 全部验收 pass（T1/T2/T3 + 最终验收） | ✅ 已满足（见 MVP1_FINAL_ACCEPTANCE.json） |
| 2 | git 工作树干净 | ✅ 满足（提交后） |
| 3 | UI 不再大范围变动（仅在 WebView 接入处增量改） | ✅ MVP 1 已定稿，承诺仅增量 |
| 4 | 确认 WebView 容器选型 | ⏳ 待确认（推荐 `<webview>`，见 OPEN_QUESTIONS Q1） |
| 5 | 确认 WhatsApp Web 登录壳第一阶段范围 | ⏳ 待确认（仅扫码登录 + 原生收发不破坏） |
| 6 | 确认 MVP 2 只做登录壳和 WebView 容器，不接真实翻译 | ⏳ 待确认（翻译留 MVP 3） |
| 7 | 确认 DOM Adapter 只做诊断采样，不做气泡替换 | ⏳ 待确认（采样 → 诊断 JSON；替换留 MVP 3） |
| 8 | 确认气泡替换进入 MVP 3 | ⏳ 待确认 |
| 9 | 确认不使用 overlay / 遮罩方案 | ✅ 永久红线，已固化 |
| 10 | 确认本机测试账号和测试环境 | ⏳ 待提供（一个可扫码的 WhatsApp 测试号 + macOS 真机） |
| 11 | 确认 Chrome DevTools / Playwright MCP 可用 | ✅ 本会话已验证 Playwright 可用；Chrome DevTools MCP 已注册 |
| 12 | 确认所有 WebView 变更必须可回滚 | ✅ 架构已规定注入脚本版本化 + adapterVersion 回滚 |

## B. MVP 2 范围界定（建议，待用户确认）
**做**：
- Electron `<webview>` 加载 `https://web.whatsapp.com`（独立 session 分区 / preload 最小桥）。
- 扫码登录；保证原生交互不被破坏（滚动/点击/复制/图片/引用/表情/发送/状态）。
- 多账号会话环境 session 隔离（cookie/storage/代理参数注入，按合规边界）。
- `WhatsAppAdapter` 骨架：**仅诊断采样**（多 selector fallback、MutationObserver、方向/类型识别、指纹去重、失效输出诊断 JSON）。

**不做**（留后续）：
- 不替换气泡文本、不接翻译 API、不做发送保护逻辑改写（MVP 3）。
- 不接后台真实 DB / 鉴权（MVP 4）。

## C. 红线（MVP 2 继续遵守）
- 不绕过平台风控/安全检测；指纹/代理仅合规隔离。
- DOM Adapter 不静默丢消息；selector 失效产出诊断 JSON。
- 任何注入脚本版本化、可回滚；WebView 安全基线（contextIsolation 开 / nodeIntegration 关 / sandbox / IPC 白名单）。
- 翻译/AI 内容**永不自动发送**（Send Guard 红线跨阶段保持）。

## D. 进入 MVP 2 前需用户拍板的问题
1. **WebView 容器**：采用推荐的 `<webview>`？（OPEN_QUESTIONS Q1，默认 `<webview>`）
2. **MVP 2 范围**：是否同意「仅登录壳 + WebView 容器 + Adapter 诊断采样，不接翻译/不替换气泡」？
3. **测试账号/环境**：提供一个可扫码的 WhatsApp 测试号 + 一台 macOS 真机用于真机验收。
4. **解除限制**：MVP 2 需解除「不接 WhatsApp WebView」「不实现 DOM Adapter（诊断采样部分）」两项；其余红线（翻译/发送/鉴权/DB/气泡替换/overlay）继续生效。
