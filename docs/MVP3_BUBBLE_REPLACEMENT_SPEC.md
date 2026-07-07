# HX Translator — MVP 3 气泡内替换规范

> 红线：**只在原 WhatsApp 气泡内部**重组文本；**禁止** overlay / 遮罩 / 浮层 / tooltip / popover / 气泡外独立翻译块。可逆 + 幂等 + 失败 reject。

---

## 1. 展示格式（气泡内部）
```
┌─ 原 WhatsApp 气泡（结构/时间戳/已读/引用/图片/reaction/emoji 保留）─┐
│ [脱敏后的原文]                                                      │
│ ────────────────  （气泡内 HX 分隔元素）                            │
│ [mock 翻译]                                                        │
│                                          12:00  ✓✓                 │
└────────────────────────────────────────────────────────────────────┘
```
- 仅替换/重组**文本容器**（`getBubbleTextContainer()` 返回的元素）的子树。
- 分隔线与译文为 HX 注入的**气泡内子元素**（带 `data-hx-*`），**不是**浮层。

## 2. 替换流程（M3.4）
1. `findMessageBubbles()` → 过滤 `text`/含文本 quote。
2. 已 `data-hx-processed` → 跳过（幂等）。
3. `storeOriginalBubbleSnapshot(bubble)`：深拷贝文本容器原始 HTML 至内存映射（fingerprint → originalNode）。**原文仅驻内存**，不落日志/不导出。
4. 取容器文本 → `redact()` 脱敏 → `mockTranslate()` 生成 mock 译文。
5. 在文本容器内重组为：脱敏原文行 + `div[data-hx-divider]` + `div[data-hx-translated]`（mock 译文）。
6. 打标记：`data-hx-processed/redacted/translated`、`data-hx-message-fingerprint`。
7. 失败（容器缺失/结构异常）→ `rejectWithReason()`，保持原生展示。

## 3. 幂等
- 入口判断 `bubble.hasAttribute('data-hx-processed')` → 跳过。
- 重组使用「替换容器内容」而非「append」，即使误触也不叠加。
- 滚动重入：同 fingerprint 不重复处理。

## 4. 可逆
- `restoreBubble(bubble)`：用内存快照还原文本容器原始子树，移除所有 `data-hx-*`。
- `restoreAll()`：遍历已处理气泡还原；清空处理标记与内存快照。
- 关闭 HX 替换开关 → 自动 `restoreAll()`，恢复原 WhatsApp 展示。

## 5. 必须保留的原生元素与交互
时间戳、已读状态图标、引用卡片、图片、附件、emoji、reaction、复制（copyable-text 选区）、原生滚动、点击。
- 只动文本容器子树；**不移除/不重排**上述节点；不解绑事件。

## 6. 禁止（运行期可检测）
- ❌ `position: absolute/fixed` 的 HX 翻译浮层；❌ 气泡外创建翻译块；❌ tooltip/popover/title 作为主译文。
- **no-overlay 校验**：运行期断言「所有 `data-hx-translated/divider` 节点的最近定位祖先仍是原气泡容器，且自身非 absolute/fixed」；静态扫描脚本检测源码无 overlay 式实现。

## 7. 诊断（无正文）
`BUBBLE_REPLACEMENT_DIAGNOSTIC.json`：
```json
{
  "adapterVersion": "wa-adapter-1.0.0",
  "processed_count": 0,
  "redacted_count": 0,
  "translated_count": 0,
  "rejected": [{ "reason": "", "node_summary": "" }],
  "idempotent_skips": 0,
  "restored_count": 0,
  "overlay_detected": false,
  "no_send_action_confirmed": true,
  "no_chat_text_logged": true
}
```

## 8. mock 翻译
- `mockTranslate(text)`：固定/本地假翻译（如前缀标记 `「译」…` 或固定中文样例）；**不接** Google Cloud Translation / 真实 AI。
- 脱敏在翻译前作用于原文；mock 译文中的敏感片段同样以脱敏占位呈现。
