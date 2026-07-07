# HX Translator — M3.9 方案：Outbound Sensitive **Replacement** Send Guard（敏感信息发送前替换为安全占位符）

> 版本：v1.0 · 阶段：MVP 3 / M3.9 · 隐私红线（与 M3.7/M3.8 同级）
> 强约束 skills：privacy-redaction、platform-dom-adapter、send-guard、rbac-audit、security-and-hardening、debugging-and-error-recovery
> 上一阶段：M3.7（可见脱敏 + 复制/剪贴板防泄漏，真机通过）。本阶段进入**出站发送拦截 + 占位符替换**。

---

## 0. 核心原则
- **原文绝不外发**：手机号/邮箱/地址/银行卡/加密地址/助记词等敏感原文，一旦命中，**永不进入 WhatsApp 发送链路**。命中即在 capture 阶段 `preventDefault()` + `stopImmediatePropagation()`，原始发送事件被吃掉。
- **对方只能收到安全占位符**：实际发送内容替换为固定占位符 `🔒`。占位符非敏感、不透露任何号码。
- **替换后发送（产品负责人已确认）**：HX 把 compose 替换为 `🔒` 后，**仅在二次校验 compose 内容 === 占位符且 DLP 复检为零命中时**，点击 WhatsApp 发送按钮把 `🔒` 发出。
  - ⚠ 与 send-guard 默认红线「HX 永不替用户发送」的关系：本阶段为**经产品负责人显式授权的、严格受限的例外** —— 自动发送的**唯一负载**是固定非敏感占位符 `🔒`，**绝不是**原文、不是 AI 内容、不是翻译结果。原文始终被拦死。
  - 硬门禁 `triggerSafePlaceholderSend()`：若 compose 当前内容不严格等于占位符、或 DLP 复检仍有命中 → **拒绝发送**，提示「已拦截，未发送」。
- **绝不记录敏感原文**：日志 / JSON / 截图 / DOM HTML / 审计 metadata 一律不含原文。只记类型 / 数量 / severity / 不可逆 hash。

## 1. 范围 / 非范围
**范围**：WhatsApp compose 出站 DLP；发送前事件拦截（Enter / Cmd|Ctrl+Enter / 点发送按钮 / paste 预警）；`detectOutboundSensitiveTypes`；compose 替换为占位符；占位符二次校验后自动发送；audit/alert metadata（仅 metadata，本地队列）；发送后兜底 watcher；HX 侧安全面板状态。
**非范围**：真实翻译/AI；自动发送原文/AI/翻译（永禁）；审批流 / 白名单（后续）；Telegram；后台 POST 联调（M4.9，本阶段留 seam，先入本地 metadata-only 队列）。

## 2. 占位符策略
- M3.9 固定占位符常量 `SEND_GUARD_PLACEHOLDER = "🔒"`（后续可配置 `[已拦截]` 等，不发空文本）。
- 发送前必须 `composeIsPlaceholderOnly(el)`：`trim(text) === 占位符` **且** `detectOutboundSensitiveTypes(text).anyHit === false`。不满足 → 不发送。

## 3. detectOutboundSensitiveTypes(text)（复用 M3.3 redaction 引擎）
- 复用 `redactText()`：原文不变 vs 脱敏文 → 推导命中计数；输出每命中 `{ type, count, severity, hash }`，**绝不含原文/脱敏文**。
- 类型与 severity：`MNEMONIC=critical`、`CRYPTO_ADDRESS=high`、`BANK_CARD=high`(Luhn 通过)、`PHONE=high`、`EMAIL=medium`、`ADDRESS=medium`（EMAIL/ADDRESS MVP 默认仍**阻止/替换**）。
- 普通长数字非 Luhn 不误判银行卡；普通文本零命中 → 放行。
- `hash`：稳定不可逆 `hashStr`（复用 wa-visible-redaction）。`attempted_message_hash = hashStr(全文)`，每类型 `hash = hashStr(type|count)`。

## 4. 发送前拦截（capture phase，window.__hxSendGuard）
入口（document 级 capture）：
1. `keydown`：Enter / Meta|Ctrl+Enter（不含 Shift+Enter 换行）。
2. `click` / `pointerdown`：WhatsApp 发送按钮候选（`[data-testid="send"]` / `span[data-icon="send"]` / `button[aria-label*="Send" i]`）。
3. `paste`：高危即时预警 `SEND_GUARD_PASTE_WARNED`（不阻止普通输入）。
命中敏感时：`preventDefault()` + `stopPropagation()` + `stopImmediatePropagation()` → 原文不发出 → 替换 compose → 二次校验 → 自动发占位符。
**未命中**：完全不干预（普通文本正常发送，不破坏原生行为）。

## 5. compose 替换为占位符
- `replaceComposeWithPlaceholder(el)`：focus → 全选 → 删除 → `execCommand('insertText', false, '🔒')`（React 可识别的输入事件，更新其内部 draft state）。返回成功与否。
- **不使用** `dispatchEvent(KeyboardEvent)` / 不模拟 Enter（避免不可控）。发送只经按钮 click，且仅占位符。

## 6. 占位符自动发送（硬门禁）
`triggerSafePlaceholderSend(composeEl, sendBtn)`：
1. `composeIsPlaceholderOnly(composeEl)` 必须为真，否则 `{sent:false, reason:"compose_not_placeholder_only"}`。
2. `detectOutboundSensitiveTypes(readComposeText(composeEl)).anyHit` 必须为假，否则 `{sent:false, reason:"sensitive_present_abort"}`。
3. 通过 → `sendBtn.click()`（**唯一负载 = 占位符**）。
4. React 状态可能滞后：替换后用 rAF/小超时重试确认 placeholder-only + 按钮可用，确认前不点。确认不到 → 不发送，提示「已拦截，未发送」。
原文拦截（preventDefault）与是否成功自动发占位符**解耦**：即使占位符发送失败，原文也已被拦死。

