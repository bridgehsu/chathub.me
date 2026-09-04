---
title: "HX Translator · 桌面端 WA/TG 集成与聊天归档维护交接"
author: "HX 桌面端团队"
date: "2026-09-04"
version: "1.0"
lang: zh-CN
---

# HX Translator · 桌面端 WA/TG 集成与聊天归档维护交接

| 项目 | HX Translator（hx-translator monorepo） |
|------|----------------------------------------|
| 文档版本 | 1.0 |
| 更新日期 | 2026-09-04 |
| 适用读者 | 接手桌面端、后端归档、管理端 bug 修复与日常维护的同事 |
| 相关 Spec | `docs/API_CONTRACT_BATCH1_DRAFT.md` §5（归档契约）、`docs/MVP2_WEB_CONTENTS_VIEW_ARCHITECTURE.md` |

---

## 阅读指引

本文档采用 **「先总览 → 再分模块 → 最后排障」** 结构：

1. **第 1–2 章**：建立整体认知（术语、架构、进程边界）
2. **第 3–6 章**：聊天归档端到端逻辑（桌面采集 → 后端 → 管理端）
3. **第 7–8 章**：与归档强相关的模块、以及易混淆的会话恢复功能
4. **第 9–10 章**：维护排障手册与附录速查

> **维护时优先查阅第 9 章「按症状索引」**，再回溯对应章节。

---

# 第 1 章 总览与术语

## 本章要点

- 聊天归档（客户留痕）= 客服在 WA/TG/IM 的对话加密入库，管理端可浏览、导出、看修订历史
- 桌面端负责 WA/TG **实时采集**；IM 由后端 API 写入时 **服务端镜像**
- 搜代码时务必区分「消息归档」与「会话包归档（partition snapshot）」

## 1.1 业务目标

**客户留痕（MVP7）** 是 HX Translator 的合规与质检能力：客服在工作台上与客户沟通时，系统自动将消息（含媒体、编辑、删除）加密保存到后端，管理员可在后台按客服、会话、时间筛选并导出。

三端分工：

```
┌─────────────┐     Bearer JWT       ┌─────────────┐     ARCHIVE_READ     ┌─────────────┐
│  Desktop    │ ──POST /archive/*──► │   Backend   │ ◄──GET /archive/*─── │  Admin Web  │
│  (Agent)    │   ARCHIVE_INGEST     │  (Fastify)  │                      │ (Admin/Mgr) │
└─────────────┘                      └─────────────┘                      └─────────────┘
      │                                      │
      │ WA/TG 注入采集                        │ IM 路由 mirrorIm*
      ▼                                      ▼
 WhatsApp / Telegram Web              archived_* 表 + MinIO
```

## 1.2 支持的平台

| 平台 | 采集方式 | fingerprint 前缀 | 桌面端模块 |
|------|----------|------------------|------------|
| WhatsApp | WA Store 消息 Hook | `wa:{envId}:{msgId}` | `wa-archive-trace.ts` |
| Telegram | DOM 可见气泡扫描 | `tg:{mid}` | `tg-archive-trace.ts` |
| 内部 IM | 无桌面采集，服务端镜像 | `im:{messageId}` | `im-mirror.ts`（后端） |

## 1.3 易混淆术语对照表

| 名称 | 含义 | 相关文件 | 常见误区 |
|------|------|----------|----------|
| **聊天归档 / message archive** | 消息正文、媒体 URL、编辑/删除修订历史 | `wa-archive-trace.ts`、`tg-archive-trace.ts`、`apps/backend/src/archive/routes.ts` | 与 partition snapshot 无关 |
| **会话包归档 / partition snapshot** | Cookie、IndexedDB 等登录态备份，用于换机/恢复环境 | `partition-snapshot-core.ts`、`partition-snapshot-wa.ts`、`partition-snapshot-tg.ts` | 文件名含 archive 但不是消息归档 |
| **fingerprint** | 租户内幂等键，唯一约束 `(tenantId, fingerprint)` | `apps/backend/src/archive/platform.ts` | WA 必须含 envId，否则多客服同群会冲突 |
| **pre_send_body** | 译发前原文，与最终发送 body 分开存档 | `main.ts` → `rememberArchivePreSendBody` | 2 分钟 / 60 条窗口过期后匹配失败 |
| **drain** | Main 进程从注入脚本队列取事件并 POST 后端 | `wa-archive-trace.ts`、`tg-archive-trace.ts` | 约每 2 秒执行一次 |
| **soft-dedupe** | 后端合并疑似重复行（占位符升级、同秒媒体等） | `routes.ts` → `absorbArchiveSiblings` | 改 ingest 逻辑必跑 `archive.test.ts` |
| **browse-merge** | 管理端会话卡片合并（peer ID 漂移） | `browse-merge.ts` | TG 重登后可能出现重复卡片 |

## 1.4 管理端入口

| 导航 | 页面文件 | 说明 |
|------|----------|------|
| 聊天归档 | `apps/admin-web/src/pages/ChatArchivePage.tsx` | WA + Telegram 两个 Tab |
| IM 聊天归档 | 同上，`mode="im"` | 内部 IM 消息 |
| 群聊留痕 | `apps/admin-web/src/pages/GroupArchivePage.tsx` | 群创建/解散/成员快照 |
| IM 群聊留痕 | 同上，`mode="im"` | IM 群组 |

