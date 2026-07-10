# 批次一 · 前后端接口契约草案（自闭环快赢批）

> 版本：v0.2（§0 六问已决议并固化进模型/端点；待二轮评审后转 `shared-types` TS+Zod 与 Prisma）
> 覆盖：#5 客服顺序分配·来源追踪（MVP10）/ #8 版本发布·强制更新（MVP11·18）/ #2 客户留痕·归档「后端契约」（MVP7）/ #3 管理员接管「后端契约」（MVP8）
> 不覆盖：以上功能的 **WhatsApp DOM 注入面**（发文件、抓编辑/删除、群操作、语音）——注入面不产生 HTTP 契约，另走真机 PoC，本文只标注对接点。
> 事实源目标：`packages/shared-types/src/contracts/*.ts`（TS 类型 + Zod）→ 生成 `apps/backend` 路由桩 / Prisma 模型 / 前端 `api` client / mock。

---

## 0. 决议记录（Review Decisions · 已定稿）

六问已在一轮评审拍板，已固化进下文模型与端点：

1. **实时通道** ✅ 用 **WebSocket 推送**（接管状态、新客户分配通知），后端**同时预留轮询接口**兜底。共享通道 `/realtime`，见 §8；轮询回退见 `/takeover/state/me`（§7）。
2. **归档附件存储** ✅ **后端中转**：客户端 multipart 上传到后端 → 后端存 **MinIO** → 库里只留 `storage_key`（MinIO object key）。下载经后端签发短时链接/中转，见 §5。
3. **`/updates/check`** ✅ **免鉴权只读**，按 `platform + current_version` 查，响应不含任何敏感字段。见 §4。
4. **客户身份标识** ✅ `external_ref`（WhatsApp 号/链接）属敏感：存 **HMAC hash 去重 + AES 加密原文**，列表默认脱敏，仅 `SENSITIVE_VIEW` 可见原文。**后端保存原始号/链接（加密）**，见 §3。
5. **设备绑定方向** ✅ **客服端出示登录二维码 → 管理员扫码 → 管理员直接 bind**（无待批中间态）。二维码承载短时绑定令牌，见 §7。
6. **分配池** ✅ 顺序分配的客服池 **按团队/环境圈定**，**离线客服跳过**（离线判定复用 §8 WS 在线态）。见 §3；注意 `team` 范围依赖尚未实现的 `Team` 模型（§3 已标注）。

---

## 1. 通用约定（所有端点共享）

- **基址 / 风格**：REST + JSON，`baseUrl` 默认 `http://localhost:4000`；方法 `GET|POST|PATCH|DELETE`。
- **鉴权**：`Authorization: Bearer <access>`；401 自动 refresh 一次。除 §4 `/updates/check`（免鉴权只读）与 §7 `/devices/binding-qr`（客服自身）外，均需鉴权。
- **多租户**：所有 authed 端点隐式按 `tenant_id` 作用域，请求体/查询无需带 tenant。
- **统一信封**：
  ```ts
  interface ApiEnvelope<T> {
    ok: boolean;
    data?: T;
    error?: string;         // 机器码：forbidden | server_error | network | validation | not_found | conflict ...
    reason_code?: string;   // 高危操作理由码
    reqId?: string;
    pagination?: Pagination;
  }
  interface Pagination { page: number; page_size: number; returned: number; filtered_total: number; }
  ```
- **列表查询**：统一 `?page=1&page_size=20`，返回走信封 `pagination`。
- **ID / 时间**：`cuid` 字符串；时间为 ISO8601 字符串（DTO 层）。
- **DTO 红线**：响应 **绝不** 含 `*_encrypted` / `password_hash` / 聊天原文 / 手机号·邮箱·加密地址·助记词原文；敏感字段以 `*_hash` 或脱敏 `*_masked` 出现，原文解密另走 `SENSITIVE_VIEW` 受控端点并审计。
- **审计**：写操作 / 敏感读，先 `writeAudit` 再返回；越权 403 也写审计。动作码用 **UPPER_SNAKE**（如 `ARCHIVE_MESSAGE_INGESTED`），与后端 `AUDIT_ACTION_TYPES` 数组一致；WS 事件名与 SystemSetting key 仍用点分（`takeover.changed` / `assignment.strategy`）。

### 1.1 需新增的能力（写入 `CAPABILITY_MATRIX`）

| Capability | Admin | Manager | Agent | 说明 |
|---|---|---|---|---|
| `ASSIGNMENT_READ` | ✅ | ✅ | ❌ | 查看分配规则/记录 |
| `ASSIGNMENT_WRITE` | ✅ | ✅ | ❌ | 改分配规则 / 手动改派 |
| `CUSTOMER_READ` | ✅ | ✅ | ✅(仅自己) | 客户列表·来源 |
| `CUSTOMER_INTAKE` | ✅ | ✅ | ✅ | 客户端上报新客户 |
| `RELEASE_READ` | ✅ | ✅ | ❌ | 版本列表 |
| `RELEASE_PUBLISH` | ✅ | ❌ | ❌ | 发布 / 回滚版本 |
| `ARCHIVE_INGEST` | ✅ | ✅ | ✅ | 客户端上行归档 |
| `ARCHIVE_READ` | ✅ | ✅ | ❌ | 后台聊天记录查看 |
| `ARCHIVE_EXPORT` | ✅ | ✅ | ❌ | 导出聊天记录 |
| `ARCHIVE_RETENTION_WRITE` | ✅ | ❌ | ❌ | 改保留时长 |
| `DEVICE_READ` | ✅ | ✅ | ✅(仅自己) | 设备列表 |
| `DEVICE_BIND` | ✅ | ✅ | ❌ | 绑定/吊销设备 |
| `TAKEOVER_CONTROL` | ✅ | ✅ | ❌ | 发起/解除接管 |

> 原文可见性仍由既有 `SENSITIVE_VIEW`（Admin/Manager）控制，归档原文解密复用它。

### 1.2 需新增的 `SystemSetting` key（加密存储，复用现有表）

