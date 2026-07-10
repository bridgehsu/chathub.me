# 内部 IM · 前后端接口契约草案（#7 / MVP15）

> 版本：v0.1（**评审草案**，先定接口、确认后再写代码）
> 覆盖：内部员工即时通讯（1:1 私聊 + 群频道 + 历史 + 在线态），与 WhatsApp/Telegram **完全无关**，桌面端右侧菜单新入口、独立页面。
> 复用：通用约定（信封/分页/错误码/多租户/鉴权/审计）见 `API_CONTRACT_BATCH1_DRAFT.md` §1–§2；实时通道复用其 §8 的 `/realtime`（WS），本文只列 IM 增量。
> 事实源目标：`packages/shared-types/src/contracts/im.ts`（TS + Zod）→ 后端路由 + Prisma + 前端 client + mock。

---

## 0. 决议记录（Review Decisions · 已定稿）

1. **消息不加密存储** ✅ 正文明文落库（`body`/`edited_body`/修订 `body` 均明文）；**支持按内容全文检索历史**。注意：内部 IM 属员工间通讯，不视为客户 PII；仍限会话成员可见、走鉴权。
2. **附件本轮不做** ✅ 先纯文本；图片/文件走 MinIO（复用批次一决议2）留后续，`/im/attachments` 预留不实现。
3. **全量修订历史** ✅ 编辑/删除对齐聊天归档口径：保留 `ImMessageRevision`（每次操作留时间点快照，明文），删除=软删+留痕。
4. **在线态 + 未读数 + 已读位** ✅ v1 实现；**输入中(typing)** 作可选瞬时 WS 事件（不落库），且**后端可开关**（SystemSetting `im.typing_enabled`，默认关）。
5. **群频道权限** ✅ 会话内角色 `owner|admin|member`（建群人=owner，可加人/移人/改名/解散），不挂全局 RBAC；全员可用 IM（新增能力 `IM_ACCESS`）。
6. **发起范围** ✅ 同租户全体可对任意员工发起 1:1，建群成员限同租户；不按团队限制。

---

## 1. IM 专属约定（补充批次一 §1）

- 复用统一信封 `{ ok, data, error, reason_code, pagination }`、分页 `{ page, page_size, returned, filtered_total }`、多租户 `tenant_id` 作用域、`cuid`、ISO 时间、snake_case DTO。
- **鉴权**：全部端点需 `requireAuth`；能力校验 `requirePermission("IM_ACCESS")`；会话级操作再校验会话成员/角色（在 handler 内）。
- **实时**：复用 `GET /realtime`（批次一 §8）的同一条 WS，IM 事件走 `im.*`（见 §4）。发送走 REST（持久化+校验），服务端再经 WS 广播给会话成员。
- **红线**：审计只记会话生命周期与成员变更（metadata-only，**不记消息正文**）；不逐条消息写审计（量太大），发送量以计数体现。

### 1.1 新增能力（写入 `CAPABILITY_MATRIX`）

| Capability | Admin | Manager | Agent | 说明 |
|---|---|---|---|---|
| `IM_ACCESS` | ✅ | ✅ | ✅ | 使用内部 IM（收发、建会话）。会话内 owner/admin/member 权限在会话层判定，不在此。 |

### 1.2 新增审计动作（`AUDIT_ACTION_TYPES`，UPPER_SNAKE）

`IM_CONVERSATION_CREATED`、`IM_MEMBER_ADDED`、`IM_MEMBER_REMOVED`、`IM_CONVERSATION_RENAMED`、`IM_CONVERSATION_DISSOLVED`。
（消息收发/编辑/删除不逐条审计；如需，走 metadata-only 计数。）

### 1.3 新增 `SystemSetting` key（决议4）

| key | value（JSON） | 说明 |
|---|---|---|
| `im.typing_enabled` | `{ enabled: boolean }` | **输入中(typing)功能开关**，默认 `false`。关时后端不广播 `im.typing`、忽略客户端 typing 上行；前端据此隐藏"对方正在输入"。读走 `GET /settings`，改走 `SETTINGS_UPDATE`。 |