---

# 第 2 章 桌面端核心架构

## 本章要点

- Electron 三进程：Main（Node + 注入）/ Preload（白名单桥）/ Renderer（React UI）
- WA 与 TG 各用一个 **WebContentsView** 子视图，与 React UI 隔离
- IPC 命名 `hx:<domain>:<action>`；Renderer **只走** `window.hx`，禁止暴露裸 `ipcRenderer`
- 改 WA/TG 相关代码必须遵守安全红线（见 §2.4）

## 2.1 进程边界

| 层 | 路径 | 允许做什么 | 禁止做什么 |
|----|------|------------|------------|
| **Main** | `apps/desktop/electron/*.ts` | Node API、文件系统、注入脚本、脱敏、send-guard、ffmpeg | 直接渲染 UI |
| **Preload** | `preload.ts`、`wa-preload.ts`、`tg-preload.ts` | `contextBridge` 暴露白名单 API | 暴露 `ipcRenderer` / `require` |
| **Renderer** | `apps/desktop/src/**` | React UI、`window.hx.*`、HTTP ApiClient | Node、直接操作 WA/TG DOM |

安全基线（强制）：

| 配置 | 值 |
|------|-----|
| `contextIsolation` | `true` |
| `nodeIntegration` | `false` |
| `sandbox` | `true` |
| `webSecurity` | `true` |
| 容器类型 | `WebContentsView`（**不用** `<webview>` / `BrowserView`） |

## 2.2 视图树

```
Main 进程 BrowserWindow
└── contentView (root View)
    ├── [base] React Renderer WebContents     ← HX 工作台 UI（preload.ts）
    ├── [child] WhatsApp WebContentsView    ← web.whatsapp.com（wa-preload.ts）
    └── [child] Telegram WebContentsView      ← Telegram Web（tg-preload.ts）
```

- React 测量聊天区矩形 → IPC `hx:wa:set-bounds` / `hx:tg:set-bounds` → Main 调用 `view.setBounds()`
- React UI **不 overlay** 在 WA/TG 之上做翻译；控件在容器外（顶栏/工具栏）
- 详细架构见 `docs/MVP2_WEB_CONTENTS_VIEW_ARCHITECTURE.md`

## 2.3 Session Partition

每个客服环境独立 partition，避免串号：

| 平台 | Partition 命名 |
|------|----------------|
| WhatsApp | `persist:hx-whatsapp-<envId>` |
| Telegram | `persist:hx-telegram-<envId>`（见 `telegram-view.ts`） |

重启后登录态保持（持久化 partition）。清除登录需二次确认 + `session.clearStorageData()`。

## 2.4 安全红线

1. **聊天原文不进日志**：诊断日志使用 `no_chat_text_logged: true` 标记；审计用 fingerprint/hash
2. **Send Guard 不可绕过**：改发送相关代码后跑 `scripts/send-guard-scan.mjs`
3. **密钥不进 renderer/preload**：后端 master key、Google key 仅 main 或后端
4. **IPC 白名单最小化**：新增能力优先在 main 侧实现，少扩 preload

## 2.5 环境打开生命周期

```
Renderer (ClientShell / WhatsAppHost / TelegramHost)
    │
    ├─► hx:wa:open-environment / hx:tg:open-environment
    │       Main 创建/绑定 WebContentsView，加载 partition
    │
    ├─► 登录页阶段
    │       archiveTracePending = config（暂缓启动）
    │       scheduleArchiveTraceDeferredRetry() 每 2s 探测，最长 ~10 分钟
    │
    └─► 进入会话壳（Store/DOM 就绪）
            tryStartArchiveTraceAndPresence()
            并行启动：
              · archive-trace（消息采集）
              · presence-heartbeat（管理员接管可见）
              · translation（气泡翻译，独立模块）
              · send-guard（译发，独立模块）
```

关键 Hook：

- WA：`apps/desktop/src/workspace/wa/hooks/useWaOpenLifecycle.ts`
- TG：`apps/desktop/src/workspace/tg/hooks/useTgOpenLifecycle.ts`

Main 侧核心函数（`main.ts`）：

- `tryStartArchiveTraceAndPresence(reason)` — 会话就绪后启动 WA 归档 + Presence
- `scheduleArchiveTraceDeferredRetry(reason)` — 登录页延迟重试（最多 300 tick × 2s）
- `rememberArchivePreSendBody()` / `resolveArchivePreSendBody()` — 译发原文匹配

---

# 第 3 章 聊天归档核心逻辑

## 本章要点

- 采集 → drain 批量 POST → 加密入库 → 管理端 browse/export
- 媒体与文本 drain **解耦**（`archive-media-queue.ts`）
- 编辑/删除走独立 `/archive/operations` 接口
- fingerprint 幂等 + 后端 soft-dedupe 是维护高频区

## 3.1 端到端数据流