| key | value（JSON，解密后） | 端点 |
|---|---|---|
| `assignment.strategy` | `{ mode:"round_robin", scope:"env"\|"team", skip_offline:boolean, per_platform:boolean }` | §3 |
| `archive.retention_days` | `{ days:number }`（0=永久，需二次确认） | §5 |
| `release.channel` | `{ channel:"stable", auto_notify:boolean }` | §4 |

> **基础设施（非 SystemSetting）**：MinIO 连接（endpoint / bucket / access_key / secret）走后端环境变量 `.env`（`MINIO_*`），不入库、不进 DTO。

### 1.3 数据库约定（PostgreSQL）

生产/staging 用 **PostgreSQL**；本地开发与单测可继续 SQLite，按 `DATABASE_URL` 区分（Prisma 同 schema 双 provider）。落地时需注意：

- **provider**：`datasource.provider = "postgresql"`；测试迁移从 `sqlite3` CLI 灌 SQL 改为 `prisma migrate` 或维护 PG 版迁移。
- **时间字段**：统一 `@db.Timestamptz`（存 UTC）；DTO 层仍出 ISO8601 字符串。
- **JSON**：现有 "String 存 JSON" 字段暂保持 `String` 平滑迁移；后续可升级 `jsonb`（可索引）。
- **顺序分配游标并发安全**（§3 `AssignmentState.cursor`）：PG 下用 `UPDATE … RETURNING` 原子自增或 `SELECT … FOR UPDATE` 行锁，避免两个新客户拿到同一客服（SQLite 无法安全并发写，换 PG 才能真正解决）。
- **唯一约束含 NULL**：PG 视多个 NULL 相异——`Customer`/群/IM 里可空的唯一列（如 pairKey）不会互撞，符合预期。
- **归档增长**：`archived_messages` 等随保留期增长，后续可按时间做**原生分区**辅助保留期清理与查询性能（本轮不做，预留）。

---

## 2. 通用错误码

| error | HTTP | 场景 |
|---|---|---|
| `validation` | 400 | Zod 校验失败（附 `data.issues`） |
| `unauthorized` | 401 | 无/失效 token |
| `forbidden` | 403 | 能力/作用域不足（写审计） |
| `not_found` | 404 | 资源不存在或越租户 |
| `conflict` | 409 | 唯一约束 / 幂等冲突（如 fingerprint 重复） |
| `server_error` | 5xx | 服务异常 |

---

## 3. #5 客服顺序分配 · 来源追踪（MVP10）

### 数据模型（Prisma 概要）

```prisma
model Customer {                       // 客户信息（跨平台联系人）
  id              String   @id @default(cuid())
  tenantId        String   @map("tenant_id")
  platform        String                              // whatsapp|telegram|instagram|other
  source          String                              // 来源平台标识（同 platform 或细分渠道）
  externalRefHash String   @map("external_ref_hash")  // HMAC(联系人号/链接) 去重
  externalRefEnc  String   @map("external_ref_enc")   // AES-256-GCM 原始号/链接（决议4：后端须保存原文）
  displayNameEnc  String?  @map("display_name_enc")   // AES-256-GCM
  originLinkRef   String?  @map("origin_link_ref")    // 来自哪个客服的好友添加链接
  envId           String?  @map("env_id")             // 接收该客户的会话环境（分配范围来源；scope=env 据此定池）
  assignedUserId  String?  @map("assigned_user_id")   // 分配的用户ID
  assignedAt      DateTime? @map("assigned_at")       // 分配的时间
  status          String   @default("active")         // active|closed
  firstSeenAt     DateTime @default(now()) @map("first_seen_at")
  createdAt       DateTime @default(now()) @map("created_at")
  @@unique([tenantId, platform, externalRefHash], map: "uq_customer_ref")
  @@index([tenantId, assignedUserId], map: "ix_customer_assignee")
  @@map("customers")
}

model AssignmentState {                // 顺序分配游标：每个"分配范围"一行（非每租户一行）
  tenantId  String   @map("tenant_id")
  scopeKey  String   @map("scope_key")                 // 范围键：scope=env→"env:<envId>"；scope=team→"team:<teamId>"；per_platform=true 再拼 ":pf:<platform>"
  cursor    Int      @default(0)                        // 该范围内的 round-robin 指针
  updatedAt DateTime @updatedAt @map("updated_at")
  @@id([tenantId, scopeKey])                            // 复合主键：每范围独立游标
  @@map("assignment_state")
}
```
> 分配"记录"复用 `AuditLog`（`ASSIGNMENT_ASSIGNED` / `ASSIGNMENT_REASSIGNED`），批次一不单建表；如需报表再补 `Assignment` 表。

### 端点

| 方法 | 路径 | 能力 | 审计 | 说明 |
|---|---|---|---|---|
| GET | `/assignment/config` | `ASSIGNMENT_READ` | — | 读分配策略 |
| PUT | `/assignment/config` | `ASSIGNMENT_WRITE` | `ASSIGNMENT_RULE_UPDATED` | 改策略 |
| POST | `/customers/intake` | `CUSTOMER_INTAKE` | `CUSTOMER_INTAKE_RECEIVED` | 客户端上报新客户，触发顺序分配 |
| POST | `/assignment/reassign` | `ASSIGNMENT_WRITE` | `ASSIGNMENT_REASSIGNED` | 管理员手动改派（需 `reason_code`） |
| GET | `/customers` | `CUSTOMER_READ` | — | 客户列表（脱敏，支持来源/客服筛选） |
| GET | `/customers/:id` | `CUSTOMER_READ` | — | 客户详情（脱敏视图） |
| GET | `/customers/:id/identity` | `SENSITIVE_VIEW` | `CUSTOMER_IDENTITY_VIEWED` | 解密查看原始号/链接（受控、审计） |

### 关键 DTO

