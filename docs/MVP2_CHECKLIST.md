# MVP 2 走查清单 — WhatsApp WebContentsView 登录壳

> 范围：登录壳 + WebContentsView 容器 + session 持久化 + 状态/错误 + 只读 DOM 诊断 + Send Guard 静态门禁。
> 红线：不翻译/不脱敏/不替换气泡/不入库/不发送/不改 DOM/不 overlay。

## M2.1 容器骨架
- [x] 主进程创建 WhatsApp WebContentsView（非 <webview>、非 BrowserView）
- [x] 加载 https://web.whatsapp.com（UA 规范化为现代 Chrome，避免「浏览器不支持」）
- [x] 嵌入聊天区对应区域（中列+右聊天，1fr）；保留平台栏/环境栏/工具栏
- [x] 替换 T2/T3 mock 聊天区（WA 模式）；纯浏览器/`?mock` 回退 MVP 1 mock
- [x] 安全基线：contextIsolation✓ nodeIntegration✗ sandbox✓ webSecurity✓ webviewTag✗
- [x] preload 仅暴露最小 `hx.wa.*` 白名单；renderer 不持危险句柄
- [x] 主进程统一管理 加载/刷新/DevTools/session/bounds

## M2.2 登录态与 session 持久化
- [x] 独立 session partition `persist:hx-whatsapp-default`
- [x] 持久化存储落盘（Cookies/IndexedDB(https_web.whatsapp.com)/Local Storage/Service Worker），跨重启保留
- [x] 「清除会话」控件 + 二次确认（window.confirm）
- [x] 清除写诊断日志（仅动作+时间，无聊天正文）
- [x] 不接后台账号系统
- [~] 登录后免扫码恢复：存储层持久化已验证；端到端「已登录免扫码」需用户手机扫码一次（无法代为完成）

## M2.3 加载/错误状态
- [x] 加载中 / 已加载（等待扫码或已登录由诊断区分）
- [x] 登录失败 / 网络错误（did-fail-load → error 态）
- [x] 页面崩溃（render-process-gone → crashed 态）
- [x] 重新加载按钮；DevTools 按钮（仅开发模式 main 端放行）
- [x] 展示 URL host / title / load 状态
- [x] 不读取聊天正文

## M2.4 只读 DOM 诊断采样
- [x] 版本化只读脚本（wa-diag-1.0.0），main 端 executeJavaScript 注入
- [x] 统计：主界面是否加载/消息气泡/文本节点/图片/输入框/发送按钮 候选数 + selector 命中
- [x] 输出 DOM_DIAGNOSTIC.json（仅白名单字段）
- [x] 不修改 DOM / 不替换气泡 / 不脱敏 / 不翻译 / 不点击发送 / 不插入 / 不采集正文 / 不写正文入日志
- [x] no_dom_mutation_confirmed / no_send_action_confirmed = true

## M2.5 Send Guard 静态门禁
- [x] 扫描发送按钮点击 / 模拟 Enter 发送 / 写入 WhatsApp 输入框（整文件共现，跨行有效）
- [x] 命中即构建失败（已接入根 build：`node scripts/send-guard-scan.mjs && pnpm -r build`）
- [x] 负向验证：植入违规 → 扫描 FAIL（exit 1）；移除 → PASS
- [x] 不误伤 IPC 的 webContents.send 与只读诊断（diagnostic.ts 仅 selector 计数，未命中）
- [x] T2/T3 mock「确认发送」仍只关闭弹窗，无真实发送

## M2.6 证据与门禁
- [x] docs/evidence/mvp2-whatsapp-loading.png（HX 外壳 + WA 控制条）
- [x] docs/evidence/mvp2-whatsapp-qr-or-logged-in.png（WhatsApp 扫码登录二维码）
- [x] docs/evidence/mvp2-whatsapp-diagnostics.png（只读诊断面板 + JSON）
- [x] docs/evidence/mvp2-session-restore.png（重启后从持久分区重载）
- [x] docs/evidence/DOM_DIAGNOSTIC.json（白名单字段，无正文）
- [x] docs/evidence/send_guard_static_scan.json（pass）
- [x] pnpm typecheck / lint / build 全绿
- [x] 本机 desktop 启动 + WhatsApp 容器加载 + 扫码页可见 + 只读诊断运行

## 红线核对
- [x] 无 overlay/遮罩/浮层；无气泡 DOM 替换；无 DOM 修改
- [x] 无翻译 API / 无真实 AI / 无发送 / 无自动发送 / 无输入框插入 / 无发送按钮点击
- [x] 聊天正文不入任何日志；URL 仅 host；诊断仅计数