```
┌──────────────────────────────────────────────────────────────────┐
│ 1. 注入脚本（WA Store Hook / TG DOM scan）                          │
│    事件入队：message created/updated/deleted、group 事件            │
│    大媒体暂存 mediaById / 落盘，不进 drain 批量回传                  │
└────────────────────────────┬─────────────────────────────────────┘
                             │ executeJavaScript drain peek
                             ▼
┌──────────────────────────────────────────────────────────────────┐
│ 2. Main 进程 WhatsAppArchiveTrace / TelegramArchiveTrace         │
│    · 映射为 ArchivedMessageIn schema                              │
│    · pre_send_body 由 main 侧 resolver 附加（出站译发）            │
│    · 媒体 job 入 ArchiveMediaUploadQueue                          │
└────────────────────────────┬─────────────────────────────────────┘
                             │
          ┌──────────────────┼──────────────────┐
          ▼                  ▼                  ▼
   POST /archive/     POST /archive/      POST /archive/
   messages           upload-file          operations
   (文本/小 payload)   (MinIO)              (edit/delete)
          │                  │                  │
          └──────────────────┼──────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────────────┐
│ 3. Backend（routes.ts）                                           │
│    · AES-256-GCM 加密 body / pre_send_body / edited_body         │
│    · fingerprint 幂等 upsert                                     │
│    · soft-dedupe / absorbArchiveSiblings                         │
│    · 追加 ArchivedMessageRevision                                 │
└────────────────────────────┬─────────────────────────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────────────┐
│ 4. Admin Web 浏览                                                 │
│    客服卡片 → 会话卡片（browse-merge）→ 消息气泡 + 修订历史          │
└──────────────────────────────────────────────────────────────────┘
```

## 3.2 消息类型与 ingest 规则

| 事件 | 接口 | 行为 |
|------|------|------|
| 新消息 / 首次见到 | `POST /archive/messages` | fingerprint 不存在则 insert；已存在则 **跳过**（不覆盖正文） |
| 编辑 | `POST /archive/operations` op=edit | 更新 `edited_body_enc`，追加 revision |
| 删除 | `POST /archive/operations` op=delete | 标记 deleted，追加 revision |
| 媒体 | upload-file → messages | body 存 MinIO 公开 URL + 可选 caption |
| 群创建/更新/解散 | `POST /archive/groups` | 幂等 upsert + 成员快照 |

后端文件头注释（维护必读）：

```text
apps/backend/src/archive/routes.ts
· 正文/编辑内容 一律 AES 加密
· 上行按 fingerprint 幂等：已存在则跳过、不覆盖
· WA 指纹须含 env（wa:{envId}:{msgId}）：同群多客服看到同一 WA id
```

## 3.3 媒体上传队列

文件：`apps/desktop/electron/archive-media-queue.ts`

流程：

1. 注入脚本或 main 将媒体落盘到 `{userData}/archive-upload-queue/{jobId}/`
2. 串行 `POST /archive/upload-file` → 获得 URL
3. 再 `POST /archive/messages` 写入 ingest 字段
4. 失败重试最多 8 次；与文本 drain **解耦**，避免大文件拖死主流程

占位符 body 常见值：`__pending_disk__`、`__pending_upload__` — 上传完成后由 soft-dedupe 升级为真实 URL。

## 3.4 幂等与去重

### fingerprint 格式

| 平台 | 格式 | 说明 |
|------|------|------|
| WhatsApp | `wa:{envId}:{msgId}` | **必须**含 envId；见 `scopeWhatsAppFingerprint()` |
| Telegram | `tg:{mid}` | softMid 可能先入库，realMid 到达后别名 |
| IM | `im:{messageId}` | 服务端生成 |

> **注意**：多客服同群时，WA message id 全局相同。若用裸 `wa:{msgId}`，先入库的客服会「独占」该 fingerprint，其他客服消息永远看不见。

### 后端 soft-dedupe

- `absorbArchiveSiblings` — 合并同会话疑似重复行
- TG 同秒媒体合并 — 避免 scan 重复产生双行
- 改动 ingest 逻辑 **必须** 跑 `apps/backend/test/archive.test.ts`

## 3.5 RBAC 权限

| 权限 | Admin | Manager | Agent | 用途 |
|------|-------|---------|-------|------|
| `ARCHIVE_INGEST` | ✅ | ✅ | ✅ | 桌面端上行 |
| `ARCHIVE_READ` | ✅ | ✅ | ❌ | 后台浏览 |
| `ARCHIVE_EXPORT` | ✅ | ✅ | ❌ | 导出 |
| `ARCHIVE_RETENTION_WRITE` | ✅ | ❌ | ❌ | 保留期配置 |

原文解密复用既有 `SENSITIVE_VIEW` 权限。定义见 `apps/backend/src/rbac/matrix.ts`。

---

# 第 4 章 WhatsApp 归档详解

## 本章要点

- 核心文件 `wa-archive-trace.ts`（~2340 行）— **维护热点 #1**
- 依赖 WA Store 消息 Hook，注入版本 `mvp7-archive-v37`
- 媒体大文件不进 drain；出站需 `seedOutboundMedia()`
- IPC：`hx:wa:archive-trace-{start,stop,status}`

## 4.1 模块结构

| 组件 | 说明 |
|------|------|
| `TRACE_INJECTION` | 注入到 WA Web 的 IIFE，挂载 `window.__hxArchiveTrace` |
| `WhatsAppArchiveTrace` class | Main 侧 orchestrator：start/stop/drain/sync |
| `buildWaArchiveFingerprint()` | 生成 `wa:{envId}:{msgId}` |
| `buildActiveChatArchiveContextInjection()` | 读取当前会话 id（供 send-guard pre-send） |
| `shouldIgnoreArchiveDeleteWhileMediaPending()` | 媒体 pending 时忽略误删事件 |