```ts
type SourcePlatform = "whatsapp" | "telegram" | "instagram" | "other";

interface AssignmentConfig {
  mode: "round_robin";               // 批次一只做顺序；预留 least_busy 等
  scope: "env" | "team";             // 决议6：客服池按环境 / 团队圈定
  skip_offline: boolean;             // 离线客服跳过（离线态取自共享 user_presence 表，见 §8）；若该表尚未建（IM 未落地）则降级为"不跳过、全部视为在岗"
  per_platform: boolean;             // 是否按平台各自轮询
}

interface CustomerIntakeReq {
  platform: SourcePlatform;
  source: string;
  external_ref: string;              // 明文入参，后端转 HMAC，不落明文
  display_name?: string;             // 后端加密存
  origin_link_ref?: string;
  env_id?: string;                   // ★ 接收该客户的会话环境；决定分配范围：scope=env 取此 env 的客服池，scope=team 由 env→team 或操作客服的 team 推定
}
interface CustomerIntakeRes { customer_id: string; assigned_user_id: string | null; }

interface CustomerRow {              // 安全 DTO（列表）
  id: string;
  platform: SourcePlatform;
  source: string;
  ref_masked: string;               // 如 "wa:•••8829"
  display_name_masked: string | null;
  assigned_user_id: string | null;
  assigned_at: string | null;
  first_seen_at: string;
  status: "active" | "closed";
}
```

**注入对接点（非本契约）**：客户端"新加好友/新会话"由 DOM Adapter 侦测后调 `/customers/intake`；识别逻辑走 PoC。

> ⚠️ **`scope` 的 schema 依赖（评审需确认）**：
> - `scope:"env"` 下需要"一个环境多客服"的成员关系，而现 `AccountEnv` 仅单 `assignedUserId`/`ownerUserId`——如按环境轮询多客服，需补多对多成员表 `AccountEnvMember(env_id,user_id)`。
> - `scope:"team"` 需要 **当前未实现的 `Team` 模型 + `User.teamId`**（架构草案提过 `teams`，代码未落）。批次一若先只做 `scope:"env"` 且每环境单客服，可零 schema 改动；要真正"团队/多客服轮询"，把 `Team` 与 `AccountEnvMember` 一并纳入本批 migration。
> - **游标与 intake 上下文**：round-robin 游标按范围键 `AssignmentState.scopeKey` 各自维护（非每租户一个）；`/customers/intake` 须带 `env_id` 才能定位范围与客服池，否则 `scope=env/team` 无从轮询。

---

## 4. #8 版本发布 · 强制更新（MVP11·18）

### 数据模型

```prisma
model AppRelease {
  id                String   @id @default(cuid())
  tenantId          String?  @map("tenant_id")          // null=全局；如需按租户分发再启用
  platform          String                              // mac|win
  version           String                              // semver
  channel           String   @default("stable")
  downloadUrl       String   @map("download_url")
  fileSize          Int?     @map("file_size")
  sha256            String
  mandatory         Boolean  @default(false)            // 是否强制
  minSupportedVer   String?  @map("min_supported_version") // 低于此版一律强制
  releaseNotes      String?  @map("release_notes")
  status            String   @default("published")      // draft|published|rolled_back
  publishedBy       String?  @map("published_by")
  publishedAt       DateTime @default(now()) @map("published_at")
  @@unique([platform, channel, version], map: "uq_release_ver")
  @@index([platform, status], map: "ix_release_platform")
  @@map("app_releases")
}
```

### 端点

| 方法 | 路径 | 能力 | 审计 | 说明 |
|---|---|---|---|---|
| GET | `/releases` | `RELEASE_READ` | — | 版本列表（`?platform=&channel=`） |
| POST | `/releases` | `RELEASE_PUBLISH` | `RELEASE_PUBLISHED` | 发布新版本 |
| POST | `/releases/:id/rollback` | `RELEASE_PUBLISH` | `RELEASE_ROLLED_BACK` | 回滚（标记 rolled_back） |
| GET | `/updates/check` | **免鉴权只读** | — | 客户端检查更新（`?platform=&current_version=`，响应无敏感字段） |

### 关键 DTO

```ts
// ── 发布新版本：POST /releases（Admin，RELEASE_PUBLISH）──
interface PublishReleaseReq {
  platform: "mac" | "win";           // 目标系统
  version: string;                   // 语义化版本号 semver（如 1.4.0）
  download_url: string;              // 安装包下载地址
  sha256: string;                    // 安装包校验和，客户端下载后校验完整性
  file_size?: number;               // 包大小（字节），用于进度显示
  mandatory: boolean;                // 是否强制更新：低于此版一律拦截
  min_supported_version?: string;    // 最低可用版本，低于它一律强制（即使某版非强制）
  release_notes?: string;            // 更新说明（展示给用户）
}

// ── 客户端检查更新：GET /updates/check（免鉴权只读）──
interface UpdateCheckReq  {
  platform: "mac" | "win";           // 当前系统
  current_version: string;           // 客户端当前版本
}
interface UpdateCheckRes {
  latest_version: string;            // 最新版本号
  must_update: boolean;              // ★ 强制更新判定：current < min_supported_version 或（最新版 mandatory 且 current<latest）
  download_url: string;              // 下载地址
  sha256: string;                    // 校验和
  file_size: number | null;          // 包大小（字节）
  release_notes: string | null;      // 更新说明
}
```

> **免鉴权的作用域**：`/updates/check` 无 token，无法定租户，故只查 **全局版本**（`AppRelease.tenantId = null`）。如将来要"按租户分发不同版本"，该端点需改为带轻量标识或鉴权。

**桌面端对接点（非本契约）**：`must_update=true` 时前端遮罩阻断继续使用；下载/校验/重启走 `electron-updater`，属打包 PoC。

---

## 5. #2 客户留痕 · 聊天记录归档（MVP7，仅后端契约）

