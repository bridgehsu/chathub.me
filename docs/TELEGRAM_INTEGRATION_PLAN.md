# Telegram 接入落地方案（基于现有 WhatsApp 架构）

> 状态：方案文档；进度见 `TELEGRAM_PHASE0_PHASE1_PROGRESS.md` / `TELEGRAM_PHASE2_PROGRESS.md` / `TELEGRAM_PHASE3_PROGRESS.md`；实机清单见 `TELEGRAM_MANUAL_TEST_CHECKLIST.md`  
> 日期：2026-07-22（进度更新 2026-08-03）  


> 配套：`docs/ARCHITECTURE_DRAFT.md`、`docs/MILESTONES.md`、`docs/MVP2_WEB_CONTENTS_VIEW_ARCHITECTURE.md`、`docs/MVP3_DOM_ADAPTER_ARCHITECTURE.md`  
> 前提：生产主链路仍是 WhatsApp Web + Electron WebContentsView；Telegram 已完成 Phase 0–3 桌面接入（含归档/Presence/接管遮罩/媒体点译/素材·TTS），管理端 polish 见 Phase 5。

---

## 1. 结论摘要

| 层级 | 结论 |
|------|------|
| **后台 API / 策略 / 翻译识别 / 分配 / 审计 / 内部 IM** | 大多可直接复用，只需把 `platform` 从硬编码 `"whatsapp"` 改为可配置并补齐 Telegram 枚举校验 |
| **桌面端外壳 UI（侧栏、平台栏、会话环境模型）** | 可半复用：已有 `telegram` 占位与 `Platform` 类型，需接通环境切换与 Host 组件 |
| **所有 `wa-*` 注入、DOM 适配、发送、归档抓取、在线心跳、接管遮罩** | **必须按平台重写/新增 `tg-*`（或统一 Plugin）**，不能直接套用 WA 选择器与 `WAWeb*` Store |
| **推荐接入路径** | **Telegram Web（`web.telegram.org`）+ 与 WA 同构的 PlatformPlugin**，最大化复用翻译/DLP 策略/归档入库/分配；TDLib 作后续稳态备选，Bot API 不适合本产品客服坐席场景 |

**一句话**：后台与策略层约 **六成可套用**；客户可见的桌面行为几乎全部在 `apps/desktop/electron/wa-*.ts` 与 `main.ts` 的 WA 专属逻辑里，Telegram 要新增一套「页面适配器」，而不是改几处字符串。

---

## 2. 现状速览（WA 已落地）

```
桌面 Electron Main
  ├─ WebContentsView → https://web.whatsapp.com
  ├─ partition: persist:hx-whatsapp-{hash}
  ├─ wa-preload + executeJavaScript(注入脚本)
  │    ├─ 翻译 DOM 采集/挂载（translation-dom）
  │    ├─ Send Guard / 出站译发预览
  │    ├─ 可见脱敏 / 最近消息锁
  │    ├─ 归档（Store.Msg / DownloadManager）
  │    ├─ 发送（文本/语音/文件/素材）
  │    ├─ 在线心跳 / 接管遮罩
  │    └─ 媒体抽取 → 后端 OCR/STT
  └─ React 外壳（ClientShell / WhatsAppHost）
         │ HTTPS
         ▼
后台：Auth / RBAC / 翻译 / 媒体识别 / DLP 策略 / 归档表 / 分配 / 接管 / 审计
```

平台字段在后端多为 **字符串**（`AccountEnv.platform`、`Customer.platform`、翻译/DLP 请求体默认 `"whatsapp"`），管理端分配页已列出 `telegram`，但桌面会话环境仍写死 WhatsApp。

---

## 3. 可直接套用（或仅需传 platform）

这些模块 **不依赖 WA DOM / Store**，Telegram 接入后应继续走同一套后端与策略：

### 3.1 翻译与媒体识别（强复用）

| 能力 | 路径（示意） | 说明 |
|------|----------------|------|
| 入站文本翻译 | `apps/backend/src/translation/core.ts`、`routes.ts`、`google.ts` | API 已按脱敏文本工作，与 IM 平台无关 |
| 图片 OCR / 语音 STT + 再翻译 | `media-google.ts`，`/translation/media/preflight`、`/recognize` | 桌面只负责抽 base64；识别与翻译在服务端 |
| 术语表 / 保护词 / 黑名单 / 配额 / 设置 | `translation/admin*.ts`、`glossary*`、`protected*`、`blocked*` | 租户级配置，与平台解耦 |
| 翻译队列与重试 | `packages/translation-core/` | 可继续复用 |

**注意**：桌面侧 `translationRuntime.ts`、`ClientShell.tsx`、`translationApi.ts` 目前常 **默认 `platform: "whatsapp"`**，接入 TG 时改为取当前环境的 `platform` 即可，无需重写后端识别链路。

