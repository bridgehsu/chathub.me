# HX Translator — 架构草案（ARCHITECTURE_DRAFT）

> 版本：v1.0（架构草案，仅文档）
> 配套：`docs/PRD.md`、`docs/SECURITY_AND_COMPLIANCE.md`
> 强约束来源 skills：electron-webview-architecture、platform-dom-adapter、translation-pipeline、send-guard、privacy-redaction、rbac-audit、local-db-sync、release-windows-client

---

## 1. 系统总览

```
┌───────────────────────────────────────────────┐
│ HX Translator 客户端 (Electron, macOS 第一版)   │
│                                                 │
│  Main Process                                   │
│   ├─ 窗口/会话(session)管理 (按会话环境分区)     │
│   ├─ IPC 白名单路由                              │
│   ├─ 翻译服务代理 (Google 翻译/Cloud Translation)│
│   ├─ Send Guard 状态机仲裁                       │
│   ├─ 本地缓存/草稿 (SQLite, 可选)               │
│   └─ 后台 API 客户端 (鉴权/上行加密)             │
│                                                 │
│  Renderer (HX 自有 UI 外壳, 星空系列)           │
│   └─ <webview> 容器 + 工具栏 + 弹窗              │
│        │                                        │
│        ▼                                        │
│   ┌──────────────────────────────┐             │
│   │ WhatsApp Web (web.whatsapp)  │             │
│   │  preload (isolated world)    │             │
│   │   ├─ DOM Adapter (采集/替换) │             │
│   │   ├─ Translation bridge      │             │
│   │   └─ Send Guard hook         │             │
│   └──────────────────────────────┘             │
└───────────────────────────────────────────────┘
                    │ HTTPS (TLS), token 鉴权
                    ▼
┌───────────────────────────────────────────────┐
│ HX 后台 (Web 管理后台 + API + DB)               │
│  ├─ Auth / RBAC                                 │
│  ├─ 子账号 / 权限 / 会话分配                     │
│  ├─ 审计日志服务                                 │
│  ├─ 加密存储 (字段级加密 + KMS)                  │
│  └─ 系统设置                                     │
└───────────────────────────────────────────────┘
```

---

## 2. Electron 架构

分层（严格遵守 electron-webview-architecture）：

- **Main Process**：唯一拥有系统能力的层。负责窗口、session 分区、IPC 路由、翻译代理、Send Guard 仲裁、后台 API 调用、密钥持有。
- **Renderer（HX 外壳）**：自有 UI（星空系列），不直接访问 Node。承载 `<webview>` 与右侧工具栏、会话配置弹窗。
- **Preload**：最小桥接层。`contextIsolation: true`、`nodeIntegration: false`、`sandbox` 尽量开启。只暴露白名单 API。

安全基线：

- `contextIsolation: true`（强制）
- `nodeIntegration: false`（强制）
- `webSecurity: true`
- 通过 `contextBridge` 暴露 **最小** API；无 `remote` 模块。
- IPC 通道 **白名单**，参数 schema 校验，拒绝未知 channel。
- 注入脚本 **版本化、可回滚**（见第 5 节）。

### 2.1 多账号 session 隔离

每个「会话环境」= 一个独立 `session.fromPartition('persist:env-<id>')`：

- 独立 cookie / storage / cache。
- 独立代理设置（`session.setProxy`）。
- 独立指纹注入参数。
- 分组只是逻辑归类，不共享存储。

---

## 3. WebView 架构

- 使用 Electron `<webview>`（或 `BrowserView`，二者权衡见 OPEN_QUESTIONS）加载 `https://web.whatsapp.com`。
- `<webview>` 配置：独立 `partition`、`preload`、`nodeintegration=false`、`webpreferences="contextIsolation=yes"`。
- HX 外壳 **不重绘** WhatsApp 的会话列表与聊天窗口；只在外层叠加工具栏、弹窗、顶部语言条。
- 译文展示 = preload 在 WhatsApp DOM 内 **替换气泡文本**，不是外层浮层。

---

## 4. preload 注入边界