## 4.2 注入脚本关键机制

| 机制 | 变量/函数 | 目的 |
|------|-----------|------|
| 版本热升级 | `version: "mvp7-archive-v37"` | 旧版注入会被丢弃重建 |
| 事件队列 | `state.queue` | message/group 事件缓冲 |
| 大媒体隔离 | `mediaById` | 避免 base64 过大导致 IPC 序列化失败、整批丢失 |
| 出站媒体登记 | `outboundMedia` + `seedOutboundMedia()` | 发送前捕获媒体元数据 |
| 类型/方向兜底 | `kindById` / `fromMeById` | 消息 remove 时 Store 字段可能已空 |
| 群更新抑制 | `groupSnapshots` | 避免无意义群「更新」刷屏 |

## 4.3 drain 流程

1. `start(wc, config)` — 注入脚本 + 启动 2s 定时 drain
2. `drain()` — `executeJavaScript` peek 队列（commit 模式：成功 POST 后才 shift）
3. 映射 `RawTraceMessage` → ingest schema
4. 出站消息调用 `resolveArchivePreSendBody()` 附加 `pre_send_body`
5. 有媒体 → 入 `ArchiveMediaUploadQueue`，body 先写占位符
6. `POST /archive/messages` batch（最多 200 条）

## 4.4 pre_send_body 联动

译发流程：

```
Send Guard 拦截发送
  → buildSendGuardArchiveDraftDrainInjection 采集原文
  → main rememberArchivePreSendBody(conversationId, finalBody, originalText)
  → drain 出站消息时 resolveArchivePreSendBody 按 hash 匹配
  → ingest 带 pre_send_body 字段
```

约束：草稿窗口 **2 分钟**，最多保留 **60 条**；超时则匹配失败（管理端看不到译发原文）。

## 4.5 删除竞态

媒体上传进行中，WA Store 可能发出 delete 事件。`shouldIgnoreArchiveDeleteWhileMediaPending()` 在 body 含 `__pending_disk__` 或 queue 有对应 job 时 **忽略删除**，避免消息被误标 deleted。

测试：`apps/desktop/electron/__tests__/wa-archive-pending-delete.test.ts`

## 4.6 状态字段解读

通过 `hx:wa:archive-trace-status` 或 `window.hx.wa.archiveTrace.status()` 获取：

| 字段 | 含义 | 异常信号 |
|------|------|----------|
| `enabled` | 是否已 start | false → 未启动或已 stop |
| `installed` | 注入是否成功 | false → Store 未就绪或注入失败 |
| `captured_message_count` | 入队消息数 | 不增长 → Hook 未 attach |
| `synced_message_count` | 成功 POST 数 | 远低于 captured → 网络/鉴权/后端错误 |
| `failed_sync_count` | POST 失败次数 | 持续增长 → 查 `last_error` |
| `last_error` | 最近错误 | 401 → token 过期；400 → schema 问题 |

## 4.7 Renderer 启动

`useWaOpenLifecycle.ts` 在环境打开后调用 `window.hx.wa.archiveTrace.start({...})`，传入 `tenantId`、`userId`、`accountEnvId`、`baseUrl`、`accessToken`。

工具栏刷新：`useWaSafetyTools.ts` → `refreshArchiveTrace()`

---

# 第 5 章 Telegram 归档详解

## 本章要点

- 核心文件 `tg-archive-trace.ts`（~3140 行）— **维护热点 #2**
- **无 WA Store**，靠 DOM 可见气泡周期扫描
- fingerprint `tg:{mid}`；softMid → realMid 别名
- **已知限制**：仅扫描当前可见气泡，非全量历史

## 5.1 与 WhatsApp 的关键差异

| 维度 | WhatsApp | Telegram |
|------|----------|----------|
| 事件来源 | WA Store message hooks | DOM `scanNow()` 扫描可见气泡 |
| 注入版本 | `mvp7-archive-v37` | `tg-archive-v18` |
| fingerprint | `wa:{envId}:{msgId}` | `tg:{mid}` |
| 历史消息 | Store 可回溯 | **仅可见 DOM**（设计限制） |
| 入站文件 | Store media API | `will-download` hook + main 读字节 |
| 出站文件 | `seedOutboundMedia()` | `archiveOutboundFileAtSendTime()` |

## 5.2 扫描机制

1. `TelegramArchiveTrace.start()` 注入 `__hxTgArchiveTrace`
2. 定时 + 手动触发 `scanNow()` — 遍历当前视口内气泡
3. 从 DOM 提取 mid、文本、方向、时间、群/私聊
4. 新 mid 入队 → drain → POST

> **注意**：TG 不在视口内的历史消息 **不会被采集**。这是架构限制，不是 bug。实机测试见 `docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md` §8。

## 5.3 文件归档

| 方向 | 机制 |
|------|------|
| 出站 | 发送时 main 进程读取文件字节 → upload queue |
| 入站 | `will-download` hook 拦截 → 落盘 → upload queue |

