# HX Translator — M3.10 方案：Recent Message DLP Lock（最近 10 条消息敏感数字锁定）

> 版本：v1.0 · 阶段：MVP 3 / M3.10 · 隐私红线（与 M3.7/M3.9 同级）
> 强约束 skills：privacy-redaction、platform-dom-adapter、send-guard、rbac-audit、security-and-hardening、debugging-and-error-recovery
> 上一阶段：M3.9 出站替换发送保护（已加固真机 3 层）。本阶段：基于最近 10 条消息的数字 DLP，命中即**锁定会话**。

---

## 0. 业务规则
当前会话**最近 10 条消息**内容出现以下任一 → 立即锁定会话 + 后台报警：
1. 连续/组合阿拉伯数字 ≥ 9 位（去掉空格/横线/括号/加号后计数）。例：`1234567890`、`+60123456789`、`6012 345 6789`。
2. 英文数字词 ≥ 9 个（zero..nine，含口语 `oh`=zero）。例：`one two three four five six seven eight nine`。
3. 阿拉伯数字 + 英文数字词混合，累计数字单位 ≥ 9。例：`1 two 3 four 5 six 7 eight 9`。
4. 最近 10 条**拆分累计** ≥ 9 个数字单位（疑似拆分号码）。例：A `one two three` / B `four five six` / C `seven eight nine`。

**阈值**：`>= 9 个数字单位`（安全默认，宁可多拦）。窗口 `10`。阈值/窗口为常量，后续可配置（如严格改 `>=10`）。**订单号等误伤后续白名单，MVP 安全优先**。

## 1. 范围 / 非范围
**范围**：最近 10 条消息（incoming+outgoing，#main 会话区，**非左侧聊天列表**）数字 DLP；命中锁定会话（禁输入/发送/Enter/粘贴/复制/敏感链接，保留脱敏查看）；HX 安全锁定层 UI；后台 alert/统计（metadata-only + 本地队列）；observer 自动检测 + dedup；解锁策略（Agent 不可，Admin 可，dev 按钮）。
**非范围**：真实翻译/AI；新平台；正式后台解锁审批（接 M4 RBAC，先占位）；白名单。

## 2. 检测模块
- `numeric-sequence-detector.ts`：`detectNumericRisk(text)` 单条；`aggregateRecentRisk(messages[])` 最近 10 条聚合。纯函数、可注入。
  - 返回：`risk_detected / risk_types / digit_unit_count / arabic_digit_count / english_digit_word_count / mixed_digit_count / max_cluster_digits / severity / hash / reason_code`。**绝不返回原文/原始数字/脱敏文/DOM HTML**。
  - 类型：`PHONE_LIKE_SEQUENCE`（arabic≥9）/ `DIGIT_WORD_SEQUENCE`（words≥9）/ `MIXED_DIGIT_SEQUENCE`（混合且 unit≥9）/ `SPLIT_NUMERIC_SEQUENCE_LAST_10`（拆分累计≥9）/ 兜底 `NUMERIC_SEQUENCE`。
  - 英文词大小写不敏感、`\b` 边界（避免 money/someone 误命中）；`oh` 计为 zero（口语）。
- `recent-message-dlp.ts`：读最近 10 条（内存，DOM 选择器 fallback：`[data-testid="msg-container"]` / `.message-in,.message-out` / `.copyable-text`）；扫描 + 锁定 + 守卫 + overlay + observer + metadata + 解锁。可注入。

## 3. 锁定行为（命中即锁）
- 状态 `window.__hxRecentDlp.locked=true`；HX 外壳 `conversation_locked=true`。
- 锁定守卫（window 捕获）：locked 时阻断 footer/可编辑区的 `keydown/keypress/beforeinput/paste/input` + 全局 `copy` + 发送按钮/tel/mailto 的 `click/pointerdown/mousedown`（`preventDefault + stopImmediatePropagation`）。
- HX **安全锁定层**（`data-hx-lock-ui`，非翻译/脱敏 overlay，允许使用）：标题「当前会话已被安全锁定」+ 命中类型（手机号疑似/数字词疑似/混合疑似）+ 处理结果=已锁定 + 后台报警状态 + 解锁方式（联系 Manager/Admin）。**不显示原始号码/原文/英文数字原文组合**。
- 保留查看（脱敏仍生效）；锁定层覆盖输入区阻止交互。