### 3.2 DLP 策略引擎（强复用）

| 能力 | 路径 | 说明 |
|------|------|------|
| 策略求值 | `apps/desktop/electron/dlp-policy-engine.ts` | 已支持 `applies_to_platforms`（含 telegram 单测） |
| 策略 CRUD / 命中上报 | `apps/backend/src/dlp/` | 平台为请求字段 |
| 数字序列等纯规则 | `redaction.ts`、`numeric-sequence-detector.ts` | 无 DOM |

**注意**：**策略可复用，执行点不能复用**——拦截发送、气泡脱敏仍要绑在 TG 的输入框与消息列表 DOM 上。

### 3.3 业务中台（强复用）

| 能力 | 说明 |
|------|------|
| Auth / RBAC / 子账号停用踢线 | 与 IM 平台无关 |
| 客户顺序分配 | `assignment/routes.ts` 已含 `whatsapp\|telegram\|instagram\|other` |
| 归档 **入库与查询 API** | `archive/routes.ts` 用 `platform` 字符串区分来源 |
| 审计日志 | 元数据带 platform，无聊天正文 |
| 内部 IM | 自有通道，与 WA/TG 正交，不改 |
| 素材库 / TTS 配置与合成 API | 后端可复用；**「发到哪个聊天」** 仍依赖平台发送适配器 |
| 版本发布 / 强制更新 | 与 OS 安装包相关，与 TG 无关 |

### 3.4 类型与 UI 占位（半成品，可沿用）

| 位置 | 现状 |
|------|------|
| `packages/shared-types` `Platform` | 已含 `telegram` |
| `packages/mock-data` | Telegram `placeholder` |
| `PlatformRail.tsx` | 显示「后续接入」 |
| 管理端分配 / 审计筛选 | 下拉已有 Telegram |

---

## 4. 需要改动（抽象 + 接线，而非整页重写）

这类工作目标是：**WA 行为不变，为 TG 留出插件位**。

| 改动项 | 现状问题 | 建议落点 |
|--------|----------|----------|
| PlatformPlugin 抽象 | `main.ts` 硬编码 `WA_URL`、`persist:hx-whatsapp-`、全量 `hx:wa:*` IPC | 新增 `platforms/{whatsapp,telegram}/`：`url`、`partitionPrefix`、`preload`、`exec`、生命周期 |
| 会话环境 | `sessionEnvironments.ts` 固定 `platform: "whatsapp"` | 创建环境时写入 `platform`；切换平台栏打开对应 Host |
| IPC / preload 命名 | 全部 `hx.wa.*`、`sendToWhatsApp` | 渐进：`hx.platform.<id>.*` 或注册表；保留 `hx.wa` 别名兼容 |
| Host UI | 仅有 `WhatsAppHost.tsx` | `PlatformHost` 按 `env.platform` 选 WA/TG 实现 |
| 翻译 / DLP / 审计请求体 | 默认 whatsapp | 统一从当前 env 注入 `platform` |
| 在线与接管 API | `/presence/wa/heartbeat`、`WaLivePresence`、`waAccountHash` | 泛化为 `/presence/:platform/heartbeat` + `account_hash`；保留 WA 路由别名 |
| 管理端接管页 | 文案与字段偏 WA | 按平台展示账号列表；共用会话状态机 |
| 归档展示 | `looksLikeWaId()` 等 | 增加 TG peer/username 展示规则 |
| TTS / 素材发送 IPC | 直连 WA 发送 | 抽象 `sendText/sendMedia(platformEnvId, …)` |

**原则**：先抽接口、再挂 TG，避免在 `main.ts` 再复制一份三千行 WA 逻辑。

---

## 5. 必须新建 / 重写（Telegram 专属）

下列能力 **不能** 指望改选择器字符串就跑通，需独立适配器（建议目录 `tg-*` 或 `platforms/telegram/`）：

