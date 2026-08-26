# HX Translator — 当前 DLP 功能与规则上下文

> 状态：现行实现说明（WhatsApp + Telegram）  
> 日期：2026-08-25  
> 历史方案见 `docs/MVP3_8_*` / `MVP3_9_*` / `MVP3_10_*` / `MVP3_11_*`。本文以**代码现状**为准；与早期方案冲突时以本文为准。

---

## 1. 做什么

DLP 防止客服在 WhatsApp / Telegram 会话里外泄敏感信息。后台配置规则，桌面端拉取后在本地评估。

两条独立链路：

| 链路 | 触发时机 | 看什么 | 典型动作 |
|------|----------|--------|----------|
| **发送守卫（Send Guard）** | 点发送 / 回车 / 粘贴发送前 | **当前输入框**里即将发出的文本 | L2 替换占位符再发；L1 锁会话；L3 仅报警 |
| **最近窗口（Recent 10）** | **发送时**（与 Send Guard 同手势） | **当前草稿** + 最近 N 条自己已发出的历史气泡 | 合计数字单元达阈值 → **阻止本条发送**；L1 再锁会话；L2/L3 报警不锁 |
| **删除守卫（Delete Guard）** | 本客户端点删除/撤回菜单或确认前；以及会话列表「清空/删除聊天」 | **要删的消息原文**（多选看全部勾选）；聊天操作为**会话名称** | 消息：任一条含数字 → 拦 + L3「违规删除」。聊天：限制开启时拦「清空聊天/删除聊天」+ L3「违规清空聊天/违规删除聊天」。子账号可开「自由删除」绕过 |

对方发来的消息**不计入**最近窗口，也不会因此触发 `RECENT_10_WINDOW`。DOM 观察扫描仅更新诊断，**不再**因历史气泡自动锁/报警。

---

## 2. 三级动作

多条规则同时命中时，取**最高等级**执行（L1 > L2 > L3）。报警里会带上全部命中的 `rule_ids`。

| 等级 | 后台文案 | 动作 |
|------|----------|------|
| `LEVEL_1_LOCK_CHAT` | 一级·锁定会话 | 锁死当前会话：禁输入 / 发送 / 粘贴 / 复制；全屏遮罩；需 Admin 在后台解锁 |
| `LEVEL_2_REPLACE_AND_ALERT` | 二级·替换发送 | 原文不发出，换成占位符（默认 `🔒`）再发，并报警 |
| `LEVEL_3_ALERT_ONLY` | 三级·仅报警 | 不拦、不替、不锁，只写报警 / 统计 |

等级与动作在创建规则时绑定，不单独勾选：

- L1 → `lock_chat` + `require_admin_unlock` + `backend_alert`
- L2 → `replace_with_placeholder` + `block_send` + `backend_alert`
- L3 → `alert_only` + `backend_alert`

---

## 3. 规则类型

后台可配（Admin Web「安全 → DLP」）：

| `rule_type` | 界面名称 | 条件 | 默认扫描方向 |
|-------------|----------|------|----------------|
| `SENSITIVE_TYPE` | 敏感类型 | `PHONE` / `EMAIL` / `BANK_CARD` / `CRYPTO_ADDRESS` / `MNEMONIC` / `ADDRESS` | 按规则；seed 里 L1 多为 `all`，L2 手机号/邮箱为 `outgoing` |
| `KEYWORD` | 关键词 | 大小写不敏感包含 | `all` |
| `REGEX` | 正则 | `RegExp.test` | `all` |
| `RECENT_10_WINDOW` | 最近10条窗口 | 当前发送草稿 + 最近 N 条自己发出的消息数字单元 ≥ 阈值 | `recent_window`（发送时评估） |

引擎还支持但后台表单未作为主入口：`NUMERIC_SEQUENCE` / `DIGIT_WORD_SEQUENCE` / `MIXED_DIGIT_SEQUENCE` / `CUSTOM`。

`scan_direction`：

- `outgoing`：只评估即将发出的文本（Send Guard）
- `recent_window`：只评估最近窗口扫描
- `incoming` / `all` / `both`：按引擎 `scopeMatches` 匹配

---

## 4. 默认 seed 规则

