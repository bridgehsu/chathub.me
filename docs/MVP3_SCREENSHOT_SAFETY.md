# HX Translator — MVP 3 截图安全规则（事故复盘 + 规则）

> 触发：M3.4b 替换后全景截图差点提交真实 PII。本文件固化规则，MVP3+ 所有 WhatsApp 证据必须遵守。

---

## 1. 事故摘要
M3.4b 完成「原气泡内部替换」后，编排对 WhatsApp 容器做了全景截图。截图被初始「敏感扫描」判定为 safe（`#main` 会话面板内手机号/邮箱已脱敏），但**左侧 WhatsApp 聊天列表 `#pane-side` 仍包含真实 PII**：联系人名、手机号、一个密码、消息预览。因此该全景截图**不安全**，已删除、**从未提交**。

## 2. 根因（三层）
- **L1**：截图被判 safe，却含真实 PII。
- **L2**：脱敏与敏感扫描只覆盖 `#main` 会话面板；而全景截图还包含 `#pane-side`（聊天列表）、conversation header（联系人名）、tooltip 等区域，这些区域从不被脱敏，也未被扫描。
- **L3**：**WhatsApp 全景截图天然可能包含聊天列表的真实联系人与消息预览**，不能依赖「对会话面板内容扫描」来保证整张截图安全。元素级脱敏 ≠ 整图安全。

## 3. 新规则（强制）
- ❌ 禁止提交 **WhatsApp 全景截图**。
- ❌ 禁止提交包含 **`#pane-side`（聊天列表）** 的截图。
- ❌ 禁止提交包含 **WhatsApp header 联系人信息** 的截图。
- ✅ 默认使用 **JSON-only 证据**（计数 / 结构 / hash / selector）。
- ✅ 如必须可视证据，**只允许裁剪单个已处理气泡区域**（cropped_redacted_bubble），且：
  1. 截图前确认该气泡内容已脱敏；
  2. 截图后**二次扫描**确认无手机号 / 邮箱 / 地址 / 银行卡 / 加密货币地址 / 助记词 / 密码等敏感信息；
  3. 裁剪区不得包含联系人名 / 头像 / 聊天列表 / header。
- ✅ 无法确认安全时，**不保存截图，只保存 JSON**。

## 4. 后续验收规则（evidence_scope）
所有 MVP3+ WhatsApp 证据必须在其诊断 JSON 中标注 `evidence_scope`。
**允许的 evidence_scope**：
- `json_only`
- `cropped_redacted_bubble`
- `hx_shell_without_chat_content`（HX 自有外壳，原生 WhatsApp 内容不在 React 截图中，如 MVP2 的 hx-chrome 截图）

**禁止的 evidence_scope**：
- `full_whatsapp_window`
- `pane_side_visible`
- `unredacted_chat_visible`

## 5. 代码硬化
- M3.4b 编排已移除任何全景截图捕获；只产出结构化诊断 JSON。
- 敏感扫描（截图门）即便保留，也仅作为辅助；**整图安全不可依赖内容扫描**，故默认不截全景图。

## 6. 既有证据合规性
- `docs/evidence/mvp2-*.png`：QR 登录页 / HX 外壳占位 / 诊断面板（`hx_shell_without_chat_content` 或 QR 公共页），**不含真实聊天内容**。
- `docs/evidence/mvp3-*`：**全部 JSON-only**，无任何 WhatsApp 截图。
- M3.4b 的 after / restored 全景截图：**已删除，从未提交**。