DOM 无法直接读 blob，必须经 main 进程。body 在上传完成前为 `__pending_disk__` / `__pending_upload__`。

## 5.4 softMid → realMid

TG 发送过程中，消息可能先有临时 id（softMid），发送完成后变为 realMid。模块内维护别名映射，避免同一条消息产生两个 fingerprint。

## 5.5 群聊检测

从 DOM / URL / peer 结构判断 `chat_type: "group" | "direct"`，并提取 `group_name`。群事件（创建/成员变化/解散）走 group trace 子模块。

## 5.6 IPC 与 Renderer

| IPC | 说明 |
|-----|------|
| `hx:tg:archive-trace-start` | 传入 ArchiveTraceConfig |
| `hx:tg:archive-trace-stop` | 停止扫描 |
| `hx:tg:archive-trace-status` | 返回 status + scan 诊断 |

Preload：`window.hx.tg.archiveTrace.{start,stop,status}`

Hook：`useTgOpenLifecycle.ts`、`useTgSafetyTools.ts`

## 5.7 Presence 与归档解耦

TG Presence 心跳（管理员「接管」页可见）**不再依赖**归档成功。历史上曾绑定导致归档失败时接管页看不到 TG 账号。现独立 IPC：`hx:tg:presence-heartbeat-start`。

---

# 第 6 章 后端与管理端

## 本章要点

- 后端模块在 `apps/backend/src/archive/`
- 正文 AES 加密；browse 按指纹前缀区分平台
- 管理端三页：聊天归档、IM 聊天归档、群聊留痕

## 6.1 后端模块地图

| 文件 | 职责 |
|------|------|
| `routes.ts` | ingest、upload-file、operations、list、browse、export、retention |
| `groups.ts` | 群 upsert/dissolve ingest + 群列表/详情/事件/成员 |
| `im-routes.ts` | IM 专用 read/browse/export（无 env_id） |
| `im-mirror.ts` | IM 消息/群操作成功后镜像写入 archive |
| `platform.ts` | fingerprint 平台推导、WA env 作用域 |
| `browse.ts` | browse 三层 API 实现 |
| `browse-merge.ts` | 会话卡片合并（peer ID 漂移） |
| `group-members.ts` | 群成员快照 replace |
| `group-title.ts` | 弱标题拒绝（避免空标题覆盖） |

注册入口：`apps/backend/src/server.ts` → `archiveRoutes`、`archiveGroupRoutes`、`archiveImRoutes`

## 6.2 数据模型（Prisma）

| 模型 | 用途 |
|------|------|
| `ArchivedMessage` | 主表：加密 body/pre_send/edited、HMAC conversationRef、fingerprint 唯一 |
| `ArchivedMessageRevision` | 追加式修订历史（create/edit/delete） |
| `ArchivedGroup` | 群档案（active/dissolved） |
| `ArchivedGroupMember` | 群成员快照 |
| `ArchivedGroupEvent` | 群事件流 |

Schema：`apps/backend/prisma/schema.prisma`

加密说明详见 `docs/API_CONTRACT_BATCH1_DRAFT.md` §5 与 `docs/MVP4_ENCRYPTION_SPEC.md`。

## 6.3 REST API 速查

### Ingest（桌面 Agent，`ARCHIVE_INGEST`）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/archive/messages` | 批量消息 upsert（fingerprint 幂等） |
| POST | `/archive/operations` | 编辑/删除 |
| POST | `/archive/upload-file` | multipart 媒体 → MinIO |
| POST | `/archive/groups` | 群 upsert + 成员 |
| POST | `/archive/groups/dissolve` | 群解散 |

### Read / Browse（Admin/Manager，`ARCHIVE_READ`）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/archive/filter-options` | 筛选项 |
| GET | `/archive/messages` | 列表（含 soft-dedupe 折叠） |
| GET | `/archive/messages/:id` | 详情 |
| GET | `/archive/messages/:id/revisions` | 修订历史 |
| GET | `/archive/browse/operators` | 客服卡片 |
| GET | `/archive/browse/conversations` | 会话卡片 |
| GET | `/archive/browse/messages` | 会话内消息（cursor 分页） |
| GET | `/archive/groups` | 群列表 |
| GET | `/archive/groups/:id/events` | 群事件 |
| GET | `/archive/groups/:id/members` | 群成员 |

IM 镜像路径前缀 `/archive/im/*`，结构类似。

### Export（`ARCHIVE_EXPORT`）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/archive/export` | 导出会话（写 `ARCHIVE_EXPORTED` 审计） |
| GET | `/archive/export/operators` | 导出用客服列表 |
| GET | `/archive/export/conversations` | 导出用会话列表 |

## 6.4 管理端页面

| 页面 | 文件 | 功能 |
|------|------|------|
| 聊天归档 | `ChatArchivePage.tsx` | 三栏 browse：客服 → 会话 → 气泡 |
| 导出对话框 | `ChatArchiveExportDialog.tsx` | 选定范围导出，可选翻译 |
| 修订历史 | `MessageEditHistory.tsx` | 时间线展示 create/edit/delete |
| 群聊留痕 | `GroupArchivePage.tsx` | 群创建/解散/成员 |
| API 客户端 | `archiveApi.ts` | 所有 archive HTTP 封装 |

