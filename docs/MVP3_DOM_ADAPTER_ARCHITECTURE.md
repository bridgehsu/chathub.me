# HX Translator — MVP 3 DOM Adapter 架构

> 强约束：platform-dom-adapter。仅在已登录 WhatsApp Web 主界面运行；识别 + 本地可逆替换；不静默丢消息、reject 必带 reason。

---

## 1. 运行位置与注入方式
- 由 **main 进程** 通过 `whatsappView.webContents.executeJavaScript(SCRIPT, true)` 注入**版本化**脚本（`adapterVersion`，如 `wa-adapter-1.0.0`），可回滚到上一版。
- 脚本运行在 WhatsApp 页面世界，但 HX 不向页面 `window` 暴露能力（最小面）；与主进程经一次性返回值/分段调用通信。
- 注入失败 / selector 全 fallback 失效 → 返回诊断 JSON，不静默。

## 2. 核心 API（M3.2 实现）
```
findMessageBubbles(): Bubble[]           // 多 selector fallback 定位气泡容器
getBubbleTextContainer(bubble): Element  // 定位气泡内"可见文本"容器（非时间戳/状态/引用区）
classifyBubbleType(bubble): Type         // text|image|voice|sticker|quote|reaction|system
createMessageFingerprint(bubble): string // 稳定指纹，用于幂等/去重
markBubbleProcessed(bubble, fp)          // 打 data-hx-* 标记
storeOriginalBubbleSnapshot(bubble)      // 处理前保存原始子树（可逆）
rejectWithReason(bubble, reason)         // 结构不符/不可解析 → 记录 reason，不改 DOM
```

## 3. 多 selector fallback（语义 > 结构 > className）
每个目标维护**有序候选**，命中即停；全失效 → 诊断。
| 目标 | 候选（按优先级，示例） |
|------|------------------------|
| 消息行 | `[data-testid="msg-container"]` → `[role="row"]` 内含 `.copyable-text` → 结构：含时间戳+文本的最小容器 |
| 文本容器 | `.copyable-text span.selectable-text` → `.selectable-text[dir]` → copyable-text 下最深纯文本 span |
| 方向 | 结构/对齐特征（容器在行内左/右、ack 图标位置）+ `message-in/out`（兜底，已知易失效） |
| 时间戳 | `[data-testid] time` / 行尾 meta 区（**只读保留**） |
| 已读状态 | `span[data-icon^="msg-"]`（dblcheck 等，**只读保留**） |
| 引用 quote | 气泡内引用卡片容器（**只读保留**） |
| 图片 | `img[src^="blob:"]` / image-thumb（**只读保留**） |
| reaction | 气泡上的 reaction 容器（**只读保留**） |
| 输入框/发送按钮 | compose-box-input / data-icon=send（**仅计数，禁操作**） |

> 来自 M2.7 真机：`div.message-in/out` 命中 0，故方向判定**不得依赖**该 class，优先结构特征。

## 4. 增量采集
- `MutationObserver` 监听消息滚动容器（`#pane-side` 对应聊天区 / `[data-testid="msg-container"]` 的祖先 scroller），**只处理新增/变化节点**，禁止全量轮询。
- 滚动出现的新气泡进入处理队列；已带 `data-hx-processed` 的跳过（幂等）。

## 5. fingerprint
- `fp = hash(convKey + direction + tsText + textHash)`；`textHash` 用文本内容 hash（**不存原文**，仅 hash 用于去重）。
- 仅用于幂等/去重；**不入库**（MVP 3 不做消息入库）。

## 6. 分类
`text / image / voice / sticker / quote / reaction / system`。仅 `text`（及含文本的 quote 的文本部分）参与替换；其余**只读保留**，不改。

## 7. 处理标记（幂等 + 诊断）
- `data-hx-processed="<adapterVersion>"`、`data-hx-message-fingerprint`、`data-hx-redacted`、`data-hx-translated`、`data-hx-rejected-reason`。

## 8. 失败处理（不静默、不强改）
- 任一目标 fallback 全失效或结构不符 → `rejectWithReason(bubble, reason)`：打 `data-hx-rejected-reason`，计入诊断 `rejected[]`，**不修改可见文本**。
- selector 集失效整体 → 输出 `selector_diag`（failed_targets + tried_selectors + platform_hint），停止替换、保持原生展示。

## 9. 诊断输出（对接 platform-dom-adapter 输出格式；无正文）
```json
{
  "adapterVersion": "wa-adapter-1.0.0",
  "captured": [{ "fingerprint": "…", "direction": "incoming|outgoing", "type": "text|image|quote|reaction|…" }],
  "rejected": [{ "reason": "…", "node_summary": "tag/attrs only, no text" }],
  "selector_diag": { "failed_targets": [{ "target": "…", "tried_selectors": [] }], "platform_hint": "…" }
}
```
> `captured[]` **不含 raw_text**（MVP 3 红线：不读正文入日志/诊断）；`node_summary` 仅标签/属性摘要，不含文本。

## 10. 安全边界
- 只读识别 + 仅对**文本容器子树**做本地可逆替换；不动结构、不发送、不插入、不点击。
- 版本化、可回滚；与 MVP 2 安全基线一致（contextIsolation/sandbox/webSecurity 开）。