后台不可用时，桌面端用内置 `DEFAULT_DLP_POLICIES`（与 `apps/backend/src/dlp/seed.ts` 同 id）。租户初始化会 upsert 这些规则。

| id | 名称 | 等级 | 类型 | 条件 |
|----|------|------|------|------|
| `seed_l1_recent10_numeric` | 最近10条长数字锁定 | L1 | `RECENT_10_WINDOW` | 窗口 10，数字单元 ≥ 9 |
| `seed_l1_crypto` | 加密货币地址外泄锁定 | L1 | `SENSITIVE_TYPE` | `CRYPTO_ADDRESS` |
| `seed_l1_bankcard` | 银行卡号外泄锁定 | L1 | `SENSITIVE_TYPE` | `BANK_CARD` |
| `seed_l1_mnemonic` | 助记词外泄锁定 | L1 | `SENSITIVE_TYPE` | `MNEMONIC` |
| `seed_l2_phone` | 手机号替换发送 | L2 | `SENSITIVE_TYPE` | `PHONE`，仅出站 |
| `seed_l2_email` | 邮箱替换发送 | L2 | `SENSITIVE_TYPE` | `EMAIL`，仅出站 |
| `seed_l3_keywords` | 观察关键词报警 | L3 | `KEYWORD` | 充值 / 钱包 / 私下联系 |
| `seed_l3_delete_has_digit` | 违规删除 | L3 | `CUSTOM` | 删除前正文含数字（由 Delete Guard 硬编码检测，不走发送评估） |

实际租户规则以后台启用列表为准；seed 只是默认起点。

---

## 5. 最近 10 条窗口（现行语义）

### 5.0 触发时机（发送时）

1. Agent 点发送 / 回车时，Send Guard 先调用 Recent DLP：`当前输入框正文` + `最近已发出的最多 N 条`。
2. 译发确认弹窗点「发送」时同样评估：`待发译文` + `最近已发出的最多 N 条`（经 `send-translated-text` 主进程闸门）。
3. 若合计数字单元 ≥ 阈值：
   - **阻止本条发送**（草稿不进入会话）；
   - L1：锁定会话；L2/L3：只报警、不锁；
   - 报警 `trigger_text` 记录：`[已发送1]…[已发送k]`（若有）+ `[阻止发送] 草稿`。
4. 例：前 9 条已累计 8 个数字单元，再发含 1 个数字单元的消息 → 锁定并拦发。
5. 打开会话或 DOM 变化时的扫描**只更新诊断**，不自动锁。

### 5.1 窗口怎么取

1. 只读当前打开会话的气泡（`#main` / Telegram 会话区），不扫左侧会话列表。
2. **先筛自己发出的气泡**，再取最近 N 条（默认 10，可由规则 `recent_window_size` 覆盖）；评估时再叠加上**本条待发草稿**。
3. 无正文的媒体/空行跳过（含纯语音气泡：时长 `0:05`、播放倍速 `1×`、HX「点击翻译语音」不计入）。
4. 去掉时间戳、通话时长、语音控件拼进 innerText 的数字后再计（避免 `15:45` / `filled0:05` 误伤）。

方向识别：

- WhatsApp：优先 `data-id` 的 `true_`（自己发）/ `false_`（对方）；其次 `message-out`、已读勾 `status-dblcheck` / `msg-check` / `msg-dblcheck`；`message-in` 与 `false_` 一律排除
- 最近窗口**只扫** `#main [data-testid="conversation-panel-messages"]` 内气泡；**排除**接管遮罩（`#hx-takeover-mask-overlay`）、DLP 锁定条（`[data-hx-lock-ui]`）等 HX 注入 UI；被接管全屏遮罩展示时**不自动锁定**（避免遮罩内时间戳等误扫）
- Telegram：`is-out` / `is-outgoing` / `.out`

对方消息再长的号码也**不会**触发本规则。

### 5.2 什么叫「数字单元」

默认阈值 **≥ 9**（`digit_unit_threshold`）。每个阿拉伯数字 1 单位，每个英文数字词 1 单位（`zero`…`nine`，口语 `oh` 算 zero）。

会命中的形态：

