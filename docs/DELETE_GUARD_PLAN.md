# 删除守卫（Delete Guard）落地方案

> 状态：**已落地（含聊天级限制 + 子账号自由删除权限）**  
> 日期：2026-08-26  
> 范围：仅 **HX Desktop 当前客户端**内的 WhatsApp / Telegram；不覆盖手机端、其他电脑、未注入脚本的页面。

实现入口：

- `apps/desktop/electron/wa-delete-guard.ts` / `tg-delete-guard.ts`
- Main：登录后注入 + drain → `POST /dlp/alerts`；`delete_unrestricted` 来自子账号权限
- Seed：`seed_l3_delete_has_digit` / `seed_l3_delete_chat` / `seed_l3_clear_chat`
- Admin 子账号管理：「自由删除」开关（默认限制中）

---

## 1. 目标（已确认）

在客服于 **本机 HX 桌面端** 删除某条消息时：

1. **删除前**读取该条消息原文；
2. 若原文 **包含数字**（任意 `\d`）→ **阻止删除**；
3. 桌面端 **弹窗提示**：「涉嫌敏感内容，不允许删除」；
4. 同时向后端写入 **DLP 报警**：
   - **报警原因**：`违规删除`
   - **触发内容**：用户试图删除的消息原文（走现有 `trigger_text` 加密存储）
   - **等级**：**三级警告**（`LEVEL_3_ALERT_ONLY`）
5. 与现有报警列表 / 详情 / Telegram 推送联动（复用 `/dlp/alerts`）。

不在本方案内：

- 其他设备 / 手机 App 删除；
- 注入失败时的协议级拦截；
- L1 锁会话、L2 替换（本功能固定 L3 + 阻止删除）。

---

## 2. 行为定义

| 项 | 约定 |
|----|------|
| 平台 | WhatsApp + Telegram（同一套规则） |
| 生效范围 | 仅当前 Electron 内已注入的 WebContentsView |
| 触发动作 | 用户通过原生菜单删除 / 撤回（含「对我删除」「对所有人删除」等入口，凡本客户端可点到的删除确认） |
| 检测对象 | **当前要删的那一条**消息正文（原文，不含 HX 译文 chrome） |
| 命中条件 | 正文中存在至少一个阿拉伯数字 `0-9`（`/\d/`） |
| 命中动作 | ① `preventDefault` 阻止删除 ② 桌面弹窗 ③ 上报 L3 报警 |
| 未命中 | 放行，走平台原生删除；可继续走现有归档 `op: delete`（与守卫无关） |
| 方向 | **双向**：自己发的、对方发的，只要在本客户端删且含数字，都拦 |

### 2.1 「包含数字」口径（MVP）

- 规则：`/\d/` 任一命中即拦。
- 已知误伤：时间戳旁数字、序号、「第1条」等；产品已接受「宁可多拦」。
- 不复用 Recent-10「数字单元 ≥ 9」阈值（那是发送侧规则）；删除侧按产品要求用「有数字就拦」。

### 2.2 不拦的内容类型（MVP）

- 纯媒体 / 纯语音且 **无可读文本 body** → 不拦（无数字可检）；后续若要拦「媒体 caption 含数字」再扩。
- 引用块单独删除（若平台支持）→ 第一版可只拦主气泡正文；引用内数字不单独扫（降低复杂度）。

---

## 3. 与现有 DLP 报警联动

复用现有链路（与 Send Guard / Recent DLP 相同）：

```
注入页 enqueue 事件 → Main drain → POST /dlp/alerts
  → metadataEncrypted（含 trigger_text）
  → Admin 报警列表 / 详情「触发内容」
  → 可选 Telegram 推送模板 {{reason}} / {{trigger_text}}
```

### 3.1 上报字段约定

| 字段 | 值 |
|------|-----|
| `level` | `LEVEL_3_ALERT_ONLY` |
| `severity` | `medium`（或与现有 L3 一致；**勿用 critical**，避免被 resolve 成 L1） |
| `action_taken` | `block_delete` 或 `DELETE_GUARD_BLOCKED` |
| `source` | `desktop_delete_guard` |
| `platform` | `whatsapp` / `telegram` |
| `reason_code` | `违规删除`（展示用原因文案；若库内更习惯英文码，可用 `DELETE_VIOLATION`，**Admin 展示映射为「违规删除」**） |
| `sensitive_types` | `["HAS_DIGIT"]` |
| `trigger_text` | 试图删除的消息原文（≤ 4096，后端已支持加密入库） |
| `rule_ids` | `["seed_l3_delete_has_digit"]`（固定 seed，便于统计） |
| `dedup_key` | L3 现有逻辑可不强制 dedup；可选 `delete_guard:{msg_id}:{hash}` 防连点刷屏（如 30s 内同消息只报一次） |

### 3.2 Admin / 推送展示

- 报警原因列 / Toast：显示 **「违规删除」**
- 详情「触发内容」：解密后的 `trigger_text`（想删的原文）
- Telegram 通知模板已有 `{{reason}}`、`{{trigger_text}}`，将 `reason` 填为「违规删除」即可联动

### 3.3 桌面弹窗文案（固定）

- 标题或正文：**涉嫌敏感内容，不允许删除**
- 形式：本机 Modal / 系统级对话框均可；**不要**只 Toast 一下就消失（产品要求「弹窗提示」）
- 确认按钮：关闭即可；**无「仍要删除」绕过**