> **状态：待确认（先定接口，确认后再落库/写代码）。**
>
> 每条聊天记录需记录：**① 群还是单人（`chat_type`）② 当前账户（`self_account`/`self_name`）③ 对方账户（`peer_account`/`peer_name`，群聊记发送方）④ 聊天内容（`body`）⑤ 编辑后的内容（`edited_body`/`edited`）⑥ 内容是否被删除（`deleted`）⑦ 时间（`sent_at`/`edited_at`/`deleted_at`/`captured_at`）**，外加方向、消息类型、内部会话 id、幂等指纹。
>
> **已确认（本轮）**：
> - **① 全量修订历史**：每次编辑/删除都留"操作时间点的内容"快照 → 单独建 `ArchivedMessageRevision` 表；主表只保留"当前态"。
> - **② 标识**：`conversation_id`=内部会话 id；账户含 `*_account`（号/id）+ `*_name`（用户名称，扩展显示用，均加密）；群聊 `peer_account`=发送方。
> - **③ 范围**：本轮只做 **文本 + 账户 + 编辑/删除 + 时间**；附件（图片/视频/文件走 MinIO）留待后续。
>
> 本节只定 **上行入库** 与 **后台查看** 契约；DOM 采集（尤其"编辑/删除消息"的原内容）属注入面，走 PoC。上行遵守架构 §9 upsert 红线：按 `fingerprint` 幂等，**冲突时只增量更新编辑/删除/时间并追加修订，绝不用旧或污染数据覆盖已入库真实正文**，被拒消息返回原因不静默丢。

### 数据模型

```prisma
// 聊天记录归档主表。红线：正文/编辑内容/账户原文一律字段级加密（AES-256-GCM）；
// 账户与会话另存 HMAC 供去重与索引；按 (tenant, fingerprint) 幂等 upsert，
// 冲突时只增量更新"编辑/删除/时间"，绝不用旧或污染数据覆盖已入库的真实正文（架构 §9）。
model ArchivedMessage {
  id              String    @id @default(cuid())
  tenantId        String    @map("tenant_id")

  // —— 归属与会话类型 ——
  operatorUserId  String?   @map("operator_user_id")   // ★ 当前操作的客服 HX 用户 id（后端从鉴权 token 取，不接受客户端入参）
  envId           String?   @map("env_id")             // 当前账户所属会话环境（关联 account_envs.id）
  platform        String    @default("whatsapp")       // 来源平台
  chatType        String    @map("chat_type")          // ★ 群还是单人："group" | "direct"
  conversationRef String    @map("conversation_ref")   // HMAC(内部会话 id)，同一会话消息归并用；不落原始 id
  groupNameEnc    String?   @map("group_name_enc")     // 群名（加密，仅群聊有）

  // —— 收发方向 ——
  direction       String                               // ★ "in"=收到 | "out"=发送
  type            String    @default("text")           // 消息类型：text|image|video|file|voice|emoji|sticker|system

  // —— 当前账户 / 对方账户（账户号敏感，hash 去重 + 加密原文；名称加密，扩展显示用）——
  selfAccountHash String?   @map("self_account_hash")  // ★ 当前账户（我方）HMAC，用于按账户检索
  selfAccountEnc  String?   @map("self_account_enc")   // ★ 当前账户号/id 原文（加密），SENSITIVE_VIEW 可解密
  selfNameEnc     String?   @map("self_name_enc")      // ★ 当前账户用户名称（加密，扩展用）
  peerAccountHash String?   @map("peer_account_hash")  // ★ 对方账户 HMAC（群聊=发送方）
  peerAccountEnc  String?   @map("peer_account_enc")   // ★ 对方账户号/id 原文（加密），SENSITIVE_VIEW 可解密
  peerNameEnc     String?   @map("peer_name_enc")      // ★ 对方/发送方用户名称（加密，扩展用）

  // —— 内容（主表存"当前态"；每次变更快照见 ArchivedMessageRevision）——
  bodyEnc         String?   @map("body_enc")           // ★ 首版聊天内容原文（加密）；type≠text 时可空
  editedBodyEnc   String?   @map("edited_body_enc")    // ★ 最新一次编辑后的内容（加密）；未编辑为 null
  edited          Boolean   @default(false)            // 是否被编辑过（有任一 edit 修订时置 true）
  editCount       Int       @default(0) @map("edit_count") // 编辑次数（= edit 类修订数）
  deleted         Boolean   @default(false)            // ★ 内容是否被删除（对方/我方撤回）

  // —— 幂等与时间 ——
  fingerprint     String                               // 幂等指纹：会话+方向+时间+内容 hash（客户端生成）
  sentAt          DateTime? @map("sent_at")            // ★ 消息发生时间（平台侧）
  editedAt        DateTime? @map("edited_at")          // ★ 最近编辑时间
  deletedAt       DateTime? @map("deleted_at")         // ★ 删除/撤回时间
  capturedAt      DateTime  @default(now()) @map("captured_at") // ★ 采集入库时间
  createdAt       DateTime  @default(now()) @map("created_at")
  updatedAt       DateTime  @updatedAt @map("updated_at")

  @@unique([tenantId, fingerprint], map: "uq_archive_fingerprint")   // 幂等键
  @@index([tenantId, envId, capturedAt], map: "ix_archive_env")      // 按当前账户+时间翻页
  @@index([tenantId, operatorUserId, capturedAt], map: "ix_archive_operator") // 按操作客服+时间筛选
  @@index([tenantId, conversationRef], map: "ix_archive_conv")       // 按会话/群聚合
  @@index([tenantId, chatType], map: "ix_archive_chattype")          // 按群/单人筛选
  @@map("archived_messages")
}

// 全量修订历史：一条消息的每次"操作时间点内容"各存一行。
// revision=0 为首次入库(create)；之后每次 edit/delete 追加一行，永不改写、永不删除（留痕）。
model ArchivedMessageRevision {
  id          String   @id @default(cuid())
  tenantId    String   @map("tenant_id")
  messageId   String   @map("message_id")            // 归属 archived_messages.id
  revision    Int                                    // 递增序号：0=create，1,2,…=后续 edit/delete
  op          String                                 // "create" | "edit" | "delete"
  operatorUserId String? @map("operator_user_id")    // ★ 执行本次操作的客服 HX 用户 id（后端从 token 取）
  bodyEnc     String?  @map("body_enc")              // ★ 该时间点内容快照（加密）；delete 行留删除前内容
  occurredAt  DateTime @map("occurred_at")           // ★ 该操作发生时间点（平台侧）
  capturedAt  DateTime @default(now()) @map("captured_at") // 该修订入库时间
  @@unique([messageId, revision], map: "uq_revision_msg_rev") // 同一消息修订号唯一（幂等）
  @@index([tenantId, messageId], map: "ix_revision_msg")
  @@map("archived_message_revisions")
}

// 〔预留，本轮不建表〕附件本轮不做（决议：先纯文本）；下方模型待附件阶段再随 MinIO 一起落地。
model ArchivedAttachment {
  id           String  @id @default(cuid())
  tenantId     String  @map("tenant_id")
  messageId    String  @map("message_id")
  kind         String                                   // image|video|file|voice
  storageKey   String  @map("storage_key")              // 对象存储引用（非二进制）
  mimeType     String? @map("mime_type")
  sizeBytes    Int?    @map("size_bytes")
  sha256       String?
  @@index([messageId], map: "ix_att_msg")
  @@map("archived_attachments")
}
```