- 连续/带分隔符阿拉伯数字：`1234567890`、`+60 12 345 6789`
- 英文数字词：`one two three … nine`
- 混合：`1 two 3 four 5 six 7 eight 9`
- **跨自己发出的多条拆分累计**：如自己连发 `123` / `1234` / `123` / `1`

风险类型（metadata，无原文）：`PHONE_LIKE_SEQUENCE` / `DIGIT_WORD_SEQUENCE` / `MIXED_DIGIT_SEQUENCE` / `SPLIT_NUMERIC_SEQUENCE_LAST_10`。

### 5.3 窗口规则的等级

`RECENT_10_WINDOW` 也可以配成 L2/L3：

- L1：发送时阻止 + 锁会话 + 报警
- L2/L3：发送时阻止 + 只报警，不锁

同一窗口可挂多条该类型规则；锁/报一次，后台展示按规则类型分组，避免「最近10条窗口 · A；最近10条窗口 · B」重复前缀刷屏。

---

## 6. 锁定、解锁、同步

### 6.1 桌面锁定

- 页内 store：`window.__hxRecentDlp`（WA）/ `window.__hxTgRecentDlp`（TG）
- 页内 overlay + 输入/发送守卫
- 外壳全屏遮罩：`DlpSessionLockOverlay`（保留顶部退出）
- 主进程 `POST /dlp/locks` 后，后台出现会话锁记录

### 6.2 解锁

- Agent 不能解。
- Admin 在后台点解锁 → `POST /dlp/locks/:id/unlock` → 桌面 `GET /dlp/locks/active` 看到 `recently_unlocked` 才真正解开。
- **强制退出登录只允许发生在 Admin 远程解锁应用成功时**；发送触阈上锁只应锁定会话并上报报警/锁定记录，不得踢出。
- **不要**在「本地已锁、后台还没锁」时把窗口内旧 `recently_unlocked` 当成新解锁（否则会误踢且锁记录写不上）。本地未锁时会把陈旧解锁标记为已应用。
- Admin 解锁 = **按平台 message id 豁免**锁定时快照的出站数字气泡（WA `data-id` / TG `data-mid`）；**纯文字不豁免**：
  - **上锁时**：桌面快照待豁免 message id，随 `POST /dlp/locks` 写入会话锁表字段 `pending_exclusion_message_ids`。
  - **Admin 解锁时**：后端先把 pending ids 写入 `dlp_recent_exclusions`，再改锁状态并强制登出；桌面**不再**在解锁瞬间 `POST /dlp/recent-exclusions`。
  - 桌面解锁后 / 重登后：规则检测**只认线上** `GET /dlp/recent-exclusions`（不合并本地缓存作权威判断）。
  - 同一账号环境 + 平台豁免集合上限 **50**；超出按 `created_at` 删最旧。
  - **草稿永不豁免**；解锁后若**仅草稿**数字单元 ≥ 阈值，仍会再次锁定并拦发。
  - 优先读平台 id（WA 含子孙节点 `data-id`；TG 含子孙 `data-mid`）；仍无平台 id 时用正文指纹 `hxfp:…`（不可逆，仅匹配）。
  - WA：`true_<jid>_<msgid>` / `false_<jid>_<msgid>` 与短 `msgid` 统一归一化后再匹配。
  - **只豁免锁定快照里的那些 message id**；之后再发的相同文案（如新的「123」）照常计入，除非再次锁定后解锁。
  - 无平台 id 时才用正文指纹 `hxfp:…`（同文案会共用指纹，属兜底局限）。
  - 之后新发出的气泡照常计入；合计再达阈值会再锁。
- 兼容：仍保留会话内 risk acknowledge；主路径以 message-id / 指纹豁免为准。

### 6.3 策略拉取

桌面优先 `GET /dlp/policies/runtime`（任意已登录角色，只返回已启用规则）。失败则用内存缓存，再失败用内置 seed。轮询刷新；指纹不变时仍会把最近窗口配置重新注入页面。

注入脚本必须自包含（`Function.toString()` / `serializeForInjection`）。新增页面里调用的函数必须写进注入 defs，否则脚本崩溃、窗口扫描为 0。

---

## 7. 报警与通知

