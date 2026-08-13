import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import {
  mirrorImGroupDissolve,
  mirrorImGroupUpsert,
  mirrorImMessageCreate,
  mirrorImMessageDelete,
  mirrorImMessageEdit,
  safeMirror
} from "../archive/im-mirror.js";
import * as hub from "./hub.js";

/*
 * MVP15 内部 IM（REST 核心）。消息明文存、修订历史、附件走 MinIO（/im/attachments + message.storage_key）。
 * 会话内角色 owner/admin/member、同租户全体可聊。实时 /realtime WS。
 * 能力：requirePermission("IM_ACCESS")；会话级权限（成员/角色）在 handler 内判定。
 */

const CONV_TYPES = ["direct", "group"] as const;
const MSG_TYPES = ["text", "image", "video", "file", "system"] as const;
const ATTACH_KINDS = ["image", "video", "file"] as const;

const createConvSchema = z
  .object({
    type: z.enum(CONV_TYPES),
    peer_user_id: z.string().min(1).max(64).optional(), // direct 必填
    title: z.string().min(1).max(20).optional(), // group 群名（最多 20 字）
    member_ids: z.array(z.string().min(1).max(64)).max(256).optional()
  })
  .strict();
const sendMsgSchema = z
  .object({
    client_msg_id: z.string().min(1).max(128),
    type: z.enum(MSG_TYPES).optional(),
    body: z.string().max(8192).optional(),
    attachment: z
      .object({
        storage_key: z.string().min(1).max(512),
        kind: z.enum(ATTACH_KINDS),
        mime_type: z.string().max(128).optional(),
        size_bytes: z.number().int().positive().max(200 * 1024 * 1024).optional(),
        file_name: z.string().max(255).optional()
      })
      .strict()
      .optional()
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.attachment) {
      if (d.type && d.type !== d.attachment.kind) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "type_kind_mismatch", path: ["type"] });
      }
      return;
    }
    if (!(d.body && d.body.trim())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "body_required", path: ["body"] });
    }
  });
const editMsgSchema = z.object({ body: z.string().min(1).max(8192) }).strict();
const addMembersSchema = z.object({ user_ids: z.array(z.string().min(1).max(64)).min(1).max(256) }).strict();
const renameSchema = z.object({ title: z.string().min(1).max(20) }).strict();
const markReadSchema = z.object({ last_read_message_id: z.string().min(1).max(64) }).strict();
const setMemberRoleSchema = z.object({ role: z.enum(["admin", "member"]) }).strict();
const transferOwnerSchema = z.object({ user_id: z.string().min(1).max(64) }).strict();

/** 1:1 去重键：HMAC(sorted(a,b))。 */
function pairKeyOf(a: string, b: string): string {
  return hashForLookup([a, b].sort().join(":"));
}

const bad = (reply: import("fastify").FastifyReply, req: import("fastify").FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });

