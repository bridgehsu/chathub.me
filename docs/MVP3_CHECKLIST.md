# MVP 3 走查清单 — 原气泡内 脱敏 + mock 翻译

> 阶段：MVP 3 最终验收（M3.6）。结论：**PASS**。
> 范围：登录态 WhatsApp 测试会话；在原气泡内部就地替换为「脱敏原文 / 分隔线 / mock 译文」；可逆、幂等、无 overlay、无发送。

---

## 1. M3.1 只读 DOM 采样
- `is_whatsapp_loaded=true`、`active_conversation_detected=true`（scope 到 `#main`，排除 `#pane-side`）。
- 发现：消息行 `[data-testid="msg-container"]` / `div[role="row"]`；文本 `.copyable-text` / `span.selectable-text`；图片 `image-thumb`/`blob:`；引用 `quoted-message`；emoji `img.emoji`。
- 旧 `div.message-in/out` 失效（命中 0）→ 多 selector fallback 必需。
- `no_dom_mutation/no_send/no_chat_text_logged=true`。证据：`mvp3-dom-sampling.json`。

## 2. M3.2 Bubble Adapter dry-run
- 7 函数实现 + jsdom 单测 9 例全过；mock fixture。
- 真机 dry-run（只读）：distinct 消息 **26**、文本容器 **19**、图片 **4**、引用 **1**、emoji **1**、fingerprint **23**（基于 data-id 的 hash）、reject **3**（`no_text_or_known_type`）。
- 无 DOM 变更、无发送、无正文入日志。证据：`mvp3-bubble-adapter-dry-run.json`、`mvp3-bubble-adapter-test-report.json`。

## 3. M3.3 Redaction Engine
- `redactText()` 纯本地；单测 **15 例全过**；幂等；误判防护（Luhn/日期/短编号/URL/emoji）。
- 类型：手机号(保守，含裸号)/邮箱/地址(基础)/银行卡(Luhn)/加密地址(BTC/ETH/TRON)/助记词(≥12 词)。
- 报告仅脱敏后样例、无原文。证据：`mvp3-redaction-test-report.json`。

## 4. M3.4a Reaction selector discovery（只读）
- 真机发现真实 reaction 选择器 **`[data-testid="reaction-bubble-item"]`**（substring 探针命中 4），`reaction_detected=true`。
- 仅结构摘要、无聊天正文。证据：`mvp3-reaction-selector-discovery.json`。

## 5. M3.4b 原气泡内部替换
- 分两段（≤3 优先含手机号/邮箱 → 更多可见），共处理 **20** 文本气泡。
- 气泡内：脱敏原文 / 分隔线 / `「mock译」`。手机号 redacted **6**、邮箱 **2**。
- **无 overlay**（80 HX 节点全在气泡内）、幂等、可逆（restore 20、remaining 0）、时间戳/引用/图片/emoji/reaction 保留。
- **安全事故**：替换后全景截图含 `#pane-side` 真实 PII → 删除、未提交 → JSON-only。证据：`mvp3-bubble-replacement-diagnostic.json`、`mvp3-bubble-before-structure.json`、`mvp3-no-overlay-scan.json`。

## 6. M3.5 Toggle / restore / rescan
- 开关：enable/disable/rescan/clear-marks + status（IPC + WhatsAppHost UI）。
- toggle：false→true（18）→false（restored 18）；幂等（重启用 processed=0，skipped 18）；restore remaining_hx_nodes=0。
- 滚动重扫：limit 5 → 滚动 → rescan 新处理 **13** + 旧 **5** 不重复；`new_processed_after_rescan=true`、`old_not_reprocessed=true`。
- 只处理 `#main`；`pane_side_touched=false`；跳过 footer/input/send。
- 证据：`mvp3-toggle-control-diagnostic.json`、`mvp3-restore-diagnostic.json`、`mvp3-idempotency-diagnostic.json`、`mvp3-scroll-rescan-diagnostic.json`、`mvp3-native-elements-preservation.json`。

## 7. Screenshot safety
- 规则固化于 `MVP3_SCREENSHOT_SAFETY.md`：禁全景/禁 `#pane-side`/禁 header；默认 JSON-only；仅允许 `cropped_redacted_bubble` 且二次扫描。
- `evidence_scope=json_only`、`full_whatsapp_window_allowed=false`、`pane_side_visible=true`。证据：`mvp3-screenshot-safety-check.json`。

## 8. Send Guard
- 静态扫描（整文件共现，跨行有效）接入 build，扫描 32 文件 **PASS**；负向已验证。无 click-send/Enter-自动发送/写输入框。

## 9. No-overlay
- 所有 HX 节点均在原气泡内（`hx_nodes_inside_bubble==hx_nodes`）；`absolute_overlay_detected=false`、`external_translation_block=false`。

## 10. No-chat-text-log
- 所有 evidence JSON 仅含计数/结构/hash/selector/状态/时间戳；**无任何聊天正文**；唯一含 PII 的全景截图已删除、从未提交。

## 11. Known limitations
- **地址脱敏**为基础规则，部分格式可能漏判。
- **助记词** 用「≥12 连续小写词」启发式，极端长小写串可能过度脱敏（安全优先）。
- **手机号** 保守规则会对 7–15 位裸数字（含部分订单号/长 ID）过度脱敏（安全优先；日期已排除）。
- **证据为 JSON-only**：未提供 WhatsApp 可视截图（全景含 `#pane-side` PII，无法保证安全）；`cropped_redacted_bubble` 可在后续按规则补充。
- **mock 翻译** 为本地占位（`「mock译」`+脱敏文本），**非真实翻译**（MVP 5+ 才接 AI 翻译/Cloud Translation）。

## 12. MVP 3 结论
**PASS。** 原 WhatsApp 气泡内部脱敏 + mock 译文替换成立：在气泡内、无 overlay、可逆、幂等、保留原生元素；脱敏引擎单测通过；全程无真实翻译/AI/发送/输入插入；无聊天正文入日志；无全景/`#pane-side` 截图。可进入 MVP 4 评估。
