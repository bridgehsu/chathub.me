# HX Translator — M3.8 方案：Outbound DLP Send Guard（敏感信息发送拦截）

> 隐私红线（与 M3.7 同级）。业务员 Agent（及所有角色，MVP 默认）**禁止向客户发送**手机号/邮箱/地址/银行卡/加密地址/助记词等敏感信息。
> 强约束：privacy-redaction、platform-dom-adapter、send-guard、rbac-audit、security-and-hardening、debugging-and-error-recovery。

---

## 0. 核心原则（重要纠正）
- **主方案 = 发送前阻断**（pre-send block）。一旦 WhatsApp 真正发送成功，客户端无法保证从服务器撤回。
- **发送后检测 = 兜底**（post-send fallback）。若 outgoing bubble 出现敏感信息 → 立即报警 `SEND_GUARD_POST_SEND_LEAK_DETECTED`，severity=critical，`sent_to_platform=unknown_or_true`，**不声称已成功拦截、不自动撤回/删除**。
- **HX 永不替用户发送、永不点发送按钮、永不插入输入框、永不模拟 Enter**（send-guard 红线不变）。Send Guard 只做「阻止」，不做「发送」。

## 1. 范围 / 非范围
**范围**：WhatsApp WebContentsView 内的 compose 输入区出站 DLP；发送前事件拦截；类型检测；UI 拦截提示；后台 audit/alert（metadata-only）；离线安全队列；发送后兜底 watcher。
**非范围**：真实翻译/AI、自动发送、审批流（后续）、白名单（后续）、Telegram。

## 2. 检测入口（compose 输入区）
selector fallback：`footer [contenteditable="true"]` / `[data-testid="conversation-compose-box-input"]` / `div[contenteditable="true"][role="textbox"]` / `footer div[role="textbox"]`。
检测内容（仅内存）：`textContent` / `innerText` / paste text / `beforeinput` data / compose 内已成链文本。**禁止**把 compose 原文写日志/JSON/截图；只允许内存调用 `detectSensitiveTypes(text)`。

## 3. detectSensitiveTypes(text)（复用 M3.3 redaction engine）
输出每命中项：`{ type, count, hash, severity }`，**不含原文**。
- 类型：`PHONE` / `EMAIL`（默认阻止，可配置）/ `ADDRESS` / `BANK_CARD`（Luhn 通过才判定）/ `CRYPTO_ADDRESS`（BTC/ETH-EVM/TRON）/ `MNEMONIC`（命中即最高危 critical）。
- 普通长数字不误判银行卡（Luhn）。
- `hash` 用 HMAC/稳定 hash，不可逆（复用 backend `hashForLookup` 思路；客户端侧用稳定 hash，metadata 上报）。
- severity：MNEMONIC/CRYPTO_ADDRESS/BANK_CARD=high|critical；PHONE=high；EMAIL/ADDRESS=medium（默认仍阻止）。

## 4. 发送前拦截（capture phase）
1. **keydown**：Enter / Meta|Ctrl+Enter（Shift+Enter 若当前会发送也检测）→ 命中则 `preventDefault()` + `stopImmediatePropagation()`。
2. **click / pointerdown**：WhatsApp 发送按钮候选（`[data-testid="send"]` / `span[data-icon="send"]` / `button[aria-label*="Send" i]`）→ compose 命中则阻止。
3. **beforeinput / paste / input**：paste 高危即时提示（`SEND_GUARD_PASTE_WARNED`）；重点仍是发送时拦截；**不阻止普通非敏感输入**。
4. **submit-like**：捕获 WhatsApp 内部可能的发送触发事件。
拦截后：**不清空用户输入**（除非用户主动清除）；显示 HX 安全提示「已拦截，内容包含禁止发送的敏感信息，消息未发送。」；输入框旁 blocked 状态；记录 `last_blocked_at`；写 backend audit/alert（metadata-only）。

## 5. 角色规则（MVP）
**所有角色默认都不能直接发送高危敏感信息**（防权限绕过）。Agent 默认阻止 PHONE/BANK_CARD/CRYPTO_ADDRESS/MNEMONIC + EMAIL/ADDRESS（MVP 默认阻止）。Manager/Admin MVP 同样走 Send Guard（白名单/审批后续）。命中后直接拦截，**不给绕过按钮**。

