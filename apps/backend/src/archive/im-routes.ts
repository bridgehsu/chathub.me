/*
 * IM 归档只读查询（platform=im）。与 WhatsApp /archive/* 列表隔离，字段语义：账号（非客服）、无环境。
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { getPrisma } from "../db.js";
import { decryptJson, hashForLookup } from "../crypto/encryption.js";
import { writeAudit } from "../audit/write.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { ARCHIVE_PLATFORM_IM } from "./platform.js";

const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

async function accountNameMap(tenantId: string, userIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return new Map();
  const users = await getPrisma().user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, username: true }
  });
  return new Map(users.map((u) => [u.id, u.username]));
}

const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};

export async function archiveImRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();
  const imWhere = { platform: ARCHIVE_PLATFORM_IM };

  // 账号下拉（无环境）
  app.get(
    "/archive/im/filter-options",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const users = await prisma.user.findMany({
        where: { tenantId: u.tenant_id },
        select: { id: true, username: true, status: true },
        orderBy: { username: "asc" }
      });
      return reply.send({
        ok: true,
        data: {
          accounts: users.map((x) => ({
            user_id: x.id,
            name: x.username,
            status: x.status
          }))
        }
      });
    }
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/im/messages",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const q = req.query;
      const page = Math.max(Number(q.page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(q.page_size) || 20, 1), 100);
      const where: Record<string, unknown> = { tenantId: u.tenant_id, ...imWhere };
      if (q.operator_user_id) where.operatorUserId = q.operator_user_id;
      if (q.chat_type) where.chatType = q.chat_type;
      if (q.direction) where.direction = q.direction;
      if (q.conversation_id) where.conversationRef = hashForLookup(q.conversation_id);
      if (q.deleted === "true") where.deleted = true;
      if (q.deleted === "false") where.deleted = false;
      if (q.date_from || q.date_to) {
        where.capturedAt = {
          ...(q.date_from ? { gte: new Date(q.date_from) } : {}),
          ...(q.date_to ? { lte: new Date(q.date_to) } : {})
        };
      }
      const total = await prisma.archivedMessage.count({ where });
      const rows = await prisma.archivedMessage.findMany({
        where,
        orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      });
      const names = await accountNameMap(u.tenant_id, rows.map((m) => m.operatorUserId));
      const data = rows.map((m) => ({
        id: m.id,
        operator_user_id: m.operatorUserId,
        operator_name: m.operatorUserId ? names.get(m.operatorUserId) ?? null : null,
        chat_type: m.chatType,
        direction: m.direction,
        type: m.type,
        self_account: dec(m.selfAccountEnc),
        self_name: dec(m.selfNameEnc),
        peer_account: dec(m.peerAccountEnc),
        peer_name: dec(m.peerNameEnc),
        group_name: dec(m.groupNameEnc),
        body: m.deleted ? "" : dec(m.edited ? m.editedBodyEnc : m.bodyEnc),
        edited: m.edited,
        edit_count: m.editCount,
        deleted: m.deleted,
        sent_at: m.sentAt ? m.sentAt.toISOString() : null,
        captured_at: m.capturedAt.toISOString()
      }));
      return reply.send({
        ok: true,
        data,
        pagination: { page, page_size: pageSize, returned: data.length, filtered_total: total }
      });
    }
  );

  app.get<{ Params: { id: string } }>(
    "/archive/im/messages/:id",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const m = await prisma.archivedMessage.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...imWhere }
      });
      if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "ARCHIVE_MESSAGE_VIEWED",
        resourceType: "archived_message",
        resourceId: m.id,
        metadata: { success: true, platform: ARCHIVE_PLATFORM_IM },
        ip: req.ip,
        userAgent: ua(req)
      });
      const names = await accountNameMap(u.tenant_id, [m.operatorUserId]);
      return reply.send({
        ok: true,
        data: {
          id: m.id,
          operator_user_id: m.operatorUserId,
          operator_name: m.operatorUserId ? names.get(m.operatorUserId) ?? null : null,
          chat_type: m.chatType,
          direction: m.direction,
          type: m.type,
          group_name: dec(m.groupNameEnc),
          edited: m.edited,
          edit_count: m.editCount,
          deleted: m.deleted,
          sent_at: m.sentAt ? m.sentAt.toISOString() : null,
          edited_at: m.editedAt ? m.editedAt.toISOString() : null,
          deleted_at: m.deletedAt ? m.deletedAt.toISOString() : null,
          captured_at: m.capturedAt.toISOString(),
          self_account: dec(m.selfAccountEnc),
          self_name: dec(m.selfNameEnc),
          peer_account: dec(m.peerAccountEnc),
          peer_name: dec(m.peerNameEnc),
          body: dec(m.bodyEnc),
          edited_body: dec(m.editedBodyEnc)
        }
      });
    }
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/im/groups",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const q = req.query;
      const page = Math.max(Number(q.page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(q.page_size) || 20, 1), 100);
      const where: Record<string, unknown> = { tenantId: u.tenant_id, ...imWhere };
      if (q.status) where.status = q.status;
      if (q.operator_user_id) where.operatorUserId = q.operator_user_id;
      const total = await prisma.archivedGroup.count({ where });
      const rows = await prisma.archivedGroup.findMany({
        where,
        orderBy: [{ updatedAtSrc: "desc" }, { createdAtSrc: "desc" }, { capturedAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      });
      const names = await accountNameMap(u.tenant_id, rows.map((g) => g.operatorUserId));
      const data = rows.map((g) => ({
        id: g.id,
        operator_user_id: g.operatorUserId,
        operator_name: g.operatorUserId ? names.get(g.operatorUserId) ?? null : null,
        title: dec(g.titleEnc),
        group_id: dec(g.groupIdEnc),
        creator: dec(g.creatorEnc),
        creator_name: dec(g.creatorNameEnc),
        member_count: g.memberCount,
        status: g.status,
        created_at_src: g.createdAtSrc ? g.createdAtSrc.toISOString() : null,
        updated_at_src: g.updatedAtSrc ? g.updatedAtSrc.toISOString() : null,
        dissolved_at: g.dissolvedAt ? g.dissolvedAt.toISOString() : null,
        captured_at: g.capturedAt.toISOString()
      }));
      return reply.send({
        ok: true,
        data,
        pagination: { page, page_size: pageSize, returned: data.length, filtered_total: total }
      });
    }
  );

  app.get<{ Params: { id: string } }>(
    "/archive/im/groups/:id",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const g = await prisma.archivedGroup.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...imWhere }
      });
      if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "ARCHIVE_GROUP_VIEWED",
        resourceType: "archived_group",
        resourceId: g.id,
        metadata: { success: true, platform: ARCHIVE_PLATFORM_IM },
        ip: req.ip,
        userAgent: ua(req)
      });
      const names = await accountNameMap(u.tenant_id, [g.operatorUserId]);
      return reply.send({
        ok: true,
        data: {
          id: g.id,
          operator_user_id: g.operatorUserId,
          operator_name: g.operatorUserId ? names.get(g.operatorUserId) ?? null : null,
          title: dec(g.titleEnc),
          group_id: dec(g.groupIdEnc),
          creator: dec(g.creatorEnc),
          creator_name: dec(g.creatorNameEnc),
          member_count: g.memberCount,
          status: g.status,
          created_at_src: g.createdAtSrc ? g.createdAtSrc.toISOString() : null,
          updated_at_src: g.updatedAtSrc ? g.updatedAtSrc.toISOString() : null,
          dissolved_at: g.dissolvedAt ? g.dissolvedAt.toISOString() : null,
          captured_at: g.capturedAt.toISOString()
        }
      });
    }
  );

  app.get<{ Params: { id: string } }>(
    "/archive/im/groups/:id/events",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const g = await prisma.archivedGroup.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...imWhere },
        select: { id: true }
      });
      if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const events = await prisma.archivedGroupEvent.findMany({
        where: { groupId: g.id },
        orderBy: { occurredAt: "asc" }
      });
      const names = await accountNameMap(u.tenant_id, events.map((e) => e.operatorUserId));
      return reply.send({
        ok: true,
        data: events.map((e) => ({
          event: e.event,
          operator_user_id: e.operatorUserId,
          operator_name: e.operatorUserId ? names.get(e.operatorUserId) ?? null : null,
          member_count: e.memberCount,
          title: dec(e.titleEnc),
          occurred_at: e.occurredAt.toISOString(),
          captured_at: e.capturedAt.toISOString()
        }))
      });
    }
  );
}