### 端点

| 方法 | 路径 | 能力 | 审计动作 | 说明 |
|---|---|---|---|---|
| **POST** | **`/archive/messages`** | `ARCHIVE_INGEST` | `ARCHIVE_MESSAGE_INGESTED` | **★ 聊天记录保存接口**（批量、按 fingerprint 幂等 upsert） |
| POST | `/archive/operations` | `ARCHIVE_INGEST` | `ARCHIVE_MESSAGE_OPERATION` | 上报"编辑/删除"，增量更新既有行 |
| GET | `/archive/messages` | `ARCHIVE_READ` | — | 后台查看列表（脱敏，支持 操作客服·群/单人·方向·会话·时间·是否删除 筛选） |
| GET | `/archive/messages/:id` | `ARCHIVE_READ` | `ARCHIVE_MESSAGE_VIEWED`（见原文时） | 详情（正文/账户原文按 `SENSITIVE_VIEW` 解密） |
| GET | `/archive/messages/:id/revisions` | `ARCHIVE_READ` | `ARCHIVE_MESSAGE_VIEWED`（见原文时） | ★ 全量修订历史（create/edit/delete 各时间点内容） |
| POST | `/archive/attachments` | `ARCHIVE_INGEST` | — | 〔预留〕multipart 上传附件 → MinIO，返回 `storage_key`（本轮不实现） |
| POST | `/archive/export` | `ARCHIVE_EXPORT` | `ARCHIVE_EXPORTED` | 〔后续〕导出任务 |
| GET·PUT | `/archive/retention` | `SETTINGS_READ`·`ARCHIVE_RETENTION_WRITE` | `ARCHIVE_RETENTION_UPDATED` | 〔后续〕读/改保留时长（0=永久需 `reason_code`） |

> 审计 metadata 只用既有白名单键（`direction` / `platform` / `account_env_id` / `message_fingerprint_hash` / `message_fingerprint_hash_count` / `processed_count` / `rejected_count` / `no_chat_text_logged` 等），**绝不写聊天原文**。

### 关键 DTO

```ts
type ChatType   = "group" | "direct";                 // 群聊 / 单人
type MsgDir     = "in" | "out";                        // 收到 / 发送
type MsgType    = "text" | "image" | "video" | "file" | "voice" | "emoji" | "sticker" | "system";

// ── 上行入参：POST /archive/messages { items: ArchivedMessageIn[] } ──
// 入参一律传"原文/原始 id"，后端负责加密与 HMAC，明文不落库、不回显。
// operator_user_id 不在入参里：由后端从鉴权 token（req.user.sub）写入，防伪造。
interface ArchivedMessageIn {
  env_id?: string;                   // 当前账户所属会话环境 id
  platform?: SourcePlatform;         // 默认 "whatsapp"
  chat_type: ChatType;               // ★ 群还是单人（必填）
  conversation_id: string;           // 会话/群 原始 id（后端转 HMAC 存 conversation_ref）
  group_name?: string;               // 群名（仅群聊；后端加密存）

  direction: MsgDir;                 // ★ 收到 / 发送
  type?: MsgType;                    // 默认 "text"

  self_account?: string;             // ★ 当前账户（我方号/id）原文，后端 hash+加密
  self_name?: string;                // ★ 当前账户用户名称（扩展用），后端加密
  peer_account?: string;             // ★ 对方账户（群聊=发送方）原文，后端 hash+加密
  peer_name?: string;                // ★ 对方/发送方用户名称（扩展用），后端加密

  body?: string;                     // ★ 聊天内容原文（后端加密存）→ 同时写 revision 0(create)
  edited_body?: string;              // ★ 首次入库即已是编辑态时可带（置 edited=true，追加 edit 修订）
  deleted?: boolean;                 // ★ 是否被删除/撤回

  fingerprint: string;               // ★ 幂等指纹（客户端生成，重复上报同一条不产生重复行/重复修订）
  sent_at?: string;                  // ★ 消息发生时间（ISO8601）
  edited_at?: string;                // 编辑时间
  deleted_at?: string;               // 删除时间
}

// 幂等结果：已入库 / 被拒（含原因，不静默丢）
interface IngestResult { accepted: number; rejected: { fingerprint: string; reason: string }[]; }

// ── 编辑/删除单独上报：POST /archive/operations ──
// 消息已入库后再发生"编辑/撤回"时调用：按 fingerprint 定位，更新主表当前态 +
// 追加一行 ArchivedMessageRevision（op+内容快照+时间点），全量留痕。
interface MessageOpIn {
  fingerprint: string;               // 定位已入库消息
  op: "edit" | "delete";             // 编辑 或 删除
  edited_body?: string;              // op=edit 时的新内容（更新 edited_body_enc + 存本次修订快照）
  at?: string;                       // 编辑/删除时间点；缺省取服务器时间
}

// ── 修订历史行：GET /archive/messages/:id/revisions ──
interface RevisionRow {
  revision: number;                  // 0=create，1,2,…=edit/delete
  op: "create" | "edit" | "delete";
  operator_user_id: string | null;   // 执行本次操作的客服 id
  content: string | null;            // 该时间点内容（原文仅 SENSITIVE_VIEW，否则脱敏/省略）
  occurred_at: string;               // 操作发生时间点
  captured_at: string;
}

// ── 列表行（脱敏视图）：GET /archive/messages ──
interface ArchivedMessageRow {
  id: string;
  operator_user_id: string | null;  // 当前操作客服 id（可按此筛选/展示）
  env_id: string | null;
  chat_type: ChatType;
  direction: MsgDir;
  type: MsgType;
  self_masked: string | null;        // 当前账户脱敏，如 "•••8829"
  peer_masked: string | null;        // 对方账户脱敏
  group_name: string | null;         // 群名（群聊）
  preview: string;                   // 正文截断预览（非完整原文）
  edited: boolean;
  edit_count: number;                // 编辑次数（= 修订历史条目数-1）
  deleted: boolean;                  // 是否被删除
  sent_at: string | null;
  captured_at: string;
}

// ── 详情：GET /archive/messages/:id ──
// body/edited_body/账户原文 仅在请求者具备 SENSITIVE_VIEW 能力时解密返回，并写审计；否则回脱敏视图。
interface ArchivedMessageDetail extends Omit<ArchivedMessageRow, "preview" | "self_masked" | "peer_masked"> {
  self_account: string | null;       // 号/id 原文（SENSITIVE_VIEW 才有）
  self_name: string | null;          // 用户名称原文（SENSITIVE_VIEW 才有）
  peer_account: string | null;       // 号/id 原文（SENSITIVE_VIEW 才有）
  peer_name: string | null;          // 发送方名称原文（SENSITIVE_VIEW 才有）
  body: string | null;               // 首版原文（SENSITIVE_VIEW 才有）
  edited_body: string | null;        // 最新编辑原文（SENSITIVE_VIEW 才有）
  edited_at: string | null;
  deleted_at: string | null;
  // 完整修订历史另取 GET /archive/messages/:id/revisions
}
```