| 能力 | WA 现状 | TG 原因 |
|------|---------|---------|
| DOM 消息采集 / 指纹 | `wa-adapter.ts`、`msg-container` / `.copyable-text` | TG Web DOM 与气泡结构完全不同 |
| 入站译文挂载 | `translation-dom.ts`、`m3Replace.ts` | 挂载点、引用回复、媒体按钮需重做 |
| 出站 Send Guard / 译发预览 | `wa-send-guard.ts` | 输入框组件与发送控件不同 |
| 可见脱敏 / 最近消息锁 | `wa-*-redaction`、`recent-message-dlp.ts` | 列表根节点与滚动容器不同 |
| 文本 / 语音 / 文件 / 素材发送 | `wa-text-send`、`wa-voice-send`、`wa-file-send`、`wa-material-send` | 无 `WAWeb*`；发送路径与媒体格式不同 |
| 语音转码 | `audio-convert.ts` → WA OGG/Opus PTT | TG 语音容器/码率可能不同，需单独验证 |
| 聊天归档抓取 | `wa-archive-trace.ts`（Store.Msg） | 需新的消息监听或 DOM/内部模块方案（工作量最大之一） |
| 媒体抽取（图片/语音译） | WA blob / DownloadManager | TG 媒体 URL/解密/播放器不同 |
| 在线心跳 | `wa-presence-heartbeat.ts` + Conn/JID | TG 账号标识与在线语义不同 |
| 接管遮罩 | `wa-takeover-mask.ts` | 会话 ID 匹配规则不同 |
| 登录与分区 | `persist:hx-whatsapp-*` + web.whatsapp.com | `persist:hx-telegram-*` + web.telegram.org（或 /a/ /k/ 版本锁定） |

---

## 6. 技术方案选型（Telegram）

| 方案 | 与现架构契合度 | 优点 | 风险 / 成本 | 建议 |
|------|----------------|------|-------------|------|
| **A. Telegram Web + WebContentsView**（同构 WA） | ★★★★★ | 复用分区、注入、Send Guard/翻译 DOM 模式；符合里程碑「TelegramAdapter」 | DOM 易碎；需持续适配 | **首选 Phase 1** |
| **B. TDLib / MTProto 原生** | ★★ | 收发与历史稳定，媒体可靠 | 气泡内替换红线难满足；需自绘消息层或大改 UI；与现有注入体系冲突大 | Phase 4 备选（Web 不稳时） |
| **C. Bot API** | ★ | 实现快 | 非真人坐席多账号 Web；无法覆盖当前「客服进个人/商务号」场景 | **不做主路径** |

推荐：**方案 A 落地功能奇偶；方案 B 仅在归档/发送稳定性不够时评估局部替换（例如仅归档走 TDLib）。**

---

## 7. 分阶段落地计划

### Phase 0 — 平台抽象（可不接 TG UI）

**目标**：WA 行为零回归，代码可挂第二平台。

- 抽出 `PlatformPlugin`（url / partitionPrefix / preload / open/close/switch / `execute`）
- `SessionEnv` 持久化 `platform`
- 翻译、DLP、审计请求统一带当前 `platform`
- Presence/Takeover 路由保留 WA 别名，内部字段泛化设计稿定稿

**验收**：仅开 WhatsApp 时现有 E2E / 门禁全绿。

### Phase 1 — Telegram Web MVP（登录 + 入站翻译）

**目标**：TG 可扫码/登录、多账号分区、入站自动翻译与手动重译。

- `persist:hx-telegram-{hash}` + `web.telegram.org`（锁定稳定路径，如 `/k/`）
- `tg-adapter`：可见气泡采集、指纹、方向
- `tg-translation-dom`：译文挂载（遵守「原气泡内展示、无浮层主路径」的既有红线）
- 平台栏启用 Telegram；`PlatformHost` 切换

**复用**：后端 `/translate/received`、术语表、配额、桌面翻译策略。

**验收**：TG 登录恢复；打开会话可见译文；无自动发送；审计无正文。

### Phase 2 — 安全奇偶（Send Guard + 脱敏）

- TG 版出站拦截与译发预览（对齐 WA：预览进输入框、确认后用户自点发送）
- 最近消息数字锁 / 可见脱敏 / 复制链路守卫（按 TG 表面适配）
- DLP 策略勾选 `applies_to_platforms: ["telegram"]`

**验收**：敏感出站可拦；策略命中上报；与 WA 策略引擎同一套规则。

### Phase 3 — 运营奇偶（归档 / 在线 / 接管 / 媒体译）

- TG 归档抓取 → 现有 `archive` 入库（`platform=telegram`）
- Presence 心跳 + 接管遮罩（泛化后端 + TG 遮罩脚本）
- 图片/语音「点击翻译」：本地抽媒体 → 现有 `/translation/media/recognize`
- 素材 / TTS：接到 TG 发送适配器（格式单独验证）

**验收**：管理端归档可筛 Telegram；接管可遮罩 TG 会话；媒体译链路通。

### Phase 4 —（可选）TDLib 加固

- 仅当 Web DOM 导致归档丢消息、发送失败率不可接受时启动
- 优先「归档/发送」走 TDLib，「展示与脱敏」仍尽量 Web；或明确接受自绘消息列表的产品变更

### Phase 5 — 管理端与报表收尾

- 接管页、归档页、TTS 账号列的 TG 文案与 ID 展示
- 分配进线 `external_ref` 对接 TG
- 模块开关：TG 可单独下线，不影响 WA（对齐 `MILESTONES.md`）

---

## 8. 功能对照表（WA → TG）