## 7. 后台报警与审计（metadata-only，本地队列）
- 页面内 `window.__hxSendGuard.events` 缓冲 metadata-only 事件（封顶、无原文）；`drainSendGuardEvents()` 取出并清空。
- 主进程定时 + 状态 IPC 时 drain → 写 `sendguard-audit-queue.jsonl`（userData，metadata-only）+ `diagLog`，pending 计数累加；M4.9 接 backend 后改为 POST + 成功后出队。
- `action_type`：`SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER` / `SEND_GUARD_BLOCKED_NO_SEND` / `SEND_GUARD_POST_SEND_LEAK_DETECTED` / `SEND_GUARD_HIGH_RISK_ATTEMPT` / `SEND_GUARD_BACKEND_ALERT_PENDING` / `SEND_GUARD_PASTE_WARNED`。
- metadata **白名单**：`platform=whatsapp, user_id, role, tenant_id, account_env_id, conversation_fingerprint_hash, attempted_message_hash, sensitive_types, sensitive_counts, severity, replacement_payload_hash, replacement_payload_type=emoji_placeholder, sent_to_platform, sent_payload_safe, original_sent_to_platform=false, reason_code, no_chat_text_logged=true, no_sensitive_value_logged=true, timestamp`。
- metadata **禁止**：原始消息 / 手机号 / 邮箱 / 银行卡 / 加密地址 / 助记词 / 联系人名 / DOM HTML / 截图。

## 8. 发送后兜底 watcher
监听 `#main` 新增 **outgoing** bubble（方向走 platform-dom-adapter 思路）；只检测是否含敏感（不记正文）。命中 → `SEND_GUARD_POST_SEND_LEAK_DETECTED`（critical, `sent_to_platform=unknown_or_true`），UI 提示「检测到疑似已发送敏感信息，请管理员处理」；**不声称已拦截、不自动撤回/删除/点击**。正常情况只发占位符 → 应 `no_post_send_leak=true`。

## 9. UI（HX 侧，不在 WhatsApp 原气泡展示原文）
- Send Guard 状态：`enabled / mode=replace_with_placeholder / placeholder=🔒 / blocked_count / placeholder_sent_count / last_blocked_at / backend_alert_status`。
- 拦截提示条：「已拦截敏感信息，原文未发送，已替换为安全占位符。」+ 命中类型（**不显示原文**）。
- 输入框旁：「发送保护已开启 / 敏感信息禁止外发 / 命中将替换为 🔒」。
- **不**让 WhatsApp 原气泡显示「原文已发送」；实际气泡只显示 `🔒`。

## 10. 红线（继续禁止）
不接真实翻译/AI；不自动发送原文/AI/翻译；不上传聊天正文；不把敏感原文写日志/JSON/截图/DOM HTML/审计；真机只用测试会话；不模拟 Enter；自动发送的**唯一负载只能是固定占位符**。

## 11. 静态扫描例外（受控）
`scripts/send-guard-scan.mjs` 对**唯一** vetted 文件 `wa-send-guard.ts` 放行 `input_selector_with_mutation` / `send_selector_with_click` / `exec_insert_text` 三条规则，但**强制要求**该文件含安全门禁标记（`composeIsPlaceholderOnly` / `SEND_GUARD_PLACEHOLDER` / `preventDefault` / `detectOutboundSensitiveTypes` / `stopImmediatePropagation`）；缺任一 → `vetted_send_guard_missing_safety_marker` → 构建失败。其余文件规则不变。`simulate_enter_dispatch` 对所有文件（含 vetted）一律禁止。

## 12. 测试与验收
- 单测（jsdom）：detect 各类型 + Luhn + 长数字不误判 + BTC/ETH/TRON + 助记词 + 非敏感放行 + metadata 无原文 + hash 不可逆。
- 集成（jsdom，mock compose + mock send 按钮）：
  - 敏感 Enter → 原文事件被 preventDefault；mock 发送只记录到占位符，**从不**记录原文；compose 被替换为占位符。
  - 普通文本 → 不拦截、不替换、正常放行。
  - 门禁：compose 非占位符时 `triggerSafePlaceholderSend` 拒绝。
  - metadata builder 无原文 / hash 不可逆。
  - backend 不可用 → 事件入 metadata-only 队列、无原文。
  - 安装/卸载守卫 + 计数。
- 真机（仅测试会话，用户执行）：测试 1-7（手机号/银行卡/ETH-TRON-BTC/助记词/普通文本/backend 不可用/post-send watcher）。
- 证据 JSON（无原文）：见 §13。

## 13. 证据与验收文件
`docs/evidence/mvp3-9-*.json`（plan / phone / bank-card / crypto / mnemonic / normal-pass / backend-alert-metadata / backend-unavailable-queue / post-send-watcher）+ `docs/MVP3_9_ACCEPTANCE.json`。所有 JSON 禁含原文，仅 types/counts/hashes/severity/payload_type/payload_hash/flags。

## 14. 执行顺序
M3.9.0 本文档 → M3.9.1 detect → M3.9.2 拦截 → M3.9.3 替换 → M3.9.4 占位符发送（硬门禁）→ M3.9.5 audit/alert metadata + 本地队列 → M3.9.6 post-send watcher → M3.9.7 测试 + 验收。完成提交 `fix(mvp3): replace outbound sensitive messages with safe placeholder` 后**暂停**，不自动回 M4.6。