> **附件（本次暂不实现，接口预留）**：图片/视频/文件走 §5 端点表的 `/archive/attachments`（multipart→MinIO 存 `storage_key`），入库时在消息上关联；本轮聊天记录接口先聚焦文本+账户+编辑/删除+时间等字段，附件待确认后再补。

---

## 6. #4 群聊创建/解散留痕（MVP9 群操作留痕，仅后端契约）

> **状态：待确认。** 保存群聊生命周期信息：**创建人、群聊标题、群聊 id、群聊人数、创建时间、修改时间、解散时间**（外加当前账户/环境、平台、状态）。
>
> 范围：本节只做 **群档案的建/改/解散留痕**（自闭环后端，可直接建表与单测）；群成员的增/删/禁言等**操作行为流水**、以及"建群/踢人"的实际执行属注入面（#4 全量），另走 PoC，本节不含。
> 复用能力：沿用 §1.1 的 `ARCHIVE_INGEST`（客户端上报）与 `ARCHIVE_READ`（后台查看），不新增能力。
> 隐私：群 id / 创建人（账户）敏感 → HMAC 去重 + 加密原文，列表脱敏，原文按 `SENSITIVE_VIEW`；群标题默认可显示（供识别）。

### 数据模型

```prisma
// 群聊档案（每群一行，按 group_ref 幂等 upsert）。记录创建人/标题/id/人数与创建·修改·解散时间。
// 主表存"当前态"；如需群标题/人数/成员变更的全量历史，见下方 ArchivedGroupEvent（可选，留痕用）。
model ArchivedGroup {
  id             String    @id @default(cuid())
  tenantId       String    @map("tenant_id")
  operatorUserId String?   @map("operator_user_id")   // ★ 最近上报/操作的客服 HX 用户 id（后端从鉴权 token 取，防伪造）
  envId          String?   @map("env_id")             // 记录该群的当前账户/会话环境
  platform       String    @default("whatsapp")

  // —— 群标识 ——
  groupRef       String    @map("group_ref")          // ★ HMAC(群聊 id)，去重/索引；不落原始 id 明文
  groupIdEnc     String?   @map("group_id_enc")       // ★ 群聊 id 原文（加密），SENSITIVE_VIEW 可解密
  titleEnc       String?   @map("title_enc")          // ★ 群聊标题（加密）

  // —— 创建人 ——
  creatorHash    String?   @map("creator_hash")       // ★ 创建人账户 HMAC
  creatorEnc     String?   @map("creator_enc")        // ★ 创建人账户号/id 原文（加密）
  creatorNameEnc String?   @map("creator_name_enc")   // ★ 创建人用户名称（加密，扩展用）

  // —— 统计与状态 ——
  memberCount    Int?      @map("member_count")       // ★ 群聊人数（最新值）
  status         String    @default("active")         // "active" | "dissolved"（是否已解散）

  // —— 时间 ——
  createdAtSrc   DateTime? @map("created_at_src")     // ★ 群创建时间（平台侧）
  updatedAtSrc   DateTime? @map("updated_at_src")     // ★ 群最近修改时间（标题/人数变化）
  dissolvedAt    DateTime? @map("dissolved_at")       // ★ 群解散时间
  capturedAt     DateTime  @default(now()) @map("captured_at") // 采集入库时间
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")

  @@unique([tenantId, groupRef], map: "uq_group_ref")   // 幂等键
  @@index([tenantId, status], map: "ix_group_status")    // 按活跃/已解散筛选
  @@index([tenantId, envId], map: "ix_group_env")        // 按当前账户聚合
  @@index([tenantId, operatorUserId], map: "ix_group_operator") // 按操作客服筛选
  @@map("archived_groups")
}

// 〔可选〕群生命周期事件流水：建/改标题/人数变化/解散各留一行，用于全量留痕与人数趋势。
// 若评审只需"当前态+三个时间点"，本表可暂不建；要"群人员统计导出/操作行为"时再启用。
model ArchivedGroupEvent {
  id          String   @id @default(cuid())
  tenantId    String   @map("tenant_id")
  groupId     String   @map("group_id")               // 归属 archived_groups.id
  event       String                                  // "created" | "title_changed" | "member_count_changed" | "dissolved"
  operatorUserId String? @map("operator_user_id")     // ★ 上报本事件的客服 HX 用户 id（后端从 token 取）
  titleEnc    String?  @map("title_enc")              // 该时间点标题（加密，若变化）
  memberCount Int?     @map("member_count")           // 该时间点人数（若变化）
  actorHash   String?  @map("actor_hash")             // 平台侧触发者账户 HMAC（若可得；与 operatorUserId 区分）
  occurredAt  DateTime @map("occurred_at")            // 事件发生时间点
  capturedAt  DateTime @default(now()) @map("captured_at")
  @@index([tenantId, groupId, occurredAt], map: "ix_group_event")
  @@map("archived_group_events")
}
```