### 1.4 数据库（PostgreSQL）

通用 PG 约定见 `API_CONTRACT_BATCH1_DRAFT.md` §1.3（timestamptz / provider / 迁移）。IM 专属：

- **全文检索**（决议1 消息明文的目的）：给 `im_messages.body` 建 PG 全文索引——中文子串搜索用 `pg_trgm` 的 GIN 索引，或分词场景用 `tsvector` + GIN。历史检索端点 `GET /im/conversations/:id/messages?q=` 走此索引。
- **软删/撤回**：`deleted=true` 的消息 `body` 仍保留（留痕），但检索/展示需按 `deleted` 过滤。

---

## 2. 数据模型（Prisma 概要）

```prisma
// 会话：1:1 私聊 或 群频道。私聊按成员对去重（pairKey）。
model ImConversation {
  id          String    @id @default(cuid())
  tenantId    String    @map("tenant_id")
  type        String                                 // "direct"（1:1） | "group"（群频道）
  title       String?                                // 群名（明文，仅 group；决议1 不加密）
  pairKey     String?   @map("pair_key")             // direct 专用：HMAC(sorted(userA,userB))，用于 1:1 去重
  createdBy   String    @map("created_by")           // 建会话人 userId
  status      String    @default("active")           // active | dissolved（群解散）
  lastMsgAt   DateTime? @map("last_msg_at")          // 最近一条消息时间（列表排序用）
  createdAt   DateTime  @default(now()) @map("created_at")
  updatedAt   DateTime  @updatedAt @map("updated_at")
  @@unique([tenantId, pairKey], map: "uq_im_pair")   // 1:1 去重（group 的 pairKey 为 null 不受约束）
  @@index([tenantId, type, lastMsgAt], map: "ix_im_conv_list")
  @@map("im_conversations")
}

// 成员关系：谁在会话里、会话内角色、已读位、免打扰。
model ImMembership {
  id                String   @id @default(cuid())
  tenantId          String   @map("tenant_id")
  conversationId    String   @map("conversation_id")
  userId            String   @map("user_id")
  role              String   @default("member")      // owner | admin | member（会话内角色）
  lastReadMessageId String?  @map("last_read_message_id") // 已读到的消息 id（算未读数用）
  muted             Boolean  @default(false)         // 免打扰
  joinedAt          DateTime @default(now()) @map("joined_at")
  leftAt            DateTime? @map("left_at")        // 退出/被移除时间（软退，留痕）
  @@unique([conversationId, userId], map: "uq_im_member")
  @@index([tenantId, userId], map: "ix_im_member_user")
  @@map("im_memberships")
}

// 消息：正文明文存储（决议1，支持全文检索）。软删留痕；编辑保留最新，全量历史见 ImMessageRevision。
model ImMessage {
  id             String    @id @default(cuid())
  tenantId       String    @map("tenant_id")
  conversationId String    @map("conversation_id")
  senderId       String    @map("sender_id")
  clientMsgId    String?   @map("client_msg_id")     // 客户端幂等 id（重发去重）
  type           String    @default("text")          // text | image | file | system
  body           String?                             // 正文（明文）；system 类可为结构化 JSON
  editedBody     String?   @map("edited_body")        // 最新编辑内容（明文）
  edited         Boolean   @default(false)
  deleted        Boolean   @default(false)            // 撤回/删除（软删，正文保留供留痕）
  createdAt      DateTime  @default(now()) @map("created_at") // 发送时间
  editedAt       DateTime? @map("edited_at")
  deletedAt      DateTime? @map("deleted_at")
  @@unique([conversationId, clientMsgId], map: "uq_im_msg_client") // 幂等
  @@index([conversationId, createdAt], map: "ix_im_msg_conv_time")  // 历史翻页
  @@map("im_messages")
}

// 消息编辑/删除全量修订快照（决议3）。每次操作各一行，明文，永不改写/删除。
model ImMessageRevision {
  id         String   @id @default(cuid())
  tenantId   String   @map("tenant_id")
  messageId  String   @map("message_id")
  revision   Int                                     // 0=create，1,2…=edit/delete
  op         String                                  // create | edit | delete
  body       String?                                 // 该时间点内容快照（明文）；delete 留删除前内容
  occurredAt DateTime @map("occurred_at")            // 操作发生时间点
  @@unique([messageId, revision], map: "uq_im_msg_rev")
  @@map("im_message_revisions")
}

// 在线态（★共享基础设施）：WS 连接维护；断连落 lastSeenAt。既供本 IM 展示"最后在线"，
// 也供批次一 §5 `skip_offline` 判定客服是否在岗——两处共用这一张表，由 #5/#7 先落地者建。
model UserPresence {
  userId     String   @id @map("user_id")
  tenantId   String   @map("tenant_id")
  status     String   @default("offline")            // online | offline
  lastSeenAt DateTime @updatedAt @map("last_seen_at")
  @@index([tenantId, status], map: "ix_presence")
  @@map("user_presence")
}
```

