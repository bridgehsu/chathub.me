# HX Translator — M3.7 方案：WhatsApp 可见面脱敏 + 自动 observer

> 隐私热修复（高于 M4.6）。目标：登录态 WhatsApp 全部可见 UI 敏感信息**本地展示层脱敏**，新内容**自动脱敏**。
> 强约束：privacy-redaction、platform-dom-adapter（识别+本地可逆替换）、send-guard、debugging-and-error-recovery。

---

## 1. 为什么 M3.4/M3.5 范围不够
- M3.4/M3.5 只在 **`#main` 气泡文本容器** 内脱敏（且需手动启用「气泡替换」）。
- **未覆盖**：左侧聊天列表 `#pane-side`（联系人名、消息预览中的手机号/邮箱）、联系人资料页、群资料页/成员列表、`#main` 顶部标题、搜索结果、tooltip/popover。
- **未自动**：新消息/新节点到达后不脱敏，需手动点击 → 隐私窗口期。
- 截图事故已证明：聊天列表恒含真实 PII。
→ 需要一个**通用可见脱敏层 + MutationObserver 自动化**，且**独立于「气泡翻译」开关**。

## 2. 需脱敏的 surface（surfaceType 枚举）
| surfaceType | root（多 fallback） | 处理 | 不影响 |
|-------------|---------------------|------|--------|
| `conversation_bubble` | `#main [data-testid="msg-container"]` 文本 | 就地脱敏（接 observer） | 时间/已读/引用/图片/emoji/reaction |
| `chat_list` | `#pane-side` 列表项的名称/预览文本 | 文本节点就地脱敏 | 点击会话/未读数/头像/时间 |
| `contact_profile` | 联系人资料抽屉（`[data-testid*="contact" i]` / drawer / `header` 详情区） | 电话/About/备注/共同群 文本 | 关闭/按钮 |
| `group_profile` | 群资料抽屉 | 群描述/公告/成员名中手机号 | 滚动/按钮 |
| `group_member_list` | 成员列表行 | 成员名/手机号文本 | 滚动/头像 |
| `search_results` | 搜索结果列表 | 预览文本 | 点击 |
| `header` | `#main header` 标题文本 | 标题若为手机号则脱敏 | 头像/按钮 |
| `tooltip_or_popover` | 当前打开的 WhatsApp menu/popover 文本 | 可见文本脱敏（**仅 WhatsApp UI，不碰 HX 控件**） | — |

## 3. MutationObserver 方案
- 监听 `#main`、`#pane-side`、`body`（弹窗/抽屉挂载点）的子树变化。
- **debounce**（~150ms）+ **限流**：合并突发变更，单次扫描新增/变化节点（不全量重扫）。
- 触发自动脱敏：新消息、列表新预览、打开资料/群/成员、切换会话、滚动虚拟列表重渲染。
- **幂等**：已带 `data-hx-redacted` 的文本节点跳过；fingerprint 去重。
- observer 可启停；停止后不再自动处理。

## 4. 隐私脱敏 ⟂ 气泡翻译（两个独立开关）
1. **HX Visible Privacy Redaction**（默认**开**）：自动脱敏所有可见 surface（含聊天列表/资料/群/新消息）。**不依赖**气泡翻译开关。
2. **HX Bubble Translation Demo**（默认**关/手动**）：仅测试会话气泡内 mock 译文展示，≠ 隐私脱敏。
> 即使未开启 mock 翻译，手机号/邮箱也必须自动脱敏。两层共享内存快照与 restore，但开关独立。

## 5. 新消息自动脱敏策略
- observer 捕获 `#main` 新增 msg-container → 立即 `scanSurface(conversation_bubble)` 增量脱敏新节点。
- observer 捕获 `#pane-side` 列表项文本变化（新预览）→ 增量脱敏。
- 切换会话 → `#main` 子树重建 → observer 触发全 surface rescan（debounced）。

## 6. 实现方式（强约束）
- **就地替换文本节点**（`textNode.nodeValue` 或最小文本容器），保存原文快照到内存（`window.__hxRedact`）。
- 标记 `data-hx-redacted` / `data-hx-surface` / `data-hx-fingerprint`。
- 跳过：HX 自有 UI、`footer`/输入框、发送按钮、`script/style/svg/canvas`、已处理节点。
- `redactText(text)`：若 `=== text`（无敏感）则不改。
- **禁止**：overlay/遮罩/absolute 浮层/tooltip 作主展示/截图覆盖/节点外新增脱敏块/破坏原生点击·滚动·复制·头像·未读·时间·按钮。
- **可逆**：restore 还原原文本节点；**幂等**：重复处理不二次脱敏；**reject 带 reason**。
- 诊断 JSON **不含聊天正文**；截图默认禁用（JSON-only），必要时仅裁剪单个已脱敏文本区。

## 7. 模块与函数
- `wa-visible-redaction.ts`：`findSensitiveTextNodes(root)`、`redactTextNodeInPlace(node, surfaceType)`、`createTextNodeFingerprint(node)`、`storeOriginalTextSnapshot(node)`、`restoreRedactedTextNodes(surfaceType?)`、`clearRedactionMarks(surfaceType?)`、`getVisibleRedactionStatus()`。
- `wa-surface-scanner.ts`：`findVisibleSurfaces()`、`scanSurface(surfaceType)`。
- `wa-mutation-observer.ts`：`startVisibleRedactionObserver()`、`stopVisibleRedactionObserver()`（debounce/限流）。
- 注入同源：自包含函数经 `Function.toString()` 注入（与单测同源），main 端经 executeJavaScript 编排。

## 8. 截图安全策略
- 默认 **JSON-only**（沿用 `MVP3_SCREENSHOT_SAFETY.md`）。
- 禁止全景 WhatsApp 窗口截图、禁止含 `#pane-side` 截图、禁止未脱敏资料页截图。
- 必要可视证据：仅 `cropped_redacted_bubble`（单个已脱敏区，二次扫描确认无 PII）。

## 9. 回滚方案
- 两级开关：`HX_VISIBLE_REDACTION_ENABLED`、observer on/off；关闭即 `restoreRedactedTextNodes()` → `remaining_hx_redacted_nodes=0`。
- observer 异常 → 停止 + restore + 诊断；单节点脱敏异常 → reject + 跳过，不连累其它。
- 注入脚本版本化可回滚；可 `git revert` 到 M3.6（`012258d`），WhatsApp 容器与既有气泡能力保留。
- send-guard 静态扫描硬门禁：无任何发送/插入路径。

## 10. 执行步骤
M3.7.0 文档（本批）→ M3.7.1 surface 只读采样 → M3.7.2 visible redaction engine + 单测 → M3.7.3 MutationObserver → M3.7.4 UI 控制（隐私脱敏/observer 开关 + 状态）→ M3.7.5 真机验证（聊天列表/资料/群/新消息自动脱敏 + restore + 幂等 + 安全）→ 证据 + `MVP3_7_ACCEPTANCE.json` → 提交 `fix(mvp3): auto-redact visible whatsapp surfaces`。