### 端点

| 方法 | 路径 | 能力 | 审计动作 | 说明 |
|---|---|---|---|---|
| **POST** | **`/archive/groups`** | `ARCHIVE_INGEST` | `ARCHIVE_GROUP_UPSERTED` | **★ 保存群创建/更新信息**（按 `group_ref` 幂等 upsert；`event=created\|updated`） |
| POST | `/archive/groups/dissolve` | `ARCHIVE_INGEST` | `ARCHIVE_GROUP_DISSOLVED` | ★ 标记群解散（置 `status=dissolved` + `dissolved_at`） |
| GET | `/archive/groups` | `ARCHIVE_READ` | — | 群档案列表（脱敏，支持 状态·当前账户·时间 筛选，含人数） |
| GET | `/archive/groups/:id` | `ARCHIVE_READ` | `ARCHIVE_GROUP_VIEWED`（见原文时） | 详情（群 id/创建人原文按 `SENSITIVE_VIEW`） |

> 审计 metadata 仅用既有白名单键（`platform` / `account_env_id` / `action` / `status` 等）+ 群人数走 `counts`，**绝不写群标题/成员原文**。

### 关键 DTO

```ts
type GroupEvent = "created" | "updated" | "dissolved";

// ── 保存群创建/更新：POST /archive/groups ──
// 原始 id/账户传原文，后端负责 HMAC + 加密；标题加密存。幂等键 = group_ref(=HMAC(group_id))。
// operator_user_id 不在入参里：后端从鉴权 token（req.user.sub）写入，防伪造。
interface GroupArchiveIn {
  env_id?: string;                   // 该群所属当前账户/会话环境
  platform?: SourcePlatform;         // 默认 "whatsapp"
  group_id: string;                  // ★ 群聊 id 原文（后端 HMAC + 加密）
  title?: string;                    // ★ 群聊标题（后端加密存）
  creator?: string;                  // ★ 创建人账户号/id 原文（后端 HMAC + 加密）
  creator_name?: string;             // ★ 创建人用户名称（扩展用，后端加密）
  member_count?: number;             // ★ 群聊人数（最新）
  event: GroupEvent;                 // "created"=首次入库 | "updated"=标题/人数变化
  created_at?: string;               // ★ 群创建时间（ISO8601，平台侧）
  updated_at?: string;               // ★ 群最近修改时间
}

// ── 标记解散：POST /archive/groups/dissolve ──
interface GroupDissolveIn {
  group_id: string;                  // 定位群（后端转 group_ref）
  dissolved_at?: string;             // ★ 解散时间；缺省取服务器时间
}

// ── 列表行（脱敏）：GET /archive/groups ──
interface GroupRow {
  id: string;
  operator_user_id: string | null;  // 最近操作客服 id（可按此筛选/展示）
  env_id: string | null;
  title: string | null;             // 群标题（默认可显示，供识别）
  group_masked: string;             // 群 id 脱敏
  creator_masked: string | null;    // 创建人脱敏
  member_count: number | null;      // ★ 群聊人数
  status: "active" | "dissolved";   // ★ 是否已解散
  created_at_src: string | null;    // ★ 创建时间
  updated_at_src: string | null;    // ★ 修改时间
  dissolved_at: string | null;      // ★ 解散时间
  captured_at: string;
}

// ── 详情：GET /archive/groups/:id ──
// 群 id / 创建人 原文仅 SENSITIVE_VIEW 解密返回并写审计。
interface GroupDetail extends Omit<GroupRow, "group_masked" | "creator_masked"> {
  group_id: string | null;          // 原文（SENSITIVE_VIEW 才有）
  creator: string | null;           // 创建人号/id 原文（SENSITIVE_VIEW 才有）
  creator_name: string | null;      // 创建人名称原文（SENSITIVE_VIEW 才有）
}
```

**注入对接点（非本契约）**：客户端 DOM Adapter 侦测到"建群/改群名/人数变化/解散"后调对应端点上报；真正的建群/踢人/禁言执行属 #4 注入面，走 PoC。

---

## 7. #3 管理员接管（MVP8，仅后端契约）

> 已定方案：**客服设备经管理员扫码关联**（决议5：客服端出示登录二维码 → 管理员扫码 → 直接 bind，无待批态）；管理员通过接口置接管标识；前端拿到标识用遮罩限制操作。本节定"设备关联 + 接管状态"契约，遮罩为桌面端行为。

### 数据模型

