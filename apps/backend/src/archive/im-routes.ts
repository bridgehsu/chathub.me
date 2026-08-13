/*
 * IM 归档只读查询 + 导出（platform=im）。与 WhatsApp /archive/* 隔离；字段语义：账号（非客服）、无环境。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { ARCHIVE_PLATFORM_IM } from "./platform.js";
import { listAndSyncImGroupMembers, listStoredGroupMembers } from "./group-members.js";
import {
  listBrowseConversationMessages,
  listBrowseConversations,
  listBrowseOperators
} from "./browse.js";

const imWhere = { platform: ARCHIVE_PLATFORM_IM };

const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";
const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });

function displayName(name: string | null | undefined, fallback: string): string {
  const n = name?.trim();
  return n || fallback;
}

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
    "/archive/im/messages/:id/revisions",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const m = await prisma.archivedMessage.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...imWhere },
        select: { id: true }
      });
      if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const revs = await prisma.archivedMessageRevision.findMany({
        where: { messageId: m.id },
        orderBy: { revision: "asc" }
      });
      return reply.send({
        ok: true,
        data: revs.map((r) => ({
          revision: r.revision,
          op: r.op,
          operator_user_id: r.operatorUserId,
          content: dec(r.bodyEnc),
          occurred_at: r.occurredAt.toISOString(),
          captured_at: r.capturedAt.toISOString()
        }))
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

  // 群成员：优先从 IM 会话成员同步可读昵称/进群时间；解散后回落到快照
  app.get<{ Params: { id: string } }>(
    "/archive/im/groups/:id/members",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const g = await prisma.archivedGroup.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...imWhere }
      });
      if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const conversationId = dec(g.groupIdEnc);
      let members =
        conversationId
          ? await listAndSyncImGroupMembers({
              tenantId: u.tenant_id,
              archivedGroupId: g.id,
              conversationId
            }).catch(() => [])
          : [];
      if (!members.length) {
        members = await listStoredGroupMembers({ tenantId: u.tenant_id, archivedGroupId: g.id });
      }
      return reply.send({
        ok: true,
        data: {
          group_id: g.id,
          title: dec(g.titleEnc),
          member_count: g.memberCount ?? members.length,
          members
        }
      });
    }
  );

  // ── IM 导出：有归档数据的账号列表 ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/im/export/operators",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const u = req.user!;
      const chatType = req.query.chat_type;
      if (chatType !== "direct" && chatType !== "group") return bad(reply, req);
      const grouped = await prisma.archivedMessage.groupBy({
        by: ["operatorUserId", "conversationRef"],
        where: { tenantId: u.tenant_id, chatType, operatorUserId: { not: null }, ...imWhere },
        _count: { _all: true },
        _max: { capturedAt: true }
      });
      const byOp = new Map<string, { message_count: number; conversation_count: number; last: Date | null }>();
      for (const g of grouped) {
        const id = g.operatorUserId!;
        const cur = byOp.get(id) || { message_count: 0, conversation_count: 0, last: null as Date | null };
        cur.message_count += g._count._all;
        cur.conversation_count += 1;
        if (g._max.capturedAt && (!cur.last || g._max.capturedAt > cur.last)) cur.last = g._max.capturedAt;
        byOp.set(id, cur);
      }
      const names = await accountNameMap(u.tenant_id, [...byOp.keys()]);
      const data = [...byOp.entries()]
        .map(([operator_user_id, v]) => ({
          operator_user_id,
          operator_name: names.get(operator_user_id) ?? null,
          message_count: v.message_count,
          conversation_count: v.conversation_count,
          last_captured_at: v.last ? v.last.toISOString() : null
        }))
        .sort((a, b) => (b.last_captured_at || "").localeCompare(a.last_captured_at || ""));
      return reply.send({ ok: true, data });
    }
  );

  // ── IM 导出：某账号下的会话/群列表 ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/im/export/conversations",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const u = req.user!;
      const chatType = req.query.chat_type;
      const operatorUserId = req.query.operator_user_id;
      if ((chatType !== "direct" && chatType !== "group") || !operatorUserId) return bad(reply, req);
      const grouped = await prisma.archivedMessage.groupBy({
        by: ["conversationRef"],
        where: { tenantId: u.tenant_id, chatType, operatorUserId, ...imWhere },
        _count: { _all: true },
        _max: { sentAt: true, capturedAt: true }
      });
      grouped.sort((a, b) => {
        const at = (b._max.sentAt || b._max.capturedAt)?.getTime() ?? 0;
        const bt = (a._max.sentAt || a._max.capturedAt)?.getTime() ?? 0;
        return at - bt;
      });
      const capped = grouped.slice(0, 300);
      const names = await accountNameMap(u.tenant_id, [operatorUserId]);
      const operatorName = names.get(operatorUserId) ?? null;
      const accountLabel = displayName(operatorName, "账号");
      const data = await Promise.all(
        capped.map(async (g) => {
          const samples = await prisma.archivedMessage.findMany({
            where: {
              tenantId: u.tenant_id,
              chatType,
              operatorUserId,
              conversationRef: g.conversationRef,
              ...imWhere
            },
            orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }],
            take: 20
          });
          const sample = samples[0] ?? null;
          let peerName: string | null = null;
          let selfName: string | null = null;
          let selfAccount: string | null = null;
          let peerAccount: string | null = null;
          let groupName: string | null = null;
          for (const row of samples) {
            selfName = selfName ?? dec(row.selfNameEnc);
            selfAccount = selfAccount ?? dec(row.selfAccountEnc);
            peerAccount = peerAccount ?? dec(row.peerAccountEnc);
            groupName = groupName ?? dec(row.groupNameEnc);
            const pn = dec(row.peerNameEnc);
            if (!peerName && pn && (chatType !== "group" || pn !== (groupName || ""))) {
              peerName = pn;
            }
          }
          if (!peerName && sample) peerName = dec(sample.peerNameEnc);
          const peerLabel = displayName(peerName, "对方");
          const title =
            chatType === "group"
              ? `${displayName(groupName, "群聊")}的聊天记录`
              : `${accountLabel}和${peerLabel}的聊天记录`;
          const lastAt = g._max.sentAt || g._max.capturedAt;
          return {
            conversation_ref: g.conversationRef,
            chat_type: chatType,
            title,
            operator_user_id: operatorUserId,
            operator_name: operatorName,
            self_name: selfName,
            peer_name: peerName,
            self_account: selfAccount,
            peer_account: peerAccount,
            group_name: groupName,
            message_count: g._count._all,
            last_at: lastAt ? lastAt.toISOString() : null
          };
        })
      );
      return reply.send({ ok: true, data });
    }
  );

  // ── IM 导出：拉取会话全文 ──
  app.post(
    "/archive/im/export",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const parsed = z
        .object({
          chat_type: z.enum(["direct", "group"]),
          operator_user_id: z.string().min(1).max(64),
          conversation_ref: z.string().min(1).max(128)
        })
        .safeParse(req.body);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const { chat_type, operator_user_id, conversation_ref } = parsed.data;
      const rows = await prisma.archivedMessage.findMany({
        where: {
          tenantId: u.tenant_id,
          chatType: chat_type,
          operatorUserId: operator_user_id,
          conversationRef: conversation_ref,
          ...imWhere
        },
        orderBy: [{ sentAt: "asc" }, { capturedAt: "asc" }],
        take: 5000
      });
      if (rows.length === 0) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const sample = rows[rows.length - 1]!;
      let selfName = dec(sample.selfNameEnc);
      let peerName: string | null = null;
      let groupName = dec(sample.groupNameEnc);
      for (const row of rows) {
        selfName = selfName ?? dec(row.selfNameEnc);
        groupName = groupName ?? dec(row.groupNameEnc);
        const pn = dec(row.peerNameEnc);
        if (!peerName && pn && (chat_type !== "group" || pn !== (groupName || ""))) {
          peerName = pn;
        }
      }
      if (!peerName) peerName = dec(sample.peerNameEnc);
      const opNames = await accountNameMap(u.tenant_id, [operator_user_id]);
      const operatorName = opNames.get(operator_user_id) ?? null;
      const accountLabel = displayName(operatorName, "账号");
      const peerLabel = displayName(peerName, "对方");
      const groupLabel = displayName(groupName, "群聊");
      const title =
        chat_type === "group"
          ? `${groupLabel}的聊天记录`
          : `${accountLabel}和${peerLabel}的聊天记录`;
      const messages = rows.map((m) => {
        const direction = m.direction as "in" | "out";
        const pName = dec(m.peerNameEnc);
        const sName = dec(m.selfNameEnc);
        let sender_name: string;
        if (chat_type === "group") {
          if (direction === "out") {
            sender_name = displayName(sName, "") || accountLabel;
          } else {
            const candidate = displayName(pName, "");
            sender_name = candidate && candidate !== groupLabel ? candidate : "群成员";
          }
        } else if (direction === "out") {
          sender_name = accountLabel;
          if (sender_name === "账号") {
            const selfReadable = displayName(sName, "");
            if (selfReadable) sender_name = selfReadable;
          }
        } else {
          sender_name = displayName(pName, peerLabel);
        }
        return {
          id: m.id,
          direction,
          type: m.type,
          sender_name,
          body: m.deleted ? "" : dec(m.edited ? m.editedBodyEnc : m.bodyEnc),
          deleted: m.deleted,
          edited: m.edited,
          edit_count: m.editCount,
          sent_at: m.sentAt ? m.sentAt.toISOString() : null,
          captured_at: m.capturedAt.toISOString(),
          revisions: [] as Array<{
            revision: number;
            op: string;
            operator_user_id: string | null;
            content: string | null;
            occurred_at: string;
          }>
        };
      });
      const historyIds = rows.filter((m) => m.edited || m.deleted || m.editCount > 0).map((m) => m.id);
      if (historyIds.length > 0) {
        const revs = await prisma.archivedMessageRevision.findMany({
          where: { tenantId: u.tenant_id, messageId: { in: historyIds } },
          orderBy: [{ messageId: "asc" }, { revision: "asc" }]
        });
        const byMsg = new Map<string, typeof messages[number]["revisions"]>();
        for (const r of revs) {
          const list = byMsg.get(r.messageId) || [];
          list.push({
            revision: r.revision,
            op: r.op,
            operator_user_id: r.operatorUserId,
            content: dec(r.bodyEnc),
            occurred_at: r.occurredAt.toISOString()
          });
          byMsg.set(r.messageId, list);
        }
        for (const msg of messages) {
          msg.revisions = byMsg.get(msg.id) || [];
        }
      }
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "ARCHIVE_EXPORTED",
        resourceType: "archived_message",
        resourceId: conversation_ref.slice(0, 64),
        metadata: {
          success: true,
          platform: ARCHIVE_PLATFORM_IM,
          message_count_involved: messages.length,
          conversation_fingerprint_hash: conversation_ref,
          no_chat_text_logged: true
        },
        ip: req.ip,
        userAgent: ua(req)
      });
      return reply.send({
        ok: true,
        data: {
          title,
          chat_type,
          operator_user_id,
          operator_name: operatorName,
          conversation_ref,
          self_name: selfName,
          peer_name: peerName,
          group_name: groupName,
          messages
        }
      });
    }
  );

  // ── IM 浏览：账号卡片 ──
  app.get(
    "/archive/im/browse/operators",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const data = await listBrowseOperators({
        tenantId: req.user!.tenant_id,
        platformWhere: imWhere
      });
      return reply.send({ ok: true, data });
    }
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/im/browse/conversations",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const chatType = req.query.chat_type;
      const operatorUserId = req.query.operator_user_id;
      if ((chatType !== "direct" && chatType !== "group") || !operatorUserId) return bad(reply, req);
      const data = await listBrowseConversations({
        tenantId: req.user!.tenant_id,
        platformWhere: imWhere,
        operatorUserId,
        chatType,
        personFallback: "账号"
      });
      return reply.send({ ok: true, data });
    }
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/im/browse/messages",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const operatorUserId = req.query.operator_user_id;
      const conversationRef = req.query.conversation_ref;
      if (!operatorUserId || !conversationRef) return bad(reply, req);
      const mergedRefs = String(req.query.conversation_refs || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await listBrowseConversationMessages({
        tenantId: req.user!.tenant_id,
        platformWhere: imWhere,
        operatorUserId,
        conversationRef,
        conversationRefs: mergedRefs,
        limit: Number(req.query.limit) || 40,
        beforeSentAt: req.query.before_sent_at,
        beforeId: req.query.before_id
      });
      return reply.send({ ok: true, data });
    }
  );
}
