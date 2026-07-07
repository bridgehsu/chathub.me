# HX Translator — MVP 2 安全边界

> 配套 `MVP2_PLAN.md` / `MVP2_WEB_CONTENTS_VIEW_ARCHITECTURE.md`。
> 强约束 skills：security-and-hardening、privacy-redaction、send-guard、electron-webview-architecture

---

## 1. Electron 安全基线（强制，构建/审计核对）
- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`、`webviewTag: false`。
- preload 仅 `contextBridge` 暴露白名单 `hx.wa.*`；不暴露 `ipcRenderer` / `require` / `process`。
- IPC 白名单化 + 参数 schema 校验；越界 channel 拒绝并记录。
- renderer 无 Node / 文件系统 / 子进程访问。

## 2. 禁止发送规则（Send Guard）
- MVP 2 **无任何发送能力**。禁止：
  - 点击 WhatsApp 发送按钮（`querySelector('[data-...send...]').click()` 等）。
  - 模拟发送快捷键（向输入框派发 Enter/KeyboardEvent 触发发送）。
  - 直接操作 WhatsApp 输入框（写入/插入文本）。
- **静态扫描门禁**（M2.5）：扫描源码禁止模式，命中即**构建失败**，输出 `send_guard_static_scan`。
- MVP 1 的 mock「确认发送」按钮仍**仅关闭弹窗**，不得接真实发送。

## 3. 禁止气泡替换 / overlay 规则
- 禁止修改 WhatsApp 气泡内容（不写 DOM、不替换文本节点、不插入节点）。
- 禁止 overlay / 遮罩 / 绝对定位浮层 / tooltip 作为翻译展示。
- 诊断脚本**只读**：仅 `querySelectorAll().length` 计数，不读取 `textContent` 正文、不导出聊天内容。
- 「原气泡内部替换」能力留 MVP 3。

## 4. 日志脱敏规则（privacy-redaction）
- **聊天正文永不进入任何日志**（普通 log / debug log / 诊断 JSON / crash log）。
- 诊断 JSON 仅含**计数与状态**字段（见 §6 白名单），不含任何消息文本、联系人姓名、号码、头像 URL。
- URL 仅记录 **host**（`web.whatsapp.com`），不记录含会话标识的完整路径/query。
- 清除 session 等操作日志仅记录动作与时间，不含聊天内容。
- 标志位 `redaction_applied_to_logs: true` 写入诊断。

## 5. 截图脱敏规则
- 证据截图仅在**测试账号 + 测试聊天**下进行，不得包含真实敏感客户数据。
- 优先截「加载中 / 等待扫码 / 诊断面板」等不含真实聊天正文的画面。
- 「已登录」截图使用测试聊天；如含可识别信息，截图前以测试数据替换或裁剪。
- 不对真实客户聊天截图入库。

## 6. 诊断 JSON 字段白名单（`DOM_DIAGNOSTIC.json`）
仅允许以下字段，**其余一律禁止**：
```
timestamp, url_host, is_whatsapp_loaded,
candidate_message_count, candidate_text_node_count,
candidate_image_message_count, candidate_input_count,
candidate_send_button_count, selector_hit_summary,
warnings, errors,
redaction_applied_to_logs, no_dom_mutation_confirmed, no_send_action_confirmed
```
- `selector_hit_summary` 仅含 selector 字符串与命中计数，**不含**匹配到的文本。

## 7. 回滚与可控性
- WhatsApp 容器特性开关 `HX_WA_ENABLED`；异常即关闭回退 MVP 1 mock。
- 诊断注入脚本版本化、可回滚、失败输出诊断。
- 所有 WebView 相关变更为增量 commit，可按 commit 回退。

## 8. 验收口径（安全相关）
- 安全基线审计通过；preload 暴露面最小；IPC 越界被拒。
- `send_guard_static_scan_pass = true`；`no_dom_mutation_confirmed = true`；`no_send_action_confirmed = true`。
- `no_chat_text_logged = true`；`logs_redacted = true`。
