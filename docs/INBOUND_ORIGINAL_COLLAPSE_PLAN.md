# 收信翻译 · 原文自动折叠（WhatsApp + Telegram）

> 状态：方案说明（未实现）  
> 日期：2026-08-21  
> 范围：桌面端收信气泡内「原文 / 译文」展示；不含译发确认弹窗、不含语音/图片点译第一期。

---

## 1. 需求

同时覆盖 **WhatsApp** 与 **Telegram** 收信翻译展示：

1. 对话框里**原语句与译文不是同一种语言**时；
2. 若**原文超过两句**，原文**自动折叠**；
3. 提供**点击展开**按钮，用于查看完整原语句；
4. **译文正常完整展示**（不折叠）。

同源语言、短原文、翻译失败等场景：保持现状（原文不折叠）。

---

## 2. 代码现状

### 2.1 展示模型

两边都是：**原气泡正文不动，译文挂在下方**。

| 平台 | 主要文件 | 译文挂载 |
|------|----------|----------|
| WhatsApp | `apps/desktop/electron/translation-dom.ts` → `applyDriver` | 在 `.copyable-text` 等容器下追加分隔线 + `[data-hx-translated]` + 重译按钮 |
| Telegram | `apps/desktop/electron/tg-translation-dom.ts` → `paintInBubblePanel` | 气泡内 `[data-hx-tg-translation]` 面板，只放译文 |

结构示意：

```
[原气泡正文 —— 平台原生节点，当前始终全量展开]
──────── 分隔线 ────────
[译文 / 同源提示 / 失败提示]  [重译]
```

壳层 `ChatBubble`（`apps/desktop/src/workspace/ChatBubble.tsx`）是早期静态三段式 demo，**真机收信不走该组件**。

### 2.2 已有、可复用

| 能力 | 位置 | 说明 |
|------|------|------|
| 同源跳过 | API `skipped_same_language`、`detected_source_lang` | 已是目标语则不调翻译 |
| 语言等价 | `apps/desktop/src/api/translationLang.ts` → `langsEquivalent` / `looksLikeTargetLanguage` | 归一化后比较 |
| 同源 UI | WA：`data-hx-translation-same-lang`；TG：`same_lang` tone | 提示「已是目标语言，未调用翻译」 |
| 折叠 UI 先例 | `TranslateConfirmModal` 的 hop 折叠 | 仅 React 弹窗，不是气泡 DOM |

### 2.3 缺口

- 气泡内**无**原文折叠 / 展开控件。
- **无**「两句」切分与计数实现。
- WA / TG 挂载点不同，折叠需分别接到各自的**原文节点**上。

---

## 3. 产品规则（建议）

### 3.1 何时折叠（全部满足）

1. 本次应用结果 **不是** `skipped_same_language`（异语才折）；
2. 原文句子数 **> 2**；
3. 已成功挂上译文（`translated` 成功态）。

不满足任一条 → 原文保持全开。

### 3.2 「两句」怎么数（待产品确认）

推荐默认（实现前需拍板）：

- 先按换行拆段，再对每段按句末标点切分：`。！？；…` 与 `.!?`；
- 去掉空白段后计数；
- **> 2** 才折叠。

备选：仅按换行算「句」（适合客服多段粘贴）。文档实现章节以最终拍板为准。

### 3.3 交互

| 状态 | 原文 | 译文 | 控件 |
|------|------|------|------|
| 默认（应折叠） | 约两行 / 两句预览 + 省略 | 完整显示 | 「展开原文」 |
| 已展开 | 完整显示 | 完整显示 | 「收起原文」（可选，建议有） |
| 同源 / 短文 / 失败 | 完整显示 | 按现有逻辑 | 无折叠按钮 |

### 3.4 第一期范围

- **做**：文本正文气泡（WA `#main` 会话区 / TG 聊天气泡）。
- **暂不做**：引用块单独折叠、语音/图片点译结果区、译发确认弹窗原文。

---

## 4. 技术思路

### 4.1 原则

- 译文仍进**原气泡内部**；禁止用全屏 overlay 盖住聊天（与现有翻译 / 安全规范一致）。
- 折叠只改**原文可见区域**的展示（CSS / 包装节点），不删原文、不改聊天归档正文。
- 控件打 `data-hx-ui`（及平台专用属性），避免被 DLP Recent-10、红action、翻译采集误扫。
- WA Lexical / TG 虚拟列表可能重绘 DOM：折叠状态用属性持久化，必要时由现有 translation keeper / observer **重新应用**。

### 4.2 建议模块拆分

1. **公共逻辑**（可抽共享或两端各注入一份同构函数）  
   - `countMessageSentences(text)`  
   - `shouldCollapseOriginal({ sameLanguage, sentenceCount, hasTranslation })`

2. **WhatsApp**（`translation-dom.ts`）  
   - 在 `applyDriver` 成功写入译文后，定位正文容器（优先 `.copyable-text` / 已采过的 mount）；  
   - 满足条件则给原文区域加折叠样式 + 「展开原文」按钮；  
   - `removeExistingTranslation` / 重译时清理折叠控件，再按新结果重算。

3. **Telegram**（`tg-translation-dom.ts`）  
   - 在 `paintInBubblePanel`（或 `applyDriver` 成功路径）对 `getTgBubbleTextContainer` 做对称处理；  
   - 语音/文件气泡继续走现有跳过逻辑，不挂折叠。

4. **测试**  
   - 句数边界：2 句不折、3 句折；  
   - 同源不折；  
   - 异语长文默认折、点击展开/收起；  
   - 重译后状态正确；  
   - 注入序列化 / send-guard 扫描不因新增 DOM 误报（按现有 checklist）。

### 4.3 语言判断

直接复用现有字段，避免再猜语言：

- `result.skipped_same_language === true` → 不折叠；  
- 否则视为异语（与当前「已翻译并展示译文」一致）。

若后续要更严：可用 `detected_source_lang` + 用户 `target_lang` 再经 `langsEquivalent` 二次确认；第一期不必重复检测。

---

## 5. 验收要点

- [ ] WA：异语且原文 > 2 句 → 原文默认折叠，译文完整，可展开查看原文。  
- [ ] TG：同上。  
- [ ] 同源提示场景：原文不折叠。  
- [ ] 原文 ≤ 2 句：不折叠。  
- [ ] 展开/收起不触发平台原生误操作（不点到回复/菜单）。  
- [ ] 滚动、切会话、重译后折叠行为仍正确。  
- [ ] 无聊天原文进日志；控件不进入 Recent-10 数字扫描。

---

## 6. 待确认

1. 「两句」按**换行**、**句末标点**，还是**两者结合**？  
//两者结合方法
2. 折叠高度：固定约两行视觉高度，还是严格只露前两句文字？  
//固定约两行视觉高度
3. 是否需要「收起」按钮，还是只「展开」一次？  
//展开一次
4. 引用消息、图文混排气泡是否第二期再做？
//暂不处理 

确认后即可按第 4 节落地实现；本文仅方案，**当前仓库尚未改代码**。