| 功能 | 直接套用 | 需改接线 | 需新写适配 |
|------|:--------:|:--------:|:----------:|
| 子账号 / RBAC / 停用踢线 | ✅ | | |
| 翻译服务端（文本） | ✅ | 传 platform | |
| 图片 OCR / 语音 STT 服务端 | ✅ | | 桌面抽取 |
| 术语表 / 配额 / 设置 | ✅ | | |
| DLP 策略配置与引擎 | ✅ | 勾选平台 | 执行注入 |
| 客户分配 | ✅ | | 进线来源 |
| 归档存储与查询 | ✅ | platform 字段 | 抓取 |
| 内部 IM | ✅ | | |
| 多账号 Session 分区模型 | | ✅ 前缀/URL | |
| 入站气泡翻译展示 | | | ✅ |
| 出站译发预览 / Send Guard | | | ✅ |
| 可见脱敏 | | | ✅ |
| 文本/文件/语音/素材发送 | | | ✅ |
| 聊天归档实时抓取 | | | ✅ |
| 在线心跳 / 管理员接管 | | ✅ API | ✅ 遮罩/标识 |
| 媒体消息点译 | | ✅ API | ✅ DOM/媒体 |
| TTS 发到会话 | ✅ 合成 | | ✅ 发送 |

---

## 9. 风险与红线（接入时必须守住）

1. **安全红线不变**：不上传未脱敏聊天正文；审计仅元数据；不自动发送；译文优先原气泡内展示。  
2. **WA 回归优先**：TG 用模块开关包裹，失败可关，不影响 WhatsApp 主链路。  
3. **DOM 脆弱性**：TG Web 改版成本与 WA 同级，注入脚本需版本化与回滚（沿用现有模式）。  
4. **账号标识**：WA 用 JID；TG 用 user id / username——归档、接管、分配的 `external_ref` / hash 规范需在 Phase 0 定稿。  
5. **CORS / 出站**：翻译与 Vision 仍走后端代理与租户 Key，桌面不直连 Google（与现网一致）。  
6. **不把 Bot API 当坐席方案**：避免产品形态跑偏。

---

## 10. 建议排期粒度（供立项）

| 阶段 | 大致周期（参考） | 依赖 |
|------|------------------|------|
| Phase 0 抽象 | 1–2 周 | 不阻塞业务功能 |
| Phase 1 登录+入站译 | 2–4 周 | Phase 0 |
| Phase 2 Send Guard/脱敏 | 2–3 周 | Phase 1 |
| Phase 3 归档/接管/媒体译 | 3–5 周 | Phase 1–2；归档最不确定 |
| Phase 4 TDLib（可选） | 另立专项 | 仅在指标不达标时 |

（周期随人力与 TG Web 版本稳定性浮动；归档与发送是主要缓冲项。）

---

## 11. 推荐下一步（仍不改业务代码前）

1. **产品确认**：TG 是否必须「气泡内替换」与 WA 完全一致（决定能否远期 TDLib）。  
2. **技术 Spike（只读）**：在独立 Electron 窗口加载 `web.telegram.org`，记录消息气泡、输入框、发送按钮的稳定选择器与登录分区行为（产出选择器备忘，不进主仓逻辑）。  
3. **字段设计评审**：`account_hash` / `conversation_ref` / `platform` 在 presence、takeover、archive 的兼容方案。  
4. **立项勾选 Phase 0+1**，与 `MILESTONES.md` 中 TelegramAdapter 对齐。

---

## 12. 关键代码锚点（便于开工）

| 用途 | 路径 |
|------|------|
| WA 主流程 | `apps/desktop/electron/main.ts` |
| WA DOM 适配 | `apps/desktop/electron/wa-adapter.ts` |
| 翻译 DOM / 媒体 | `apps/desktop/electron/translation-dom.ts` |
| Send Guard | `apps/desktop/electron/wa-send-guard.ts` |
| 归档抓取 | `apps/desktop/electron/wa-archive-trace.ts` |
| 桌面 Host | `apps/desktop/src/workspace/WhatsAppHost.tsx`、`ClientShell.tsx` |
| 平台栏占位 | `apps/desktop/src/workspace/PlatformRail.tsx` |
| DLP 引擎 | `apps/desktop/electron/dlp-policy-engine.ts` |
| 翻译 / 媒体 API | `apps/backend/src/translation/` |
| 分配多平台 | `apps/backend/src/assignment/routes.ts` |
| 接管 / WA 心跳 | `apps/backend/src/takeover/routes.ts` |
| 架构意图 | `docs/ARCHITECTURE_DRAFT.md` §5、`docs/MILESTONES.md` MVP5 |

---

**文档结束。** 本文仅方案与盘点；落地时以独立 PR 按 Phase 推进，并保持 WhatsApp 主链路可单独回滚。