preload 运行在 isolated world，职责严格限定：

允许：
- 读取 WhatsApp Web DOM（消息气泡、输入框、发送按钮、会话标题）。
- 替换气泡内文本节点为译文（保留原文供 hover/审计调用）。
- 监听输入框变化、Enter/Esc 键。
- 通过 `contextBridge` / IPC 把「采集到的消息」「待翻译文本」「发送意图」上报给 Main。
- 接收 Main 下发的「译文」「Send Guard 决策」。

禁止：
- 不注入键盘记录、不做隐蔽监控。
- 不绕过 WhatsApp 安全限制。
- 不直接发起跨域网络请求做翻译（翻译统一走 Main 代理，避免凭证泄漏与 CSP 冲突）。
- 不破坏原生交互（滚动/点击/复制/图片/引用/表情/发送/状态）。

注入脚本以版本号管理；每个 selector 集合带 `adapterVersion`，失效可回滚到上一版。

---

## 5. DOM Adapter 架构（platform-dom-adapter）

每个平台一个 Adapter，第一版只实现 `WhatsAppAdapter`。

职责：
- **多 selector fallback**：每个目标（气泡、方向、输入框、发送按钮）维护一组候选 selector，按序尝试。
- **MutationObserver 增量采集**：监听消息容器变化，增量识别新消息，不全量重扫。
- **消息指纹去重**：用 (会话 id + 发送方向 + 时间 + 文本 hash) 生成指纹，避免重复翻译/重复入库。
- **方向识别**：incoming / outgoing。
- **类型分类**：文本、图片、引用、表情、系统消息。
- **selector 失效不静默丢消息**：失效时输出诊断 JSON（adapterVersion、未命中 selector、样本 DOM 摘要），上报并降级。

输出结构（示意）：

```json
{
  "adapterVersion": "wa-1.0.0",
  "convId": "…",
  "msgFingerprint": "…",
  "direction": "incoming|outgoing",
  "type": "text|image|quote|emoji|system",
  "rawText": "…",
  "domPath": "…",
  "diagnostic": null
}
```

替换策略：
- 译文替换只改文本节点内容，保留原 DOM 结构与事件绑定。
- 原文缓存在内存映射（fingerprint → rawText），供脱敏前的原文还原与审计（按权限）。

### 5.1 气泡内容替换红线（强约束，对应 PRD §1.5）

WhatsApp Web 翻译 / 脱敏展示 **必须** 在「原气泡内容容器内直接替换 / 重组 DOM」，**禁止** overlay / 绝对定位浮层 / 气泡外独立翻译浮层 / tooltip / popover / hover 卡片 / 截图覆盖。

DOM Adapter 必须满足：

1. **结构保全**：保留原气泡结构、消息方向、时间戳、状态图标、引用卡片、图片、附件；只重组文本内容区域。
2. **气泡内双层展示**：上半 = 脱敏原文，分隔线，下半 = 译文（见 PRD §1.5 示例）。
3. **脱敏就地生效**：敏感片段直接以脱敏文本呈现在气泡内，不用遮罩遮挡。
4. **原文安全保存**：原始文本存内部安全状态（fingerprint → rawText），默认展示层只显示脱敏文本；Admin/Manager 受控操作 + 审计后才可见原文。
5. **可逆**：关闭翻译 / 脱敏时可恢复原 WhatsApp Web 展示。
6. **幂等**：同一气泡重复处理不得追加内容。
7. **标记位**：每个处理过的气泡打 `data-hx-processed` / `data-hx-message-fingerprint` / `data-hx-redacted` / `data-hx-translated`，作为幂等与诊断依据。
8. **失败不强改**：气泡结构识别失败时不强行覆盖，记录 reject reason + DOM 诊断 JSON（对接第 5 节诊断结构）。

边界：仅本地 WebView 展示层的受控、安全、可恢复改写，**不修改服务器原始消息、不发送编辑消息**。
阶段：MVP 1 仅静态 UI 说明；MVP 2 实现 DOM Adapter 与标记位 / 幂等 / 可逆；MVP 3 接入真实翻译与脱敏。