- 桌面 drain 事件 → `POST /dlp/alerts`（有 `policy_rule_ids` 才同步后台）。
- 报警 metadata：类型、数量、hash、等级、动作；**默认不把聊天原文写入审计日志**。
- 后台详情可展示 `trigger_text`（命中片段，用于运营核对；长度截断）。
- 原因展示：按规则类型分组，例如 `最近10条窗口 · 最近10条长数字锁定`。
- 可选 Telegram / Webhook 通知模板，变量含 `reason`、`trigger_text`、员工、平台等。

---

## 8. 平台与关键文件

| 层 | 职责 | 路径 |
|----|------|------|
| 数字检测 | 单条 / 窗口聚合 | `apps/desktop/electron/numeric-sequence-detector.ts` |
| 策略引擎 | 本地评估、seed | `apps/desktop/electron/dlp-policy-engine.ts` |
| WA 最近窗口 | 读自己发出的气泡、锁、注入 | `apps/desktop/electron/recent-message-dlp.ts` |
| TG 最近窗口 | 同上 | `apps/desktop/electron/tg-recent-dlp.ts` |
| 注入序列化 | 去掉 CJS `exports.*` | `apps/desktop/electron/injection-serialize.ts` |
| 出站守卫 | 发送前 L1/L2/L3 | `apps/desktop/electron/wa-send-guard.ts`、`tg-send-guard.ts` |
| 删除守卫 | 删除前含数字拦截 + L3 | `apps/desktop/electron/wa-delete-guard.ts`、`tg-delete-guard.ts`；方案见 `docs/DELETE_GUARD_PLAN.md` |
| 主进程 | 拉策略、注入、drain、锁同步 | `apps/desktop/electron/main.ts` |
| 外壳遮罩 | 全屏锁 | `apps/desktop/src/workspace/DlpSessionLockOverlay.tsx` |
| 后端 | 规则 / 报警 / 会话锁 / 通知 / 最近窗口豁免 | `apps/backend/src/dlp/` |
| 后台页 | 规则 CRUD、报警、解锁 | `apps/admin-web/src/pages/security/dlp.tsx` |

平台：`whatsapp` / `telegram`。Telegram 登录后走 `tgEnablePostLoginSafety` 安装 Send Guard + 最近窗口。

---

## 9. 隐私红线

审计、diag 日志、IPC **禁止**写入：聊天原文、完整号码、银行卡、地址、助记词、DOM HTML、截图。

允许：`rule_id`、等级、命中类型、计数、不可逆 hash、user/role/platform、会话指纹、`reason_code`、`locked`。

`trigger_text` 仅用于后台报警详情 / 通知模板，不进普通 `[hx][diag]`。

锁定层只阻断交互，**从不**代发、点发送、模拟 Enter、`insertText`。

---

## 10. 和早期方案的差异（避免按旧文档改代码）

| 早期方案 | 现行 |
|----------|------|
| 最近 10 条含 incoming + outgoing | **只统计自己发出的** |
| 解锁后风险仍在则拒绝解锁并立刻重锁 | Admin 解锁 = 锁定时 pending message-id 先落库再解锁；草稿单独 ≥ 阈值仍再锁；新气泡照常计 |
| 仅 WhatsApp | WhatsApp + Telegram 对齐 |
| 规则硬编码 | 后台可配 + runtime 拉取 |
| 本地锁与后台锁简单互相同步 | 仅当后台有未消费的 `recently_unlocked` 才远程解锁 |

相关历史文档不要当现行规格：`docs/MVP3_10_RECENT_MESSAGE_DLP_LOCK_PLAN.md` §6 解锁策略、§1 范围里的 incoming+outgoing。

---

## 11. 自测要点

1. 打开自己发过拆分数字（累计 ≥ 9 单位）的会话 → 应锁。
2. 同一会话里只有对方发号码、自己没发够数字 → **不应锁**。
3. Admin 解锁后：已豁免的历史气泡不再计入；自己再发新的数字气泡 → 应再锁。草稿单独凑满阈值 → 也应再锁。
4. 发送框里打手机号点发送 → L2 应替换为 `🔒`（若该规则启用）。
5. 终端应能看到 `wa_recentdlp_sync_status` / `tg_recentdlp_sync_status`：`enabled=true`，且 `recent_messages_read` 为**自己发出的**条数。注入报错（缺函数）时这两条会变成 `*_sync_error`，窗口不会锁。