---

## 4. 技术路径

### 4.1 核心原则

与 Send Guard 相同：**删除前阻断**。  
**不能**依赖 `Store.Msg.on("remove")` / 归档 deleted 事件（那时正文常已空，且消息已删）。

### 4.2 拦截时机（capture 阶段）

1. 打开消息菜单时，记录 **目标气泡**（`message_id` + DOM 引用）。
2. 用户点击删除相关菜单项 / 确认弹窗「删除」按钮时：
   - 读取正文（见 4.3）
   - `/\d/` 命中 → `preventDefault` + `stopImmediatePropagation` → 弹窗 → enqueue 报警
   - 未命中 → 不拦截

WA / TG 各自维护菜单与确认框 selector（需 Phase 0 PoC 钉死中英文文案）。

### 4.3 正文读取顺序

1. **DOM 实时读**（优先）：排除 `[data-hx-translated]`、`[data-hx-ui]` 等 chrome  
   - WA：`selectable-text` / `msg-text`  
   - TG：`readTgBubbleText` 同源逻辑  
2. **本地缓存兜底**：消息出现时写入 `id → body`（可与归档 create 同源）；DOM 折叠 / 虚拟列表抽空时用缓存  
3. 两者皆空 → **放行删除**（无法证明含数字；可打诊断计数，不报警）

### 4.4 模块建议

| 文件 | 职责 |
|------|------|
| `apps/desktop/electron/wa-delete-guard.ts` | WA 注入：菜单钩子、读文、拦截、enqueue |
| `apps/desktop/electron/tg-delete-guard.ts` | TG 同上 |
| `apps/desktop/electron/main.ts` | drain → `/dlp/alerts`（已有 `trigger_text` 路径，扩展 `source=desktop_delete_guard`） |
| Admin DLP 页 | 原因展示映射「违规删除」（若 `reason_code` 用英文码） |

可选 seed：`seed_l3_delete_has_digit`（`LEVEL_3_ALERT_ONLY`，`scan_direction: delete_attempt`），便于后台统计；MVP 也可硬编码规则 ID，不先做后台可配表单。

### 4.5 进程与隐私

- 明文仅存在于：注入页内存 → Main 上报 body → 后端 `metadataEncrypted.trigger_text`
- **禁止**写入普通 diag 日志 / evidence JSON
- Renderer 弹窗只显示固定提示文案，**不展示**消息原文（原文只进报警详情权限链路）

---

## 5. 与归档的关系

| 场景 | 行为 |
|------|------|
| 守卫拦截成功 | 平台消息仍在；**不**发 `op: delete`；另写 L3 报警 |
| 守卫放行后用户删成功 | 现有 WA 归档 delete 照常；TG 删除归档仍按既有进度 |
| 手机端删除 | 本方案不管；若已归档，WA 仍可能收到 remove 标删 |

---

## 6. 分阶段实施

### Phase 0 — PoC（先做，再写业务代码）

- [ ] WA：右键 → Delete / 确认框，能否在确认前稳定读到正文并 `preventDefault`
- [ ] TG：同上
- [ ] 记录 selector / 文案（中英）到诊断 JSON（无正文）

### Phase 1 — MVP

- [ ] WA + TG Delete Guard 注入与启停
- [ ] `\d` 检测 + 阻止 + 桌面弹窗
- [ ] Main 上报 L3 + `reason`/`reason_code` = 违规删除 + `trigger_text`
- [ ] Admin 列表可见原因「违规删除」、详情可见触发内容
- [ ] 单测：含数字拦、无数字放行、无正文放行、metadata 含 trigger_text、level=L3

### Phase 2 — 打磨（可选）

- [ ] 同消息短时 dedup，防连点刷报警
- [ ] caption / 引用块扩展
- [ ] 后台可配「删除扫描」规则（改阈值、关键词）

---

## 7. 验收清单

- [ ] WA：含数字消息点删除 → 消息仍在 + 弹窗「涉嫌敏感内容，不允许删除」
- [ ] WA：无数字消息 → 可正常删除
- [ ] TG：同上两条
- [ ] 后台 DLP 报警出现一条：原因 **违规删除**、等级 **三级**、触发内容 = 试图删除的原文
- [ ] 仅本客户端生效；不声称拦截其他端删除
- [ ] 普通日志无明文聊天

---

## 8. 已拍板摘要

| 问题 | 决定 |
|------|------|
| 其他端删除 | 不考虑 |
| 命中条件 | 正文含数字即拦 |
| 客户端提示 | 弹窗：涉嫌敏感内容，不允许删除 |
| 报警原因 | 违规删除 |
| 报警等级 | 三级（`LEVEL_3_ALERT_ONLY`） |
| 触发内容 | 想删的原文 → `trigger_text` |
| 平台 | WhatsApp + Telegram |

---

本文确认后即可按 Phase 0 → Phase 1 开工；**当前仍不改业务代码**，除非产品明确要求开始实现。

---

## 9. 实现备注（2026-08-25）

Phase 1 已合入代码：删除菜单/确认点击 capture 拦截；含数字则弹窗并上报 L3；`trigger_text` 为试图删除的原文；原因「违规删除」。请重启 desktop 后在真机会话验证 WA/TG 菜单文案是否命中（中英文 Delete/删除）。