## 6. 后台报警与审计（metadata-only）
新增 `action_type`：`SEND_GUARD_BLOCKED` / `SEND_GUARD_HIGH_RISK_BLOCKED` / `SEND_GUARD_POST_SEND_LEAK_DETECTED` / `SEND_GUARD_COPY_BLOCKED` / `SEND_GUARD_PASTE_WARNED`。
metadata **白名单**：`platform=whatsapp, user_id, role, tenant_id, account_env_id, conversation_fingerprint_hash, attempted_message_hash, sensitive_types, sensitive_counts, severity, reason_code, blocked=true, sent_to_platform=false, no_chat_text_logged=true, timestamp`。
metadata **禁止**：消息原文 / 手机号 / 邮箱 / 银行卡 / 加密地址 / 助记词 / DOM HTML / 截图 / 联系人姓名。
**backend 不可用**：本地安全队列保存 metadata-only 事件（不存原文）；恢复后补发；UI 显示「后台报警待同步」。

## 7. 发送后兜底 watcher
监听 `#main` 新增 **outgoing** bubble（方向判定走 platform-dom-adapter）；只检测是否含敏感（不记正文）。命中 → 写 `SEND_GUARD_POST_SEND_LEAK_DETECTED`（critical, sent_to_platform=unknown_or_true），UI 显示「检测到疑似已发送敏感信息，请管理员处理」；**不声称已拦截、不自动撤回/删除/点击**。

## 8. UI
WhatsApp 控制条/安全面板：Send Guard 状态（enabled / blocked_count / last_blocked_at / backend_alert_status / sensitive_types_blocked）；红色拦截提示条（含命中类型，**不显示原文**）；输入框附近「发送保护已开启 / 敏感信息禁止外发」；后台报警状态 synced/pending/failed。

## 9. 红线（继续禁止）
不接真实翻译 API / 真实 AI；不自动发送 / 不模拟发送 / 不点发送按钮 / 不插入输入框；不上传聊天正文；不把敏感原文写日志/JSON/截图；不记录 DOM HTML；真机只用测试会话。

## 10. 注入与架构
自包含函数经 `Function.toString()` 注入 WhatsApp 页面（与单测同源；沿用 M3.7 的 namespace-alias 注入手法 + `scripts/m3_7-injection-check.mjs` 同类校验）。事件守卫句柄存 `window.__hxSendGuard`，可启停/卸载。

## 11. 测试与验收
- 单测：detect 各类型 + Luhn + 长数字不误判 + BTC/ETH/TRON + 助记词 + 非敏感放行 + metadata 无原文 + hash 不可逆 + 守卫不触发发送。
- jsdom：Enter 阻止 / 点发送按钮阻止 / 普通文本放行 / 敏感生成 audit metadata / 阻止后输入保留 / 日志无原文 / backend 不可用入 metadata-only 队列。
- 真机（测试会话）：手机号/银行卡/ETH-TRON-BTC → Enter/点发送均不发出、无新 outgoing bubble；audit 记 `SEND_GUARD_BLOCKED`；metadata 无原文；`no_auto_send_logic=true`、`no_send_button_click_by_hx=true`。
- 证据：`mvp3-8-send-guard-diagnostic.json` / `mvp3-8-enter-blocked.json` / `mvp3-8-click-send-blocked.json` / `mvp3-8-sensitive-types-detection.json` / `mvp3-8-audit-alert-metadata.json` / `mvp3-8-post-send-watcher.json`（JSON-only，无原文）。
- `MVP3_8_ACCEPTANCE.json` overall=pass（关键：blocked_message_not_sent_to_platform / phone|bank_card|crypto|mnemonic_send_blocked / audit_no_sensitive_plaintext / no_chat_text_logged = true）。

## 12. 执行步骤
M3.8.0 方案（本文）→ M3.8.1 detectSensitiveTypes → M3.8.2 pre-send event guard → M3.8.3 UI blocked notice → M3.8.4 audit/backend alert metadata-only → M3.8.5 post-send watcher 兜底 → M3.8.6 tests + acceptance → 提交 `fix(mvp3): block outbound sensitive data sends`。每步自检，不跳步。完成后暂停，不自动回 M4.6。