Browse 分页 cursor：`before_sent_at` + `before_id`。

## 6.5 IM 镜像（无桌面采集）

IM 消息在 `apps/backend/src/im/routes.ts` 写入成功后，调用 `im-mirror.ts`：

- `mirrorImMessageCreate` / `Edit` / `Delete`
- 群相关 mirror 函数

IM 归档 **不经过桌面端**，同事维护 IM 功能时关注后端即可。

---

# 第 7 章 强相关模块

## 本章要点

- 以下模块与归档独立运行，但在发送/翻译链路中有交集
- 排障「译发原文缺失」「媒体发不出」时需联动查看

## 7.1 模块对照表

| 模块 | 文件 | 与归档的关系 |
|------|------|--------------|
| Send Guard / 译发 | `wa-send-guard.ts`、`tg-send-guard.ts` | 采集 pre_send 原文；发送拦截 |
| 气泡翻译 | `translation-dom.ts`、`tg-translation-dom.ts` | 不改变入库逻辑，但改变发送内容 |
| Presence 心跳 | `wa-presence-heartbeat.ts`、`tg-presence-heartbeat.ts` | 与归档并行启动；TG 已解耦 |
| 媒体点译 | `tg-media-translation.ts` | 共享 WebContents，独立功能 |
| 素材发送 | `wa-material-send.ts`、`tg-material-send.ts` | 出站消息仍被 archive trace 捕获 |
| 文本发送 | `wa-text-send.ts`、`tg-text-send.ts` | send-guard 底层发送 |
| 自动脱敏 | `wa-auto-redaction.ts`、`tg-auto-redaction.ts` | 展示层脱敏，不影响归档原文 |
| Recent DLP | `recent-message-dlp.ts`、`tg-recent-dlp.ts` | 近期消息 DLP 锁，与归档独立 |

## 7.2 Send Guard 与 pre_send 链路

```
用户点击「译发」
  → send-guard 获取输入框原文 + 翻译结果
  → rememberArchivePreSendBody(conversationId, 译文, 原文)
  → 模拟发送译文
  → archive drain 捕获 outbound message
  → resolveArchivePreSendBody 按 body hash 匹配原文
  → POST /archive/messages 含 pre_send_body
```

改 send-guard 后 **必须** 跑 `scripts/send-guard-scan.mjs`。

## 7.3 平台插件抽象

`apps/desktop/electron/platforms/` — WA/TG 平台差异的统一入口。环境元数据 `SessionEnv.platform` 区分 whatsapp / telegram。

---

# 第 8 章 会话恢复（Partition Snapshot）

## 本章要点

- **这不是消息归档**，是登录态 / Cookie / IndexedDB 的环境备份
- 搜 "archive" 时务必看路径：`*-archive-trace*` = 消息；`partition-snapshot*` = 会话

## 8.1 功能说明

Partition Snapshot 用于：

- 导出客服环境的 WA/TG 登录态（env bundle）
- 换机 / 重装后导入恢复，免重新扫码
- 后台「同步 partition」触发桌面端打包上传

## 8.2 文件地图

| 文件 | 职责 |
|------|------|
| `partition-snapshot-core.ts` | 共享：路径、复制、tar 打包/解包 |
| `partition-snapshot-wa.ts` | WA 特有校验与 import |
| `partition-snapshot-tg.ts` | TG 特有校验与 import |
| `partition-snapshot.ts` | 对外 re-export |

## 8.3 主要 IPC

| IPC | 说明 |
|-----|------|
| `hx:wa:sync-partition-snapshot` | WA 同步 partition 到后端 |
| `hx:wa:export-partition-snapshot` | 导出 WA env bundle |
| `hx:wa:import-partition-snapshot` | 导入 WA env bundle |
| `hx:tg:sync-partition-snapshot` | TG 同步 |
| `hx:tg:export-partition-snapshot` | TG 导出 |
| `hx:tg:import-partition-snapshot` | TG 导入 |
| `hx:tg:pick-env-bundle` | 选择 bundle 文件 |
| `hx:tg:download-env-bundle` | 下载 bundle |

Env bundle 元数据 `kind: "wa-session-env"`，含 partition 名、accountEnvId、proxy 等。

---

# 第 9 章 维护与排障手册

## 本章要点

- 按症状查表 → 逐步排查 → 跑对应测试
- 改 archive 相关代码有固定 checklist

## 9.1 按症状索引

| 症状 | 优先检查 | 常见根因 | 相关章节 |
|------|----------|----------|----------|
| 归档计数不增长 | `archive-trace-status` IPC | 仍在登录页 deferred；Store 未 attach | §4、§2.5 |
| `installed: false` | Main 诊断日志 `archive_trace_*` | WA 版本更新导致 Store 结构变化 | §4 |
| 媒体消息缺 URL | `{userData}/archive-upload-queue/` | 上传失败或 pending 占位未升级 | §3.3 |
| 多客服同群消息缺失 | DB fingerprint 格式 | 缺 envId，先入库者独占 | §3.4 |
| TG 历史消息不全 | — | **设计限制**：仅可见 DOM | §5.2 |
| 管理端会话重复卡片 | browse API 响应 | peer ID 漂移，merge 规则未命中 | §6.1 |
| 译发原文未入库 | pre_send 字段为空 | 2 分钟/60 条窗口过期；hash 不匹配 | §4.4 |
| 消息误标 deleted | pending delete 逻辑 | 媒体上传中收到 delete 事件 | §4.5 |
| POST 401 | token 刷新 | accessToken 过期未同步到 archive trace | §2.5 |
| 接管页看不到 TG | presence 心跳 | 后端未部署 TG heartbeat 路由 | §5.7 |