---

## 6. 翻译 Pipeline（translation-pipeline）

流程：

```
采集文本
  → 预处理: 抽取并占位保护(URL/邮箱/手机号/订单号/加密地址) 
  → 脱敏: 敏感片段替换为占位符
  → 缓存查找 (key = 通道+源语言+目标语言+文本hash)
     ├─ 命中 → 直接返回
     └─ 未命中 → 调用 Google 翻译 Cloud Translation API (批量/重试)
  → 占位符恢复
  → 返回译文 (+ trace id + 耗时)
```

约束：
- 翻译前脱敏、翻译后恢复占位符。
- URL / 邮箱 / 手机号 / 订单号 / 加密货币地址 不翻译（占位保护）。
- 缓存（内存 LRU + 可选持久化）。
- 批量翻译合并请求；失败重试（指数退避，上限次数）。
- **自动翻译**（收消息）与 **手动翻译**（点击翻译图片 / 重译）分两条队列，互不阻塞。
- 每个请求带 trace id 与耗时日志；敏感内容不进 debug log。
- 接收语言默认简体中文；发送语言默认英语；通道默认 Google。

---

## 7. Send Guard（send-guard，发送保护核心）

**状态机**：

```
draft ──translate──▶ preview ──insert──▶ inserted ──confirm──▶ sent
   ▲                     │                    │
   └──── Esc/cancel ◀────┴────────────────────┘
```

**状态语义（C4 澄清）**

- `preview`：**翻译预览态**，显示在输入框上方，**不代表已插入平台输入框**。
- `inserted`：用户点击「插入」后，内容进入平台原生输入框，但 **仍未发送**。
- `sent`：用户在 **翻译确认弹窗中明确确认** 后才进入发送态。
- **两个入口**：AI 建议（→ inserted）与翻译预览（→ preview）是两条独立入口，但 **都必须经过用户确认** 才能 `sent`。
- MVP 1 只做静态 UI，**不存在真实发送路径**；MVP 3 才接入真实发送链路。

**规则**

- 翻译结果只能进入 `preview` 或 `inserted`。
- 任何 AI 生成内容 / 翻译内容 **不得自动到 sent**。
- 用户明确确认后才允许 `sent`。
- 按 Enter → 拦截原生发送，弹出 **翻译确认弹窗**。
- Esc → 取消，回到 draft。
- 所有真正触发 WhatsApp 发送按钮的动作必须经过 `withSendGuard` / `safeClick`。

实现要点：
- preload 在输入框与发送按钮上挂 hook，拦截 Enter 与点击。
- 发送意图上报 Main，Main 校验状态机后才回授「允许点击」令牌。
- 无令牌的发送路径一律阻断。
- 测试必须证明：在没有用户确认的情况下，任何代码路径都无法触发发送（见里程碑测试方式）。

---

## 8. 后台 API

风格：REST + JSON（HTTPS / TLS），Bearer token 鉴权。

主要资源（第一版）：

| 资源 | 方法 | 说明 |
|------|------|------|
| `/auth/login` `/auth/logout` | POST | 子账号登录/退出（写审计） |
| `/accounts` | CRUD | 子账号管理（Admin） |
| `/permissions` | GET/PUT | 角色权限管理 |
| `/sessions/assign` | POST | 会话分配（Manager/Admin） |
| `/audit-logs` | GET | 操作日志查询（只读、不可删） |
| `/settings` | GET/PUT | 系统设置 |
| `/messages` | POST | 加密上行聊天内容（按合规存储） |
| `/translate` | POST | （可选）服务端翻译代理 |

约束：
- 所有写操作 / 敏感读操作返回前先写审计。
- 越权请求返回 403 并写审计（权限拒绝也记录）。
- 上行 payload 中敏感字段加密。

---

## 9. 数据库初步设计（local-db-sync + 后台 DB）

客户端本地（SQLite，可选用于缓存/草稿/离线审计缓冲）与后台（主库）共享一套概念模型。