## 4. 后台报警与审计（metadata-only，本地队列）
- `action_type`：`RECENT_MESSAGE_DLP_LOCKED` / `_SPLIT_SEQUENCE_DETECTED` / `_NUMERIC_WORD_DETECTED` / `_MIXED_SEQUENCE_DETECTED` / `_UNLOCK_REQUESTED` / `_UNLOCKED`。
- metadata **白名单**：`platform=whatsapp, tenant_id, user_id, role, account_env_id, conversation_fingerprint_hash, recent_window_size=10, risk_types, digit_unit_count, arabic_digit_count, english_digit_word_count, mixed_digit_count, message_count_involved, message_fingerprint_hashes, severity, locked=true, reason_code, no_chat_text_logged=true, no_sensitive_value_logged=true, timestamp`。
- **禁止**：聊天原文/完整号码/英文数字原文/联系人名/手机号/邮箱/银行卡/加密地址/助记词/DOM HTML/截图。
- backend 不可用 → 本地 metadata-only 队列（`userData/recentdlp-audit-queue.jsonl`），UI「后台报警待同步」，恢复补发（M4.9 seam）。

## 5. dedup（防刷屏）
同 conversation + 同 `risk_hash`（risk_types + 桶化 unit 数）不重复报警/不重复锁定刷屏；窗口风险变化（hash 变）才新报警。observer 锁后继续工作但不重复 alert。

## 6. 解锁策略（MVP）
Agent **不可**解锁（UI 不显示按钮）；Manager 申请/执行（接口占位）；Admin 可解锁（dev-only 按钮）。解锁写 audit（`_UNLOCKED`），**不删报警**；解锁后**重新扫描最近 10 条**，风险仍在 → 拒绝解锁并立即重新锁定。

## 7. Observer 自动锁定
`#main` MutationObserver（debounce）：新消息/切会话/虚拟列表重渲染 → 重扫最近 10 条 → 命中锁定。dedup 防同消息反复触发多条报警。

## 8. 红线（继续禁止）
不接真实翻译/AI；无自动发送；不上传聊天正文；不把原文/完整号码写日志/JSON/截图/DOM HTML/审计；真机仅测试会话。锁定层只阻断交互，不发送、不点发送、不模拟 Enter、不 insertText。

## 9. 静态扫描
`recent-message-dlp.ts` 是**锁定守卫**（只阻断，从不发送/点发送/插字/派发 Enter）。实现规避 scanner 误报：用 `closest("footer")`+`[contenteditable="true"]` 分离判定（不与 `conversation-compose-box-input`/`footer…contenteditable` 同行），无 `.click()`/`execCommand`/Enter 派发。若仍命中则加 vetted 锁定例外（要求 `preventDefault`/`stopImmediatePropagation`/`locked` 标记，且禁 insertText/Enter-dispatch）。

## 10. 测试与验收
单测：10 位阿拉伯触发、`+60 12 345 6789` 触发、9 词触发、混合 9 触发、拆分累计 9 触发、8 单位不触发、普通文字不触发、短订单号(<9)不触发、结果无原文、hash 不可逆、同 risk_hash dedup、锁定后 input/send/paste/copy 被阻、Admin unlock 后重扫风险仍在则拒绝/重锁。
证据 `docs/evidence/mvp3-10-*.json`（JSON-only，无原文）+ `docs/MVP3_10_ACCEPTANCE.json`。

## 11. 执行顺序
M3.10.0 本文档 → M3.10.1 numeric detector → M3.10.2 recent-10 scanner → M3.10.3 lock state+UI → M3.10.4 input/send/paste/copy 守卫 → M3.10.5 backend alert metadata → M3.10.6 observer 自动锁+dedup → M3.10.7 测试+验收。完成提交 `fix(mvp3): lock chat on recent numeric dlp risk` 后**暂停**，不回 M4.6、不进真实翻译、不进新平台。