## 9.2 排查步骤（通用）

**步骤 1 — 确认 archive trace 已启动**

```
桌面 DevTools → window.hx.wa.archiveTrace.status()
或 window.hx.tg.archiveTrace.status()
```

期望：`enabled: true`，`installed: true`，`last_error: null`。

**步骤 2 — 看计数是否增长**

- `captured_message_count` 不增 → 注入/Hook/scan 问题（客户端）
- `captured` 增但 `synced` 不增 → 网络/鉴权/后端 schema（服务端）
- `failed_sync_count` 增 → 查 `last_error`

**步骤 3 — 查 Main 诊断日志**

搜索关键字（**不含聊天原文**）：

- `archive_trace_started`
- `archive_trace_start_error`
- `archive_trace_deferred_retry_started`

**步骤 4 — 查后端**

- 401 → JWT / RBAC `ARCHIVE_INGEST`
- 400 → ingest schema 不匹配（对照 `messageInSchema`）
- 409/duplicate → fingerprint 冲突（预期幂等行为）

**步骤 5 — 查 DB**

```sql
-- 示例：按 fingerprint 查消息
SELECT id, fingerprint, platform, captured_at, deleted
FROM archived_messages
WHERE tenant_id = '...' AND fingerprint LIKE 'wa:env-xxx:%'
ORDER BY captured_at DESC LIMIT 20;
```

## 9.3 改代码 Checklist

改 WA/TG/归档相关代码前/后确认：

- [ ] 逻辑放在正确进程（DOM/发送/注入 → main；展示 → renderer）
- [ ] preload 白名单是否需扩展（尽量少）
- [ ] 无明文聊天日志 / IPC 广播
- [ ] `node scripts/send-guard-scan.mjs` 通过（若动发送链路）
- [ ] 对应 `__tests__` 更新并通过
- [ ] 实机验证：发消息 → 管理端可见 → 编辑/删除 → 修订历史正确

## 9.4 必跑测试

### Backend（`apps/backend/test/`）

| 文件 | 覆盖 |
|------|------|
| `archive.test.ts` | pre_send、decrypt heal、soft-dedupe、TG merge、media pending |
| `archive-groups.test.ts` | 群 upsert 幂等、dissolve、RBAC |
| `archive-platform.test.ts` | fingerprint 平台推导、WA env 作用域 |

### Desktop（`apps/desktop/electron/__tests__/`）

| 文件 | 覆盖 |
|------|------|
| `wa-archive-trace.test.ts` | 注入 v37、drain、fingerprint env scoping |
| `wa-archive-pending-delete.test.ts` | 媒体 pending 时忽略 delete |
| `tg-archive-trace.test.ts` | 注入 v18、scan、soft-dedupe、file archive |

### 实机

- `docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md` §8 — TG 归档/Presence
- WA：打开环境 → 收发消息 → 管理端 browse 验证

## 9.5 已知限制

| 限制 | 说明 | 是否计划修复 |
|------|------|--------------|
| TG 仅可见气泡 | DOM scan 无法读离屏历史 | 架构限制 |
| retention 无自动 purge | 配置存在但无定时清理 job | 契约标注「后续」 |
| platform 列历史误标 | Browse 以 fingerprint 前缀为准 | 兼容逻辑已存在 |
| WA Store 结构随版本变 | 注入可能需跟进 WA Web 更新 | 按需维护 |

## 9.6 维护热点文件（按修改频率/复杂度）

| 优先级 | 文件 | 行数级 | 风险 |
|--------|------|--------|------|
| 🔴 P0 | `wa-archive-trace.ts` | ~2340 | Store hook 时机、媒体、删除竞态 |
| 🔴 P0 | `tg-archive-trace.ts` | ~3140 | DOM 选择器、softMid、文件 |
| 🔴 P0 | `apps/backend/src/archive/routes.ts` | ~1300 | ingest dedupe、加密 |
| 🟡 P1 | `archive-media-queue.ts` | ~260 | 上传重试、落盘 |
| 🟡 P1 | `main.ts`（archive 段落） | — | 生命周期、pre-send、IPC |
| 🟡 P1 | `browse-merge.ts` | — | 会话卡片合并 |
| 🟢 P2 | `ChatArchivePage.tsx` | — | UI /browse 交互 |

---

# 第 10 章 附录速查

## 10.1 归档相关 IPC 完整表

### WhatsApp

| Channel | 方向 | 说明 |
|---------|------|------|
| `hx:wa:archive-trace-start` | R→M | 启动归档 `{tenantId,userId,accountEnvId,baseUrl,accessToken}` |
| `hx:wa:archive-trace-stop` | R→M | 停止归档 |
| `hx:wa:archive-trace-status` | R→M | 返回 status 对象 |
| `hx:wa:open-environment` | R→M | 打开 WA 环境（触发 deferred archive） |
| `hx:wa:close-environment` | R→M | 关闭环境 |
| `hx:wa:sync-partition-snapshot` | R→M | 同步 session 包（非消息归档） |
| `hx:wa:export-partition-snapshot` | R→M | 导出 session 包 |
| `hx:wa:import-partition-snapshot` | R→M | 导入 session 包 |