核心表（初步）：

- `users`（子账号）：id, name, role(Admin/Manager/Agent), team_id, status, created_at。
- `teams`：id, name。
- `accounts_whatsapp`：id, env_id, owner_user_id, bind_status。
- `session_envs`（会话环境）：id, group_id, name, proxy_ref, fingerprint_ref, partition。
- `groups`：id, name, is_default。
- `conversations`：id, env_id, platform, peer_name, last_active_at。
- `messages`：id, conv_id, fingerprint(unique), direction, type, raw_text(enc), translated_text(enc), status, created_at, reject_reason。
- `drafts`：id, conv_id, content, state(draft/preview/inserted), updated_at。
- `audit_logs`：id, actor_user_id, action, target, reason_code, result(allow/deny), meta(enc), created_at。
- `fingerprints`：id, params(json), created_at。
- `proxies`：id, type, host, port, auth(enc)。

upsert 规则（强约束）：
- `messages` 字段完整；upsert 不得用旧的/污染数据覆盖新的真实数据。
- 被 reject 的消息保留 `reject_reason`，不静默丢弃。
- 支持 migration 与 rollback 说明。
- 敏感字段加密或 hash。

---

## 10. 加密存储方案

- **传输加密**：全链路 HTTPS / TLS 1.2+。
- **字段级加密**：raw_text / translated_text / 手机号 / 邮箱 / 地址 / 银行卡 / 加密货币地址 / 助记词 / 代理凭证 使用 AES-256-GCM 字段级加密。
- **密钥管理**：主密钥由 KMS / 服务端密钥库托管，数据密钥（DEK）按租户/环境派生；客户端不持有主密钥。
- **Hash**：用于去重/索引的敏感字段（如手机号匹配）存 HMAC-hash，不存明文索引。
- **可见性**：解密返回原文仅对 Admin / Manager；Agent 拿到的是脱敏视图（详见安全文档）。
- 敏感信息 **绝不** 写入普通 debug log。

---

## 11. 审计日志架构（rbac-audit）

- 审计写入与业务操作 **同事务/同链路**，关键动作先记后返。
- 记录字段：actor、role、action、target、reason_code、result(allow/deny)、trace_id、时间、（必要 meta 加密）。
- 覆盖动作：登录、退出、查看客户资料、查看敏感信息、插入输入框、发送消息、删除消息、导出粉丝、新建子账号、修改权限、配置代理、充值、群发、AI 建议生成、AI 内容被发送。
- **不可删**：普通用户无删除权限；审计表 append-only。
- 高危操作需 reason_code。
- 权限拒绝也写日志。

---

## 12. 角色权限架构（RBAC）

- 三角色：Admin / Manager / Agent。
- 策略点：后台 API 网关统一鉴权 + 客户端 UI 层二次校验（UI 校验只是体验，权威判定在服务端）。
- 资源归属：Agent 只能访问 `owner_user_id == self` 或被分配的会话；Manager 限授权团队范围；Admin 全量。
- 敏感原文解密接口单独鉴权：Agent 调用直接 403 + 审计。

---

## 13. macOS 打包初步方案

- 工具：electron-builder（target: dmg + zip，arch: arm64 + x64 universal 视情况）。
- 应用名 / 安装包名：HX Translator。
- 代码签名 & 公证（notarization）：第一版预留配置位（开发期可 ad-hoc 签名），上线前补 Apple Developer ID 签名 + notarize。
- 自动更新：预留 electron-updater 通道（第一版可手动分发）。
- 数据目录：按 macOS 规范（`~/Library/Application Support/HX Translator`）。

---

## 14. 后续 Windows 方案预留（release-windows-client）

- 工具：electron-builder（target: nsis 安装包）。
- 版本号 + changelog + 升级数据迁移策略。
- crash log 收集。
- 自动更新策略（electron-updater）。
- code signing 预留。
- 安装 / 卸载合规：不做强制驻留、不绕过卸载。
- session 分区 / 注入脚本跨平台一致，平台差异隔离在 Main 层。
