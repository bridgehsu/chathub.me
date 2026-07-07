# HX Translator — MVP 2 测试计划

> 配套 `MVP2_PLAN.md`。强约束 skills：browser-testing-with-devtools、debugging-and-error-recovery、send-guard、privacy-redaction

---

## 1. 环境
- macOS 真机（本机），Electron 33，完整 electron 二进制。
- WhatsApp **测试账号**扫码登录；**只用测试聊天**，不使用真实敏感客户数据。

## 2. 测试类型
| 类型 | 内容 |
|------|------|
| 静态门禁 | typecheck / lint / build；Send Guard 静态扫描 |
| 安全审计 | 安全基线配置核对（contextIsolation/nodeIntegration/sandbox/webSecurity/webviewTag）；IPC 白名单越界拒绝 |
| 功能(真机) | 容器加载、扫码登录、session 恢复、状态、清除 session、DevTools、只读诊断 |
| 红线校验 | 无 DOM 改写、无发送路径、无聊天正文入日志、无 overlay |

## 3. 用例

### 3.1 容器加载（M2.1）
- 启动 desktop → WhatsApp WebContentsView 加载 `web.whatsapp.com`，嵌入聊天区矩形；左栏/工具栏保留。
- 窗口 resize → 容器 bounds 跟随聊天区。
- 验收：容器可见、定位正确、无 overlay。

### 3.2 登录与 session 持久化（M2.2）
- 扫码登录成功 → 状态变「已登录」。
- 关闭并重启 desktop → **无需重新扫码**（session 恢复）。
- 「清除 WhatsApp Session」→ 二次确认 → 清除 → 下次需重新扫码；动作写诊断日志（无正文）。
- 验收：`session_restore_verified`、`clear_session_control_exists`。

### 3.3 状态与错误（M2.3）
- 观察：加载中 / 等待扫码 / 已登录 / 登录失败 / 网络错误 / 页面崩溃。
- 重新加载按钮可恢复；DevTools 按钮仅 dev 可见；展示 URL host / title / load 状态。
- 崩溃模拟：`render-process-gone` → 显示崩溃态 + 重载。
- 验收：`load_state_visible`、`error_state_visible`。

### 3.4 只读 DOM 诊断（M2.4）
- 登录后运行诊断 → 生成 `DOM_DIAGNOSTIC.json`（仅白名单字段）。
- 检查：候选计数 > 0（已进入主界面时）；无任何聊天正文；`no_dom_mutation_confirmed=true`、`no_send_action_confirmed=true`。
- 反向核对：诊断前后页面 DOM 未被改写（节点数/内容一致）。
- 验收：`dom_diagnostic_readonly_ok`、`diagnostic_json_generated`、`no_dom_mutation_confirmed`。

### 3.5 Send Guard 静态扫描（M2.5）
- 运行扫描 → 项目内**无** click-send / Enter-自动发送 / 操作 WhatsApp 输入框 的代码。
- 故意加一行禁止模式 → 扫描应**失败**（验证门禁有效）→ 撤销。
- 验收：`send_guard_static_scan_pass=true`。

### 3.6 红线与脱敏
- grep 日志/诊断：无聊天正文、无号码/邮箱明文；URL 仅 host。
- 截图仅测试聊天/非正文画面。
- 验收：`no_chat_text_logged=true`、`logs_redacted=true`、`no_overlay_bubble_translation=true`。

## 4. 三层根因分析（遇错必用）
- L1 表象问题 → L2 直接根因 → L3 系统根因 → 修复 → 重验。

## 5. 证据（M2.6）
- `docs/evidence/mvp2-whatsapp-loading.png`
- `docs/evidence/mvp2-whatsapp-qr-or-logged-in.png`
- `docs/evidence/mvp2-whatsapp-diagnostics.png`
- `docs/evidence/mvp2-session-restore.png`
- `docs/evidence/DOM_DIAGNOSTIC.json`（示例，脱敏）

## 6. 通过标准
- 静态门禁 + 安全审计 + 真机功能 + 红线校验全过；`MVP2_ACCEPTANCE.json` `overall=pass`，且 `no_dom_mutation_confirmed / no_real_send_logic / no_auto_send_logic / no_chat_text_logged = true`。

## 7. 自动化工具
- Chrome DevTools MCP / Playwright MCP 用于 React renderer 侧 UI 截图与状态核对；WhatsApp 真机登录由人工扫码。
- WhatsApp WebContents 的诊断经 main `executeJavaScript` 只读注入，结果落 `DOM_DIAGNOSTIC.json`。