### Telegram

| Channel | 方向 | 说明 |
|---------|------|------|
| `hx:tg:archive-trace-start` | R→M | 启动 TG 归档 |
| `hx:tg:archive-trace-stop` | R→M | 停止 |
| `hx:tg:archive-trace-status` | R→M | 状态 + scan 诊断 |
| `hx:tg:open-environment` | R→M | 打开 TG 环境 |
| `hx:tg:close-environment` | R→M | 关闭 |
| `hx:tg:presence-heartbeat-start` | R→M | Presence（与归档独立） |
| `hx:tg:sync-partition-snapshot` | R→M | 同步 session 包 |
| `hx:tg:export-partition-snapshot` | R→M | 导出 session 包 |
| `hx:tg:import-partition-snapshot` | R→M | 导入 session 包 |

Preload 暴露：

- `window.hx.wa.archiveTrace.{start,stop,status}`
- `window.hx.tg.archiveTrace.{start,stop,status}`

类型声明：`apps/desktop/src/global.d.ts`

## 10.2 桌面端文件地图

### Electron Main（`apps/desktop/electron/`）

| 文件 | 职责 |
|------|------|
| `main.ts` | IPC 注册、archive 生命周期、pre-send resolver |
| `wa-archive-trace.ts` | WA 消息/群采集 |
| `tg-archive-trace.ts` | TG 消息/群采集 |
| `archive-media-queue.ts` | 媒体落盘→上传→ingest |
| `wa-send-guard.ts` | WA 译发/pre-send 采集 |
| `tg-send-guard.ts` | TG 译发 |
| `translation-dom.ts` | WA 气泡翻译 |
| `tg-translation-dom.ts` | TG 气泡翻译 |
| `wa-presence-heartbeat.ts` | WA 接管心跳 |
| `tg-presence-heartbeat.ts` | TG 接管心跳 |
| `partition-snapshot-core.ts` | Session 包基础设施 |
| `partition-snapshot-wa.ts` | WA session 包 |
| `partition-snapshot-tg.ts` | TG session 包 |
| `preload.ts` | Renderer IPC 白名单 |

### Renderer（`apps/desktop/src/workspace/`）

| 文件 | 职责 |
|------|------|
| `wa/hooks/useWaOpenLifecycle.ts` | WA 打开 + 归档启动 |
| `tg/hooks/useTgOpenLifecycle.ts` | TG 打开 + 归档启动 |
| `wa/hooks/useWaSafetyTools.ts` | 归档刷新/重启 UI |
| `tg/hooks/useTgSafetyTools.ts` | 同上 TG |
| `wa/WhatsAppHost.tsx` | WA 顶栏/工具/归档状态 |
| `tg/TelegramHost.tsx` | TG 顶栏/工具/归档状态 |
| `wa/helpers.ts` | `archiveApiBaseUrl()` 等 |

## 10.3 后端文件地图

| 文件 | 职责 |
|------|------|
| `src/archive/routes.ts` | 主 API |
| `src/archive/groups.ts` | 群 API |
| `src/archive/im-routes.ts` | IM read API |
| `src/archive/im-mirror.ts` | IM 写入镜像 |
| `src/archive/platform.ts` | 平台/fingerprint |
| `src/archive/browse.ts` | Browse 实现 |
| `src/archive/browse-merge.ts` | 会话 merge |
| `src/archive/group-members.ts` | 群成员 |
| `prisma/schema.prisma` | 数据模型 |

## 10.4 本地开发命令

```bash
# 后端（归档 API）
cd apps/backend
pnpm install
pnpm dev

# 桌面 — Renderer
cd apps/desktop
pnpm dev

# 桌面 — Main/Preload 编译（改 electron/ 后必做）
cd apps/desktop
pnpm build:main

# 跑归档相关测试
cd apps/backend && pnpm test archive
cd apps/desktop && pnpm test wa-archive
cd apps/desktop && pnpm test tg-archive

# Send Guard 扫描（改发送链路后）
node scripts/send-guard-scan.mjs
```

## 10.5 延伸阅读

| 文档 | 内容 |
|------|------|
| `docs/API_CONTRACT_BATCH1_DRAFT.md` §5 | 归档 API 契约、Schema |
| `docs/MVP2_WEB_CONTENTS_VIEW_ARCHITECTURE.md` | WebContentsView 架构 |
| `docs/MVP4_ENCRYPTION_SPEC.md` | 字段加密规范 |
| `docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md` | TG 实机测试 |
| `docs/TELEGRAM_SESSION_HANDOFF.md` | TG 开发交接（历史问题） |
| `.cursor/skills/hx-desktop/SKILL.md` | 桌面端开发规范 |

---

**文档结束**

如有疑问，优先在代码中搜索本章提到的函数名 / IPC channel / fingerprint 前缀，并对照 `apps/backend/test/archive*.ts` 与 `apps/desktop/electron/__tests__/*archive*` 测试用例理解预期行为。