---

## 3. REST 端点

所有端点 `requireAuth + requirePermission("IM_ACCESS")`，并在 handler 内校验"是否会话成员/所需会话角色"。

### 3.1 会话

| 方法 | 路径 | 会话角色 | 审计 | 说明 |
|---|---|---|---|---|
| GET | `/im/conversations` | 成员 | — | 我的会话列表（含最后一条消息摘要 + 未读数） |
| POST | `/im/conversations` | — | `IM_CONVERSATION_CREATED` | 建 1:1（去重）或群（标题+成员） |
| GET | `/im/conversations/:id` | 成员 | — | 会话详情 + 成员列表 |
| PATCH | `/im/conversations/:id` | owner/admin | `IM_CONVERSATION_RENAMED` | 改群名等 |
| POST | `/im/conversations/:id/members` | owner/admin | `IM_MEMBER_ADDED` | 加成员（群） |
| DELETE | `/im/conversations/:id/members/:userId` | owner/admin / 本人 | `IM_MEMBER_REMOVED` | 移成员 / 自己退群 |
| POST | `/im/conversations/:id/dissolve` | owner | `IM_CONVERSATION_DISSOLVED` | 解散群 |
| POST | `/im/conversations/:id/read` | 成员 | — | 标记已读到某消息（更新 last_read + 清未读） |

### 3.2 消息

| 方法 | 路径 | 会话角色 | 说明 |
|---|---|---|---|
| GET | `/im/conversations/:id/messages` | 成员 | 历史（游标翻页 `?before=<msgId>&limit=`，倒序）；`?q=` 全文检索（PG 索引，见 §1.4） |
| POST | `/im/conversations/:id/messages` | 成员 | 发消息（幂等 `client_msg_id`）→ 持久化 + WS 广播 |
| PATCH | `/im/messages/:id` | 发送者本人 | 编辑（追加 `ImMessageRevision` 修订快照） |
| DELETE | `/im/messages/:id` | 发送者本人 / owner/admin | 撤回/删除（软删+留痕） |