```prisma
model Device {
  id            String   @id @default(cuid())
  tenantId      String   @map("tenant_id")
  userId        String   @map("user_id")               // 归属客服
  fingerprint   String                                  // 设备指纹（hash）
  name          String?
  platform      String?                                 // mac|win
  status        String   @default("bound")              // bound|revoked（扫码即绑定，无 pending）
  boundByUserId String?  @map("bound_by_user_id")       // 扫码的管理员
  boundAt       DateTime? @map("bound_at")
  lastSeenAt    DateTime? @map("last_seen_at")
  createdAt     DateTime @default(now()) @map("created_at")
  @@unique([tenantId, fingerprint], map: "uq_device_fp")
  @@index([tenantId, userId], map: "ix_device_user")
  @@map("devices")
}

model DeviceBindingToken {                              // 客服端生成的短时绑定令牌（二维码载荷）
  token       String   @id                              // 随机不可猜；进二维码
  tenantId    String   @map("tenant_id")
  userId      String   @map("user_id")                  // 出示二维码的客服
  fingerprint String                                    // 待绑设备指纹
  name        String?
  platform    String?
  expiresAt   DateTime @map("expires_at")               // 建议 2~5 分钟 TTL
  consumedAt  DateTime? @map("consumed_at")
  createdAt   DateTime @default(now()) @map("created_at")
  @@index([tenantId, expiresAt], map: "ix_bindtoken_exp")
  @@map("device_binding_tokens")
}

model TakeoverSession {
  id           String   @id @default(cuid())
  tenantId     String   @map("tenant_id")
  targetUserId String   @map("target_user_id")          // 被接管客服
  byUserId     String   @map("by_user_id")              // 管理员
  envId        String?  @map("env_id")
  status       String   @default("active")              // active|released
  reasonCode   String?  @map("reason_code")
  startedAt    DateTime @default(now()) @map("started_at")
  releasedAt   DateTime? @map("released_at")
  @@index([tenantId, targetUserId, status], map: "ix_takeover_target")
  @@map("takeover_sessions")
}
```

### 端点

| 方法 | 路径 | 能力 | 审计 | 说明 |
|---|---|---|---|---|
| POST | `/devices/binding-qr` | 自身 | — | 客服端生成绑定令牌 → 渲染二维码 |
| POST | `/devices/bind` | `DEVICE_BIND` | `DEVICE_BOUND` | **管理员扫码后**用令牌直接绑定设备 |
| GET | `/devices` | `DEVICE_READ` | — | 设备列表（`?user_id=`） |
| POST | `/devices/:id/revoke` | `DEVICE_BIND` | `DEVICE_REVOKED` | 吊销 |
| POST | `/takeover/start` | `TAKEOVER_CONTROL` | `TAKEOVER_STARTED` | 发起接管（需 `reason_code`） |
| POST | `/takeover/stop` | `TAKEOVER_CONTROL` | `TAKEOVER_STOPPED` | 解除接管 |
| GET | `/takeover/state` | `TAKEOVER_CONTROL` | — | 管理员查某客服接管态（`?target_user_id=`） |
| GET | `/takeover/state/me` | 自身 | — | **客户端轮询**：本账号是否被接管 |

### 关键 DTO

```ts
// ── 设备扫码绑定 ──
// 客服端 POST /devices/binding-qr 生成令牌并渲染二维码；管理员扫码取 token 后 POST /devices/bind 直接绑定。
interface BindingQrReq  {
  fingerprint: string;               // 本机设备指纹（后端 hash 存）
  name?: string;                     // 设备名（如 "张三-MacBook"）
  platform?: "mac" | "win";          // 设备系统
}
interface BindingQrRes  {
  token: string;                     // 短时绑定令牌（随机不可猜）
  qr_payload: string;                // 供客服端渲染二维码的载荷（含 token）
  expires_at: string;                // 令牌过期时间（建议 2~5 分钟）
}
interface DeviceBindReq {
  token: string;                     // 管理员扫码取到的绑定令牌
  reason_code?: string;              // 绑定理由（高危可选，写审计）
}

// ── 接管 ──
interface TakeoverStartReq {
  target_user_id: string;            // 被接管的客服 id
  env_id?: string;                   // 接管的具体会话环境（可选，缺省=该客服全部）
  reason_code: string;               // ★ 接管理由（必填，写审计）
}
interface MyTakeoverState {          // GET /takeover/state/me 与 WS takeover.changed 载荷
  taken_over: boolean;               // ★ 本账号当前是否被接管（true→前端遮罩锁操作）
  by_user_id: string | null;         // 接管者（管理员）id
  env_id: string | null;             // 被接管的会话环境
  since: string | null;              // 接管起始时间
}
```

**桌面端对接点（非本契约）**：`taken_over=true` → 前端遮罩层锁操作。决议1：**主链路走 WebSocket `takeover.changed` 推送（§8）**，`/takeover/state/me` 作断连/兜底轮询。

---

## 8. 实时通道（决议1：WebSocket 主链路 + 轮询兜底）

共享通道 `GET /realtime`（WS，Bearer 鉴权，握手后按 `tenant_id`/`user_id` 归属）。**在线态由 WS 连接维护**，供 §3 `skip_offline` 判定客服是否在岗。批次一事件（服务端 → 客户端）：

| 事件 | 载荷 | 去向 |
|---|---|---|
| `takeover.changed` | `MyTakeoverState` | 被接管客服端 → 立即遮罩/解除 |
| `assignment.assigned` | `{ customer_id }` | 被分配客服端 → 提示新客户 |

**轮询兜底**（WS 断连时）：`GET /takeover/state/me`（§7）。新客户分配的兜底可由客户端进入时拉取 `/customers?assigned_user_id=me&since=`。

> **在线态表 = 共享基础设施**：即 IM 契约里的 `user_presence`（模型 `UserPresence`），#5 `skip_offline` 与 #7 IM 共用一张表，由两者先落地者建。批次一先把 `/realtime` 通道、鉴权握手、`user_presence` 表建好。
> #7 内部 IM 的实时协议后续在同一 `/realtime` 通道扩展（`im.message` 等）。

---

## 9. 评审后落地顺序

1. 本文按 §0 决议定稿 → 生成 `packages/shared-types/src/contracts/{assignment,release,archive,group,takeover}.ts`（类型 + Zod）。
2. 从 Zod 生成 Prisma 模型 + 一版 migration（含 §1.1 能力、§1.2 setting key、各节审计动作码）。
3. 后端出路由桩（`requireAuth`+`requirePermission`+`writeAudit` 骨架）+ 单测（RBAC 矩阵、幂等、脱敏）。
4. 前端 `api` client + mock，admin 页与桌面端并行接。
5. 注入面（发文件/抓编辑删除/群/语音）另立 PoC 排期，不阻塞本批。