export async function imRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();
  const guard = { preHandler: [requireAuth, requirePermission("IM_ACCESS")] };

  /** 取活跃成员关系（未退出）。 */
  async function membership(conversationId: string, userId: string) {
    const m = await prisma.imMembership.findUnique({
      where: { conversationId_userId: { conversationId, userId } }
    });
    return m && !m.leftAt ? m : null;
  }

  /** 会话在本租户内且存在。 */
  async function conversationOf(id: string, tenantId: string) {
    const c = await prisma.imConversation.findFirst({ where: { id, tenantId } });
    return c ?? null;
  }

  /** 会话的活跃成员 userId 列表（未退出）。 */
  async function activeMemberIds(conversationId: string): Promise<string[]> {
    const rows = await prisma.imMembership.findMany({
      where: { conversationId, leftAt: null },
      select: { userId: true }
    });
    return rows.map((m) => m.userId);
  }

  /** 向会话成员广播 im.conversation_updated（群名/成员/状态变更）。 */
  async function emitConvUpdated(conversationId: string): Promise<void> {
    const conv = await prisma.imConversation.findUnique({ where: { id: conversationId } });
    if (!conv) return;
    const ids = await activeMemberIds(conversationId);
    hub.sendToUsers(ids, "im.conversation_updated", {
      id: conv.id, type: conv.type, title: conv.title, status: conv.status, member_count: ids.length
    });
  }

  async function unreadCount(conversationId: string, userId: string, lastReadMessageId: string | null): Promise<number> {
    let since: Date | null = null;
    if (lastReadMessageId) {
      const m = await prisma.imMessage.findUnique({ where: { id: lastReadMessageId }, select: { createdAt: true } });
      since = m?.createdAt ?? null;
    }
    return prisma.imMessage.count({
      where: {
        conversationId,
        senderId: { not: userId },
        deleted: false,
        ...(since ? { createdAt: { gt: since } } : {})
      }
    });
  }

  function messagePreview(last: {
    deleted: boolean; type: string; body: string | null; editedBody: string | null; edited: boolean; fileName: string | null;
  }): string {
    if (last.deleted) return "";
    if (last.type === "image") return "[图片]";
    if (last.type === "video") return "[视频]";
    if (last.type === "file") return `[文件] ${last.fileName ?? ""}`.trim();
    return ((last.edited ? last.editedBody : last.body) ?? "").slice(0, 64);
  }

  function messageRow(m: {
    id: string; conversationId: string; senderId: string; type: string;
    body: string | null; editedBody: string | null; edited: boolean; deleted: boolean;
    storageKey?: string | null; fileName?: string | null; mimeType?: string | null; fileSize?: number | null;
    createdAt: Date; editedAt: Date | null;
  }) {
    const hasAttach = !m.deleted && !!m.storageKey && ["image", "video", "file"].includes(m.type);
    return {
      id: m.id,
      conversation_id: m.conversationId,
      sender_id: m.senderId,
      type: m.type,
      body: m.deleted ? null : m.edited ? m.editedBody : m.body,
      edited: m.edited,
      deleted: m.deleted,
      created_at: m.createdAt.toISOString(),
      edited_at: m.editedAt ? m.editedAt.toISOString() : null,
      attachment: hasAttach
        ? {
            storage_key: m.storageKey!,
            kind: m.type as "image" | "video" | "file",
            mime_type: m.mimeType ?? null,
            size_bytes: m.fileSize ?? null,
            file_name: m.fileName ?? null
          }
        : null
    };
  }

  // ─────────────────────── 会话 ───────────────────────

  // 我的会话列表（含最后一条摘要 + 未读数）
  app.get("/im/conversations", guard, async (req, reply) => {
    const u = req.user!;
    const mine = await prisma.imMembership.findMany({
      where: { tenantId: u.tenant_id, userId: u.sub, leftAt: null },
      select: { conversationId: true, lastReadMessageId: true, muted: true }
    });
    const convs = await prisma.imConversation.findMany({
      where: { id: { in: mine.map((m) => m.conversationId) } },
      orderBy: [{ lastMsgAt: "desc" }, { createdAt: "desc" }]
    });
    const byId = new Map(mine.map((m) => [m.conversationId, m]));
    const rows = [];
    for (const c of convs) {
      const mem = byId.get(c.id)!;
      const last = await prisma.imMessage.findFirst({
        where: { conversationId: c.id },
        orderBy: { createdAt: "desc" }
      });
      const memberCount = await prisma.imMembership.count({ where: { conversationId: c.id, leftAt: null } });
      let peer: { user_id: string; username: string } | null = null;
      if (c.type === "direct") {
        const other = await prisma.imMembership.findFirst({
          where: { conversationId: c.id, userId: { not: u.sub } },
          select: { userId: true }
        });
        if (other) {
          const pu = await prisma.user.findUnique({ where: { id: other.userId }, select: { id: true, username: true } });
          if (pu) peer = { user_id: pu.id, username: pu.username };
        }
      }
      rows.push({
        id: c.id,
        type: c.type,
        title: c.title,
        peer,
        member_count: memberCount,
        last_message: last
          ? {
              preview: messagePreview(last),
              sender_id: last.senderId,
              created_at: last.createdAt.toISOString()
            }
          : null,
        unread_count: await unreadCount(c.id, u.sub, mem.lastReadMessageId),
        muted: mem.muted,
        status: c.status,
        last_msg_at: c.lastMsgAt ? c.lastMsgAt.toISOString() : null
      });
    }
    return reply.send({ ok: true, data: rows });
  });

  // 建会话：direct（去重）或 group
  app.post("/im/conversations", guard, async (req, reply) => {
    const parsed = createConvSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;

    if (d.type === "direct") {
      if (!d.peer_user_id || d.peer_user_id === u.sub) return bad(reply, req);
      const peer = await prisma.user.findFirst({ where: { id: d.peer_user_id, tenantId: u.tenant_id } });
      if (!peer) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const pk = pairKeyOf(u.sub, d.peer_user_id);
      const existing = await prisma.imConversation.findUnique({
        where: { tenantId_pairKey: { tenantId: u.tenant_id, pairKey: pk } }
      });
      if (existing) return reply.send({ ok: true, data: { id: existing.id, type: existing.type, existed: true } });
      const conv = await prisma.$transaction(async (tx) => {
        const c = await tx.imConversation.create({
          data: { tenantId: u.tenant_id, type: "direct", pairKey: pk, createdBy: u.sub, status: "active" }
        });
        await tx.imMembership.createMany({
          data: [
            { tenantId: u.tenant_id, conversationId: c.id, userId: u.sub, role: "member" },
            { tenantId: u.tenant_id, conversationId: c.id, userId: d.peer_user_id!, role: "member" }
          ]
        });
        return c;
      });
      await emitConvUpdated(conv.id);
      return reply.status(201).send({ ok: true, data: { id: conv.id, type: "direct", existed: false } });
    }

    // group
    const memberIds = Array.from(new Set([...(d.member_ids ?? []), u.sub]));
    const validCount = await prisma.user.count({ where: { id: { in: memberIds }, tenantId: u.tenant_id } });
    if (validCount !== memberIds.length) return bad(reply, req);
    const conv = await prisma.$transaction(async (tx) => {
      const c = await tx.imConversation.create({
        data: { tenantId: u.tenant_id, type: "group", title: d.title ?? null, createdBy: u.sub, status: "active" }
      });
      await tx.imMembership.createMany({
        data: memberIds.map((id) => ({
          tenantId: u.tenant_id,
          conversationId: c.id,
          userId: id,
          role: id === u.sub ? "owner" : "member"
        }))
      });
      return c;
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "IM_CONVERSATION_CREATED", resourceType: "im_conversation", resourceId: conv.id,
      metadata: { success: true, action: "create_group", counts: { members: memberIds.length } },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    safeMirror(() =>
      mirrorImGroupUpsert({
        tenantId: u.tenant_id,
        operatorUserId: u.sub,
        groupId: conv.id,
        title: d.title ?? null,
        creatorId: u.sub,
        memberCount: memberIds.length,
        event: "created"
      })
    );
    await emitConvUpdated(conv.id);
    return reply.status(201).send({ ok: true, data: { id: conv.id, type: "group", existed: false } });
  });

  // 会话详情 + 成员
  app.get<{ Params: { id: string } }>("/im/conversations/:id", guard, async (req, reply) => {
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (!(await membership(conv.id, u.sub))) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const members = await prisma.imMembership.findMany({ where: { conversationId: conv.id, leftAt: null } });
    const users = await prisma.user.findMany({
      where: { id: { in: members.map((m) => m.userId) } },
      select: { id: true, username: true }
    });
    const uname = new Map(users.map((x) => [x.id, x.username]));
    return reply.send({
      ok: true,
      data: {
        id: conv.id, type: conv.type, title: conv.title, status: conv.status,
        created_by: conv.createdBy,
        members: members.map((m) => ({
          user_id: m.userId, username: uname.get(m.userId) ?? null, role: m.role,
          last_read_message_id: m.lastReadMessageId, joined_at: m.joinedAt.toISOString()
        }))
      }
    });
  });

  // 改群名（owner/admin）
  app.patch<{ Params: { id: string } }>("/im/conversations/:id", guard, async (req, reply) => {
    const parsed = renameSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv || conv.type !== "group") return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const mem = await membership(conv.id, u.sub);
    if (!mem || !["owner", "admin"].includes(mem.role))
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    await prisma.imConversation.update({ where: { id: conv.id }, data: { title: parsed.data.title } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "IM_CONVERSATION_RENAMED", resourceType: "im_conversation", resourceId: conv.id,
      metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    const memberCount = (await activeMemberIds(conv.id)).length;
    safeMirror(() =>
      mirrorImGroupUpsert({
        tenantId: u.tenant_id,
        operatorUserId: u.sub,
        groupId: conv.id,
        title: parsed.data.title,
        creatorId: conv.createdBy,
        memberCount,
        event: "updated"
      })
    );
    await emitConvUpdated(conv.id);
    return reply.send({ ok: true, data: { id: conv.id, title: parsed.data.title } });
  });

  // 加成员（owner/admin，仅 group）
  app.post<{ Params: { id: string } }>("/im/conversations/:id/members", guard, async (req, reply) => {
    const parsed = addMembersSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv || conv.type !== "group") return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const mem = await membership(conv.id, u.sub);
    if (!mem || !["owner", "admin"].includes(mem.role))
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const ids = parsed.data.user_ids;
    const validCount = await prisma.user.count({ where: { id: { in: ids }, tenantId: u.tenant_id } });
    if (validCount !== ids.length) return bad(reply, req);
    let added = 0;
    for (const id of ids) {
      const existing = await prisma.imMembership.findUnique({
        where: { conversationId_userId: { conversationId: conv.id, userId: id } }
      });
      if (existing) {
        if (existing.leftAt) {
          await prisma.imMembership.update({ where: { id: existing.id }, data: { leftAt: null, role: "member" } });
          added++;
        }
      } else {
        await prisma.imMembership.create({ data: { tenantId: u.tenant_id, conversationId: conv.id, userId: id, role: "member" } });
        added++;
      }
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "IM_MEMBER_ADDED", resourceType: "im_conversation", resourceId: conv.id,
      metadata: { success: true, counts: { added } }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    if (added > 0) {
      const memberCount = (await activeMemberIds(conv.id)).length;
      safeMirror(() =>
        mirrorImGroupUpsert({
          tenantId: u.tenant_id,
          operatorUserId: u.sub,
          groupId: conv.id,
          title: conv.title,
          creatorId: conv.createdBy,
          memberCount,
          event: "updated"
        })
      );
    }
    await emitConvUpdated(conv.id);
    return reply.send({ ok: true, data: { added } });
  });

  // 移成员 / 自己退群
  // 规则：群主不能退群（只能解散或先转让）；管理员可移普通成员，不能移群主/其他管理员；不能移出群主。
  app.delete<{ Params: { id: string; userId: string } }>("/im/conversations/:id/members/:userId", guard, async (req, reply) => {
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const mem = await membership(conv.id, u.sub);
    if (!mem) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const target = req.params.userId;
    const isSelf = target === u.sub;
    if (isSelf && mem.role === "owner") {
      return reply.status(409).send({ ok: false, error: "conflict", reason_code: "OWNER_CANNOT_LEAVE", reqId: req.id });
    }
    if (!isSelf && !["owner", "admin"].includes(mem.role))
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const tm = await membership(conv.id, target);
    if (!tm) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (!isSelf) {
      if (tm.role === "owner") return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
      if (mem.role === "admin" && tm.role !== "member")
        return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
    await prisma.imMembership.update({ where: { id: tm.id }, data: { leftAt: new Date() } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "IM_MEMBER_REMOVED", resourceType: "im_conversation", resourceId: conv.id,
      metadata: { success: true, action: isSelf ? "leave" : "remove" }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    if (conv.type === "group") {
      const memberCount = (await activeMemberIds(conv.id)).length;
      safeMirror(() =>
        mirrorImGroupUpsert({
          tenantId: u.tenant_id,
          operatorUserId: u.sub,
          groupId: conv.id,
          title: conv.title,
          creatorId: conv.createdBy,
          memberCount,
          event: "updated"
        })
      );
    }
    await emitConvUpdated(conv.id);
    hub.sendToUsers([target], "im.conversation_updated", { id: conv.id, type: conv.type, title: conv.title, status: conv.status, removed: true });
    return reply.send({ ok: true, data: { removed: target } });
  });

  // 设置/取消管理员（仅群主；目标不能是群主本人）
  app.patch<{ Params: { id: string; userId: string } }>(
    "/im/conversations/:id/members/:userId",
    guard,
    async (req, reply) => {
      const parsed = setMemberRoleSchema.safeParse(req.body);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const conv = await conversationOf(req.params.id, u.tenant_id);
      if (!conv || conv.type !== "group" || conv.status !== "active")
        return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const mem = await membership(conv.id, u.sub);
      if (!mem || mem.role !== "owner") return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
      const targetId = req.params.userId;
      if (targetId === u.sub) return bad(reply, req);
      const tm = await membership(conv.id, targetId);
      if (!tm) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      if (tm.role === "owner") return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
      if (tm.role === parsed.data.role) {
        return reply.send({ ok: true, data: { user_id: targetId, role: tm.role } });
      }
      await prisma.imMembership.update({ where: { id: tm.id }, data: { role: parsed.data.role } });
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role,
        actionType: "IM_MEMBER_ROLE_CHANGED", resourceType: "im_conversation", resourceId: conv.id,
        metadata: { success: true, target_user_id: targetId, role: parsed.data.role },
        ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      await emitConvUpdated(conv.id);
      return reply.send({ ok: true, data: { user_id: targetId, role: parsed.data.role } });
    }
  );

  // 转让群主（仅群主；只能转让给当前管理员；原群主降为管理员）
  app.post<{ Params: { id: string } }>("/im/conversations/:id/transfer", guard, async (req, reply) => {
    const parsed = transferOwnerSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv || conv.type !== "group" || conv.status !== "active")
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const mem = await membership(conv.id, u.sub);
    if (!mem || mem.role !== "owner") return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const targetId = parsed.data.user_id;
    if (targetId === u.sub) return bad(reply, req);
    const tm = await membership(conv.id, targetId);
    if (!tm || tm.role !== "admin") {
      return reply.status(409).send({ ok: false, error: "conflict", reason_code: "TRANSFER_REQUIRES_ADMIN", reqId: req.id });
    }
    await prisma.$transaction(async (tx) => {
      await tx.imMembership.update({ where: { id: tm.id }, data: { role: "owner" } });
      await tx.imMembership.update({ where: { id: mem.id }, data: { role: "admin" } });
      await tx.imConversation.update({ where: { id: conv.id }, data: { createdBy: targetId } });
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "IM_OWNERSHIP_TRANSFERRED", resourceType: "im_conversation", resourceId: conv.id,
      metadata: { success: true, to_user_id: targetId },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    await emitConvUpdated(conv.id);
    return reply.send({ ok: true, data: { id: conv.id, owner_user_id: targetId } });
  });

  // 解散群（仅群主；管理员不可解散）
  app.post<{ Params: { id: string } }>("/im/conversations/:id/dissolve", guard, async (req, reply) => {
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv || conv.type !== "group") return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const mem = await membership(conv.id, u.sub);
    if (!mem || mem.role !== "owner") return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    await prisma.imConversation.update({ where: { id: conv.id }, data: { status: "dissolved" } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "IM_CONVERSATION_DISSOLVED", resourceType: "im_conversation", resourceId: conv.id,
      metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    safeMirror(() =>
      mirrorImGroupDissolve({
        tenantId: u.tenant_id,
        operatorUserId: u.sub,
        groupId: conv.id
      })
    );
    await emitConvUpdated(conv.id);
    return reply.send({ ok: true, data: { id: conv.id, status: "dissolved" } });
  });

  // 标记已读
  app.post<{ Params: { id: string } }>("/im/conversations/:id/read", guard, async (req, reply) => {
    const parsed = markReadSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const mem = await membership(req.params.id, u.sub);
    if (!mem) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const msg = await prisma.imMessage.findFirst({ where: { id: parsed.data.last_read_message_id, conversationId: req.params.id } });
    if (!msg) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.imMembership.update({ where: { id: mem.id }, data: { lastReadMessageId: msg.id } });
    hub.sendToUsers(await activeMemberIds(req.params.id), "im.read", {
      conversation_id: req.params.id, user_id: u.sub, last_read_message_id: msg.id
    });
    return reply.send({ ok: true, data: { last_read_message_id: msg.id } });
  });

  // ─────────────────────── 消息 ───────────────────────

  // 历史（游标翻页 + 可选全文检索）
  app.get<{ Params: { id: string }; Querystring: { before?: string; limit?: string; q?: string } }>(
    "/im/conversations/:id/messages",
    guard,
    async (req, reply) => {
      const u = req.user!;
      if (!(await membership(req.params.id, u.sub))) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
      const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
      let beforeDate: Date | undefined;
      if (req.query.before) {
        const b = await prisma.imMessage.findUnique({ where: { id: req.query.before }, select: { createdAt: true } });
        beforeDate = b?.createdAt;
      }
      const q = req.query.q?.trim();
      const rows = await prisma.imMessage.findMany({
        where: {
          conversationId: req.params.id,
          ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
          ...(q
            ? {
                deleted: false,
                OR: [{ body: { contains: q } }, { editedBody: { contains: q } }]
              }
            : {})
        },
        orderBy: { createdAt: "desc" },
        take: limit
      });
      return reply.send({ ok: true, data: rows.map(messageRow) });
    }
  );

  // 发消息（幂等 client_msg_id）→ 持久化 + 写 revision 0；附件须先 POST /im/attachments
  app.post<{ Params: { id: string } }>("/im/conversations/:id/messages", guard, async (req, reply) => {
    const parsed = sendMsgSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const conv = await conversationOf(req.params.id, u.tenant_id);
    if (!conv) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (conv.status === "dissolved") return reply.status(409).send({ ok: false, error: "conflict", reqId: req.id });
    if (!(await membership(conv.id, u.sub))) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const d = parsed.data;
    const att = d.attachment;
    if (att) {
      const prefix = `im/${u.tenant_id}/`;
      if (!att.storage_key.startsWith(prefix)) return bad(reply, req);
    }
    const msgType = att ? att.kind : (d.type ?? "text");
    const bodyText = (d.body?.trim() || (att ? att.file_name || `[${att.kind}]` : "")) || null;
    if (!bodyText && !att) return bad(reply, req);

    const dup = await prisma.imMessage.findUnique({
      where: { conversationId_clientMsgId: { conversationId: conv.id, clientMsgId: d.client_msg_id } }
    });
    if (dup) return reply.send({ ok: true, data: messageRow(dup) });
    const created = await prisma.$transaction(async (tx) => {
      const m = await tx.imMessage.create({
        data: {
          tenantId: u.tenant_id,
          conversationId: conv.id,
          senderId: u.sub,
          clientMsgId: d.client_msg_id,
          type: msgType,
          body: bodyText,
          storageKey: att?.storage_key ?? null,
          fileName: att?.file_name ?? null,
          mimeType: att?.mime_type ?? null,
          fileSize: att?.size_bytes ?? null
        }
      });
      await tx.imMessageRevision.create({
        data: {
          tenantId: u.tenant_id,
          messageId: m.id,
          revision: 0,
          op: "create",
          body: bodyText,
          occurredAt: m.createdAt
        }
      });
      await tx.imConversation.update({ where: { id: conv.id }, data: { lastMsgAt: m.createdAt } });
      return m;
    });
    hub.sendToUsers(await activeMemberIds(conv.id), "im.message", messageRow(created));
    let peerUserId: string | null = null;
    if (conv.type === "direct") {
      const peer = (await activeMemberIds(conv.id)).find((id) => id !== u.sub);
      peerUserId = peer ?? null;
    }
    safeMirror(() =>
      mirrorImMessageCreate({
        tenantId: u.tenant_id,
        senderId: u.sub,
        conversationId: conv.id,
        chatType: conv.type as "direct" | "group",
        groupTitle: conv.title,
        peerUserId,
        messageId: created.id,
        type: created.type,
        body: created.body,
        storageKey: created.storageKey,
        fileName: created.fileName,
        sentAt: created.createdAt
      })
    );
    return reply.status(201).send({ ok: true, data: messageRow(created) });
  });

  // 编辑（发送者本人）→ 追加 edit 修订
  app.patch<{ Params: { id: string } }>("/im/messages/:id", guard, async (req, reply) => {
    const parsed = editMsgSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const msg = await prisma.imMessage.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!msg) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (msg.senderId !== u.sub || msg.deleted) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const nextRev = await prisma.imMessageRevision.count({ where: { messageId: msg.id } });
    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const m = await tx.imMessage.update({
        where: { id: msg.id },
        data: { editedBody: parsed.data.body, edited: true, editedAt: now }
      });
      await tx.imMessageRevision.create({
        data: { tenantId: u.tenant_id, messageId: msg.id, revision: nextRev, op: "edit", body: parsed.data.body, occurredAt: now }
      });
      return m;
    });
    hub.sendToUsers(await activeMemberIds(updated.conversationId), "im.message_edited", messageRow(updated));
    safeMirror(() =>
      mirrorImMessageEdit({
        tenantId: u.tenant_id,
        messageId: updated.id,
        editorId: u.sub,
        editedBody: parsed.data.body,
        at: now
      })
    );
    return reply.send({ ok: true, data: messageRow(updated) });
  });

  // 撤回/删除（发送者本人 / 会话 owner|admin）→ 软删 + 追加 delete 修订
  // 本人撤回限发送后 5 分钟内；群主/管理员删他人消息不受此时限。
  const RECALL_WINDOW_MS = 5 * 60 * 1000;
  app.delete<{ Params: { id: string } }>("/im/messages/:id", guard, async (req, reply) => {
    const u = req.user!;
    const msg = await prisma.imMessage.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!msg) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (msg.deleted) return reply.send({ ok: true, data: messageRow(msg) });
    const isSelf = msg.senderId === u.sub;
    let allowed = isSelf;
    if (!allowed) {
      const mem = await membership(msg.conversationId, u.sub);
      allowed = !!mem && ["owner", "admin"].includes(mem.role);
    }
    if (!allowed) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (isSelf && Date.now() - msg.createdAt.getTime() > RECALL_WINDOW_MS) {
      return reply.status(409).send({
        ok: false,
        error: "conflict",
        reason_code: "RECALL_WINDOW_EXPIRED",
        reqId: req.id
      });
    }
    const nextRev = await prisma.imMessageRevision.count({ where: { messageId: msg.id } });
    const now = new Date();
    const snapshot = msg.edited ? msg.editedBody : msg.body;
    const updated = await prisma.$transaction(async (tx) => {
      const m = await tx.imMessage.update({ where: { id: msg.id }, data: { deleted: true, deletedAt: now } });
      await tx.imMessageRevision.create({
        data: { tenantId: u.tenant_id, messageId: msg.id, revision: nextRev, op: "delete", body: snapshot, occurredAt: now }
      });
      return m;
    });
    hub.sendToUsers(await activeMemberIds(updated.conversationId), "im.message_deleted", {
      conversation_id: updated.conversationId, message_id: updated.id
    });
    safeMirror(() =>
      mirrorImMessageDelete({
        tenantId: u.tenant_id,
        messageId: updated.id,
        operatorId: u.sub,
        at: now
      })
    );
    // 本人撤回时把正文回传，便于客户端填回输入框重新发送（软删后 messageRow.body 为 null）
    return reply.send({
      ok: true,
      data: {
        ...messageRow(updated),
        recalled_body: isSelf ? snapshot : null
      }
    });
  });

  // ─────────────────────── 目录 / 在线态 ───────────────────────

  // 同租户员工目录（脱敏：仅用户名+角色+在线态）
  app.get("/im/users", guard, async (req, reply) => {
    const u = req.user!;
    const users = await prisma.user.findMany({
      where: { tenantId: u.tenant_id, status: "active" },
      select: { id: true, username: true, role: true },
      orderBy: { username: "asc" }
    });
    const presence = await prisma.userPresence.findMany({
      where: { userId: { in: users.map((x) => x.id) }, status: "online" },
      select: { userId: true }
    });
    const online = new Set(presence.map((p) => p.userId));
    return reply.send({
      ok: true,
      data: users.map((x) => ({ user_id: x.id, username: x.username, role: x.role, online: online.has(x.id) }))
    });
  });

  // 批量在线态
  app.get<{ Querystring: { user_ids?: string } }>("/im/presence", guard, async (req, reply) => {
    const ids = (req.query.user_ids ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 256);
    const rows = ids.length
      ? await prisma.userPresence.findMany({ where: { userId: { in: ids } }, select: { userId: true, status: true, lastSeenAt: true } })
      : [];
    const map = new Map(rows.map((r) => [r.userId, r]));
    return reply.send({
      ok: true,
      data: ids.map((id) => {
        const r = map.get(id);
        return { user_id: id, status: r?.status ?? "offline", last_seen_at: r ? r.lastSeenAt.toISOString() : null };
      })
    });
  });
}