### 3.3 目录与在线态

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/im/users` | 可聊的同租户员工目录（脱敏：用户名+角色+在线态，无敏感字段） |
| GET | `/im/presence` | 批量在线态 `?user_ids=`（也可只走 WS 事件，见 §4） |

> 附件（§0-2 若本轮做）：`POST /im/attachments`（multipart→MinIO，返回 `storage_key`），消息 `type=image|file` 引用之。本轮建议不做。

---

## 4. 实时事件（复用批次一 §8 的 `/realtime` WS）

握手后按 `tenant_id`/`user_id` 归属，服务端只向"会话成员"投递。事件（服务端 → 客户端）：

| 事件 | 载荷 | 说明 |
|---|---|---|
| `im.message` | `ImMessageRow` | 新消息 |
| `im.message_edited` | `ImMessageRow` | 消息被编辑 |
| `im.message_deleted` | `{ conversation_id, message_id }` | 消息被撤回/删除 |
| `im.read` | `{ conversation_id, user_id, last_read_message_id }` | 对方已读位更新 |
| `im.typing` | `{ conversation_id, user_id }` | 输入中（瞬时，不落库）；**仅当 `im.typing_enabled=true` 才广播**（决议4） |
| `im.presence` | `{ user_id, status }` | 上线/离线 |
| `im.conversation_updated` | `ImConversationRow` | 群名/成员变更 |

> 输入中：客户端上行可用 WS 轻量帧或 `POST /im/conversations/:id/typing`；**整套 typing 受 `im.typing_enabled` 开关控制**（决议4，默认关，关时后端直接忽略上行、不广播）。

---

## 5. 关键 DTO

```ts
type ImConvType = "direct" | "group";
type ImMsgType  = "text" | "image" | "file" | "system";
type ImRole     = "owner" | "admin" | "member";

// ── 建会话：POST /im/conversations ──
interface CreateConversationReq {
  type: ImConvType;                  // direct 或 group
  peer_user_id?: string;             // type=direct 时必填：对方员工 id（后端按 pairKey 去重，已存在则返回原会话）
  title?: string;                    // type=group 时群名（明文存）
  member_ids?: string[];             // type=group 初始成员（建群人自动为 owner）
}

// ── 会话列表行：GET /im/conversations ──
interface ImConversationRow {
  id: string;
  type: ImConvType;
  title: string | null;              // 群名；direct 由前端用对方名称展示
  peer: { user_id: string; username: string; online: boolean } | null; // direct 的对方摘要
  member_count: number;              // 群人数
  last_message: { preview: string; sender_id: string; created_at: string } | null; // 最后一条摘要
  unread_count: number;              // 我的未读数
  muted: boolean;
  status: "active" | "dissolved";
  last_msg_at: string | null;
}

// ── 发消息：POST /im/conversations/:id/messages ──
interface SendMessageReq {
  client_msg_id: string;             // ★ 客户端生成，幂等去重（断网重发不重复）
  type?: ImMsgType;                  // 默认 text
  body: string;                      // 正文（明文存，决议1）
  attachment?: { storage_key: string; kind: string; mime_type?: string; size_bytes?: number }; // 附件（本轮不做，预留）
}

// ── 消息行：GET messages / WS im.message ──
interface ImMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  type: ImMsgType;
  body: string | null;               // 正文（成员可见；deleted=true 时为 null）
  edited: boolean;
  deleted: boolean;                  // 是否已撤回/删除
  created_at: string;
  edited_at: string | null;
}

// ── 成员：GET /im/conversations/:id ──
interface ImMemberRow {
  user_id: string;
  username: string;
  role: ImRole;                      // 会话内角色
  online: boolean;
  last_read_message_id: string | null;
  joined_at: string;
}

// ── 已读回执：POST /im/conversations/:id/read ──
interface MarkReadReq { last_read_message_id: string; } // 标记已读到此消息
```

---

## 6. 评审后落地顺序

1. 按 §0 决议定稿 → 生成 `packages/shared-types/src/contracts/im.ts`（类型 + Zod）。
2. Prisma 模型 + migration（会话/成员/消息/在线态；修订表按 §0-3 决定是否含）+ 能力 `IM_ACCESS` + 审计动作码。
3. 后端：REST 路由（会话/消息/成员/目录）+ `/realtime` 的 `im.*` 广播 + 单测（幂等发送、未读数、会话角色鉴权、软删留痕）。
4. 前端：桌面端右侧新入口 + 独立 IM 页（会话列表 / 消息流 / 输入 / 在线态），接 WS。
5. 本轮纳入：全量修订历史（决议3）、在线态+未读数+已读位、typing 开关（决议4）；**不纳入**：附件（决议2，预留）。

> 说明：内部 IM **不碰 WhatsApp**，是全栈全新但自主可控模块，风险最低；适合与 WhatsApp 相关项并行开发、作稳定产出兜底。
