import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { encryptJson, decryptJson, hashForLookup } from "../crypto/encryption.js";
import { writeAudit } from "../audit/write.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { buildArchiveObjectKey, publicUrl, uploadObject } from "../media/minio.js";
import { decodeTextBytes, TEXT_PLAIN_UTF8 } from "../media/text-utils.js";
import { ARCHIVE_PLATFORM_IM } from "./platform.js";

/** WhatsApp 归档：排除 IM（含历史 platform 为空 / whatsapp） */
const WA_PLATFORM_WHERE = { platform: { not: ARCHIVE_PLATFORM_IM } };

/*
 * MVP7 客户留痕 · 聊天记录归档。
 * - 正文/编辑内容/账户原文 一律 AES 加密；账户/会话另存 HMAC；operator 从 token 写（防伪造）。
 * - 上行按 fingerprint 幂等：已存在则跳过、不覆盖真实正文（架构 §9）；编辑/删除走 /archive/operations 增量更新 + 追加修订。
 * - 管理后台按明文字段返回（无脱敏）；附件、导出本轮不做（契约预留）。
 */

const CHAT_TYPES = ["group", "direct"] as const;
const DIRECTIONS = ["in", "out"] as const;
const MSG_TYPES = ["text", "image", "video", "file", "voice", "emoji", "sticker", "system"] as const;
const RETENTION_KEY = "archive.retention_days";
const DEFAULT_RETENTION = 90;

const messageInSchema = z.object({
  env_id: z.string().max(64).optional(),
  platform: z.string().max(32).optional(),
  chat_type: z.enum(CHAT_TYPES),
  conversation_id: z.string().min(1).max(256),
  group_name: z.string().max(256).optional(),
  direction: z.enum(DIRECTIONS),
  type: z.enum(MSG_TYPES).optional(),
  self_account: z.string().max(256).optional(),
  self_name: z.string().max(256).optional(),
  peer_account: z.string().max(256).optional(),
  peer_name: z.string().max(256).optional(),
  // 媒体入库 body 多为公开 URL（± 说明文字）
  body: z.string().max(32_768).optional(),
  edited_body: z.string().max(32_768).optional(),
  deleted: z.boolean().optional(),
  fingerprint: z.string().min(1).max(256),
  sent_at: z.string().datetime().optional(),
  edited_at: z.string().datetime().optional(),
  deleted_at: z.string().datetime().optional()
});
const ingestSchema = z.object({ items: z.array(messageInSchema).min(1).max(200) }).strict();
const operationSchema = z
  .object({
    fingerprint: z.string().min(1).max(256),
    op: z.enum(["edit", "delete"]),
    edited_body: z.string().max(32_768).optional(),
    at: z.string().datetime().optional()
  })
  .strict();
const retentionSchema = z.object({ days: z.number().int().min(0).max(3650), reason_code: z.string().max(64).optional() }).strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

/** 批量解析操作客服 user_id → username（客服名称） */
async function operatorNameMap(tenantId: string, userIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return new Map();
  const prisma = getPrisma();
  const users = await prisma.user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, username: true }
  });
  return new Map(users.map((u) => [u.id, u.username]));
}

/** WhatsApp JID / 纯数字号：不适合当展示名 */
function looksLikeWaId(value: string | null | undefined): boolean {
  if (!value) return false;
  const t = value.trim();
  return /@(c\.us|g\.us|lid|s\.whatsapp\.net)$/i.test(t) || /^\d{6,}$/.test(t);
}

/** 展示名：优先可读名称，不回退到原始账号 id */
function displayPersonLabel(name: string | null | undefined, fallback: string): string {
  const n = name?.trim();
  if (n && !looksLikeWaId(n)) return n;
  return fallback;
}
const enc = (v: string | undefined | null) => (v == null ? null : encryptJson(v));
const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};
export async function archiveRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  // ── 归档文件上传（直接返回公开 URL，不入库） ──
  app.post("/archive/upload-file", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const data = await req.file();
    if (!data) return reply.status(400).send({ ok: false, error: "no_file", reqId: req.id });

    const filename = data.filename || "archive.bin";
    let mimeType = data.mimetype || "application/octet-stream";
    const chunks: Buffer[] = [];
    for await (const chunk of data.file) chunks.push(chunk as Buffer);
    let buffer = Buffer.concat(chunks);

    // txt：兼容 GBK/ANSI，统一转 UTF-8 再存，避免打开乱码
    const isTxt =
      filename.toLowerCase().endsWith(".txt")
      || mimeType.toLowerCase().startsWith("text/plain");
    if (isTxt) {
      const text = decodeTextBytes(buffer);
      buffer = Buffer.from(text, "utf8");
      mimeType = TEXT_PLAIN_UTF8;
    }

    const bucketKey = buildArchiveObjectKey(filename);
    await uploadObject(bucketKey, buffer, mimeType);

    return reply.status(201).send({
      ok: true,
      data: {
        url: publicUrl(bucketKey),
        bucket_key: bucketKey,
        filename,
        mime_type: mimeType
      }
    });
  });

  // ── 上行入库（幂等） ──
  app.post("/archive/messages", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const parsed = ingestSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    let created = 0;
    let existed = 0;
    const platforms = new Set<string>();
    for (const it of parsed.data.items) {
      const dup = await prisma.archivedMessage.findUnique({
        where: { tenantId_fingerprint: { tenantId: u.tenant_id, fingerprint: it.fingerprint } }
      });
      if (dup) {
        existed++;
        continue; // 幂等：不覆盖已入库真实正文
      }
      const isEdited = it.edited_body != null;
      const created_ = await prisma.$transaction(async (tx) => {
        const m = await tx.archivedMessage.create({
          data: {
            tenantId: u.tenant_id, operatorUserId: u.sub, envId: it.env_id ?? null,
            platform: it.platform ?? "whatsapp", chatType: it.chat_type,
            conversationRef: hashForLookup(it.conversation_id), groupNameEnc: enc(it.group_name),
            direction: it.direction, type: it.type ?? "text",
            selfAccountHash: it.self_account ? hashForLookup(it.self_account) : null, selfAccountEnc: enc(it.self_account), selfNameEnc: enc(it.self_name),
            peerAccountHash: it.peer_account ? hashForLookup(it.peer_account) : null, peerAccountEnc: enc(it.peer_account), peerNameEnc: enc(it.peer_name),
            bodyEnc: enc(it.body), editedBodyEnc: enc(it.edited_body), edited: isEdited, editCount: isEdited ? 1 : 0,
            deleted: it.deleted ?? false, fingerprint: it.fingerprint,
            sentAt: it.sent_at ? new Date(it.sent_at) : null,
            editedAt: it.edited_at ? new Date(it.edited_at) : null,
            deletedAt: it.deleted_at ? new Date(it.deleted_at) : null
          }
        });
        await tx.archivedMessageRevision.create({
          data: { tenantId: u.tenant_id, messageId: m.id, revision: 0, op: "create", operatorUserId: u.sub, bodyEnc: enc(it.body), occurredAt: it.sent_at ? new Date(it.sent_at) : m.capturedAt }
        });
        if (isEdited) {
          await tx.archivedMessageRevision.create({
            data: { tenantId: u.tenant_id, messageId: m.id, revision: 1, op: "edit", operatorUserId: u.sub, bodyEnc: enc(it.edited_body), occurredAt: it.edited_at ? new Date(it.edited_at) : m.capturedAt }
          });
        }
        return m;
      });
      void created_;
      created++;
      platforms.add(it.platform ?? "whatsapp");
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_MESSAGE_INGESTED",
      resourceType: "archived_message", resourceId: null,
      metadata: { success: true, processed_count: created, message_fingerprint_hash_count: existed, platform: [...platforms][0], no_chat_text_logged: true },
      ip: req.ip, userAgent: ua(req)
    });
    return reply.status(201).send({ ok: true, data: { accepted: created + existed, created, existed, rejected: [] } });
  });

  // ── 编辑/删除操作（增量更新 + 追加修订） ──
  app.post("/archive/operations", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const parsed = operationSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;
    if (d.op === "edit" && d.edited_body == null) return bad(reply, req);
    const m = await prisma.archivedMessage.findUnique({
      where: { tenantId_fingerprint: { tenantId: u.tenant_id, fingerprint: d.fingerprint } }
    });
    if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const when = d.at ? new Date(d.at) : new Date();
    const nextRev = await prisma.archivedMessageRevision.count({ where: { messageId: m.id } });
    await prisma.$transaction(async (tx) => {
      if (d.op === "edit") {
        await tx.archivedMessage.update({
          where: { id: m.id }, data: { editedBodyEnc: enc(d.edited_body), edited: true, editCount: { increment: 1 }, editedAt: when }
        });
        await tx.archivedMessageRevision.create({
          data: { tenantId: u.tenant_id, messageId: m.id, revision: nextRev, op: "edit", operatorUserId: u.sub, bodyEnc: enc(d.edited_body), occurredAt: when }
        });
      } else {
        await tx.archivedMessage.update({ where: { id: m.id }, data: { deleted: true, deletedAt: when } });
        const snapshot = m.edited ? m.editedBodyEnc : m.bodyEnc; // 留删除前内容
        await tx.archivedMessageRevision.create({
          data: { tenantId: u.tenant_id, messageId: m.id, revision: nextRev, op: "delete", operatorUserId: u.sub, bodyEnc: snapshot, occurredAt: when }
        });
      }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_MESSAGE_OPERATION",
      resourceType: "archived_message", resourceId: m.id,
      metadata: { success: true, action: d.op, message_fingerprint_hash: hashForLookup(d.fingerprint), no_chat_text_logged: true },
      ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: { id: m.id, op: d.op } });
  });

  // ── 列表筛选项：客服下拉 + 环境下拉 ──
  app.get(
    "/archive/filter-options",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const [msgEnvs, groupEnvs, users] = await Promise.all([
        prisma.archivedMessage.groupBy({
          by: ["envId"],
          where: { tenantId: u.tenant_id, envId: { not: null }, ...WA_PLATFORM_WHERE }
        }),
        prisma.archivedGroup.groupBy({
          by: ["envId"],
          where: { tenantId: u.tenant_id, envId: { not: null }, ...WA_PLATFORM_WHERE }
        }),
        prisma.user.findMany({
          where: { tenantId: u.tenant_id },
          select: { id: true, username: true, status: true },
          orderBy: { username: "asc" }
        })
      ]);
      const envSet = new Set<string>();
      for (const r of msgEnvs) if (r.envId) envSet.add(r.envId);
      for (const r of groupEnvs) if (r.envId) envSet.add(r.envId);
      return reply.send({
        ok: true,
        data: {
          operators: users.map((x: { id: string; username: string; status: string }) => ({
            user_id: x.id,
            name: x.username,
            status: x.status
          })),
          env_ids: [...envSet].sort((a, b) => a.localeCompare(b))
        }
      });
    }
  );

  // ── 后台查看列表（明文，多筛选） ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/messages",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const q = req.query;
      const page = Math.max(Number(q.page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(q.page_size) || 20, 1), 100);
      const where: Record<string, unknown> = { tenantId: u.tenant_id, ...WA_PLATFORM_WHERE };
      if (q.operator_user_id) where.operatorUserId = q.operator_user_id;
      if (q.chat_type) where.chatType = q.chat_type;
      if (q.direction) where.direction = q.direction;
      if (q.env_id) where.envId = q.env_id;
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
      const names = await operatorNameMap(u.tenant_id, rows.map((m) => m.operatorUserId));
      const data = rows.map((m) => ({
        id: m.id,
        operator_user_id: m.operatorUserId,
        operator_name: m.operatorUserId ? names.get(m.operatorUserId) ?? null : null,
        env_id: m.envId, chat_type: m.chatType, direction: m.direction, type: m.type,
        self_account: dec(m.selfAccountEnc), self_name: dec(m.selfNameEnc),
        peer_account: dec(m.peerAccountEnc), peer_name: dec(m.peerNameEnc),
        group_name: dec(m.groupNameEnc),
        body: m.deleted ? "" : dec(m.edited ? m.editedBodyEnc : m.bodyEnc),
        edited: m.edited, edit_count: m.editCount, deleted: m.deleted,
        sent_at: m.sentAt ? m.sentAt.toISOString() : null, captured_at: m.capturedAt.toISOString()
      }));
      return reply.send({ ok: true, data, pagination: { page, page_size: pageSize, returned: data.length, filtered_total: total } });
    }
  );

  // ── 详情（明文） ──
  app.get<{ Params: { id: string } }>(
    "/archive/messages/:id",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const m = await prisma.archivedMessage.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...WA_PLATFORM_WHERE }
      });
      if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_MESSAGE_VIEWED",
        resourceType: "archived_message", resourceId: m.id, metadata: { success: true }, ip: req.ip, userAgent: ua(req)
      });
      const names = await operatorNameMap(u.tenant_id, [m.operatorUserId]);
      const base = {
        id: m.id,
        operator_user_id: m.operatorUserId,
        operator_name: m.operatorUserId ? names.get(m.operatorUserId) ?? null : null,
        env_id: m.envId, chat_type: m.chatType, direction: m.direction, type: m.type,
        group_name: dec(m.groupNameEnc), edited: m.edited, edit_count: m.editCount, deleted: m.deleted,
        sent_at: m.sentAt ? m.sentAt.toISOString() : null, edited_at: m.editedAt ? m.editedAt.toISOString() : null,
        deleted_at: m.deletedAt ? m.deletedAt.toISOString() : null, captured_at: m.capturedAt.toISOString()
      };
      const detail = {
        ...base,
        self_account: dec(m.selfAccountEnc), self_name: dec(m.selfNameEnc), peer_account: dec(m.peerAccountEnc), peer_name: dec(m.peerNameEnc),
        body: dec(m.bodyEnc), edited_body: dec(m.editedBodyEnc)
      };
      return reply.send({ ok: true, data: detail });
    }
  );

  // ── 全量修订历史 ──
  app.get<{ Params: { id: string } }>(
    "/archive/messages/:id/revisions",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const m = await prisma.archivedMessage.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...WA_PLATFORM_WHERE },
        select: { id: true }
      });
      if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const revs = await prisma.archivedMessageRevision.findMany({ where: { messageId: m.id }, orderBy: { revision: "asc" } });
      return reply.send({
        ok: true,
        data: revs.map((r) => ({
          revision: r.revision, op: r.op, operator_user_id: r.operatorUserId,
          content: dec(r.bodyEnc),
          occurred_at: r.occurredAt.toISOString(), captured_at: r.capturedAt.toISOString()
        }))
      });
    }
  );

  // ── 导出：按类型列出有归档数据的客服 ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/export/operators",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const u = req.user!;
      const chatType = req.query.chat_type;
      if (chatType !== "direct" && chatType !== "group") return bad(reply, req);
      const grouped = await prisma.archivedMessage.groupBy({
        by: ["operatorUserId", "conversationRef"],
        where: { tenantId: u.tenant_id, chatType, operatorUserId: { not: null }, ...WA_PLATFORM_WHERE },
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
      const names = await operatorNameMap(u.tenant_id, [...byOp.keys()]);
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

  // ── 导出：某客服下的会话/群列表 ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/export/conversations",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const u = req.user!;
      const chatType = req.query.chat_type;
      const operatorUserId = req.query.operator_user_id;
      if ((chatType !== "direct" && chatType !== "group") || !operatorUserId) return bad(reply, req);
      const grouped = await prisma.archivedMessage.groupBy({
        by: ["conversationRef"],
        where: { tenantId: u.tenant_id, chatType, operatorUserId, ...WA_PLATFORM_WHERE },
        _count: { _all: true },
        _max: { sentAt: true, capturedAt: true }
      });
      grouped.sort((a, b) => {
        const at = (b._max.sentAt || b._max.capturedAt)?.getTime() ?? 0;
        const bt = (a._max.sentAt || a._max.capturedAt)?.getTime() ?? 0;
        return at - bt;
      });
      const capped = grouped.slice(0, 300);
      const names = await operatorNameMap(u.tenant_id, [operatorUserId]);
      const operatorName = names.get(operatorUserId) ?? null;
      const csLabel = displayPersonLabel(operatorName, "客服");
      const data = await Promise.all(
        capped.map(async (g) => {
          const samples = await prisma.archivedMessage.findMany({
            where: {
              tenantId: u.tenant_id,
              chatType,
              operatorUserId,
              conversationRef: g.conversationRef,
              ...WA_PLATFORM_WHERE
            },
            orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }],
            take: 20
          });
          const sample = samples[0] ?? null;
          // 优先找带可读 peer_name 的样本（避免最新一条是出站、peer 为空时标题变成「对方」）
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
            if (!peerName && pn && !looksLikeWaId(pn) && (chatType !== "group" || pn !== (groupName || ""))) {
              peerName = pn;
            }
          }
          if (!peerName && sample) peerName = dec(sample.peerNameEnc);
          // 单聊标题：客服名称 + 对方名称（不用原始账号 id）
          const peerLabel = displayPersonLabel(peerName, "对方");
          const title =
            chatType === "group"
              ? `${displayPersonLabel(groupName, "群聊")}的聊天记录`
              : `${csLabel}和${peerLabel}的聊天记录`;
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

  // ── 导出：拉取会话全文（微信式展示用） ──
  app.post(
    "/archive/export",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const parsed = z
        .object({
          chat_type: z.enum(CHAT_TYPES),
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
          ...WA_PLATFORM_WHERE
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
        if (!peerName && pn && !looksLikeWaId(pn) && (chat_type !== "group" || pn !== (groupName || ""))) {
          peerName = pn;
        }
      }
      if (!peerName) peerName = dec(sample.peerNameEnc);
      const opNames = await operatorNameMap(u.tenant_id, [operator_user_id]);
      const operatorName = opNames.get(operator_user_id) ?? null;
      const csLabel = displayPersonLabel(operatorName, "客服");
      const peerLabel = displayPersonLabel(peerName, "对方");
      const groupLabel = displayPersonLabel(groupName, "群聊");
      const title =
        chat_type === "group"
          ? `${groupLabel}的聊天记录`
          : `${csLabel}和${peerLabel}的聊天记录`;
      const messages = rows.map((m) => {
        const direction = m.direction as "in" | "out";
        const pName = dec(m.peerNameEnc);
        const sName = dec(m.selfNameEnc);
        let sender_name: string;
        if (chat_type === "group") {
          // 群聊：发送者 = 该条消息的实际发言人名称（我方用 self_name，成员用 peer_name）
          if (direction === "out") {
            sender_name = displayPersonLabel(sName, "") || csLabel;
          } else {
            const candidate = displayPersonLabel(pName, "");
            sender_name = candidate && candidate !== groupLabel ? candidate : "群成员";
          }
        } else if (direction === "out") {
          // 单聊发送：客服名称
          sender_name = csLabel;
          if (sender_name === "客服") {
            const selfReadable = displayPersonLabel(sName, "");
            if (selfReadable) sender_name = selfReadable;
          }
        } else {
          sender_name = displayPersonLabel(pName, peerLabel);
        }
        if (looksLikeWaId(sender_name) || sender_name === groupLabel) {
          sender_name = direction === "out"
            ? (chat_type === "group" ? displayPersonLabel(sName, csLabel) : csLabel)
            : (chat_type === "group" ? "群成员" : "对方");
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
      // 编辑/删除消息附带修订时间线，供导出展开查看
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

  // ── 保留时长配置 ──
  app.get("/archive/retention", { preHandler: [requireAuth, requirePermission("SETTINGS_READ")] }, async (req, reply) => {
    const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId: req.user!.tenant_id, key: RETENTION_KEY } } });
    let days = DEFAULT_RETENTION;
    if (row) {
      try {
        days = decryptJson<{ days: number }>(row.valueEncrypted).days;
      } catch {
        /* default */
      }
    }
    return reply.send({ ok: true, data: { days } });
  });

  app.put("/archive/retention", { preHandler: [requireAuth, requirePermission("ARCHIVE_RETENTION_WRITE")] }, async (req, reply) => {
    const parsed = retentionSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    if (parsed.data.days === 0 && !parsed.data.reason_code) return bad(reply, req); // 0=永久需二次确认
    await prisma.systemSetting.upsert({
      where: { tenantId_key: { tenantId: u.tenant_id, key: RETENTION_KEY } },
      create: { tenantId: u.tenant_id, key: RETENTION_KEY, valueEncrypted: encryptJson({ days: parsed.data.days }), updatedBy: u.sub },
      update: { valueEncrypted: encryptJson({ days: parsed.data.days }), updatedBy: u.sub }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_RETENTION_UPDATED",
      resourceType: "setting", resourceId: RETENTION_KEY, reasonCode: parsed.data.reason_code ?? null,
      metadata: { success: true, settings_keys: [RETENTION_KEY], reason_code: parsed.data.reason_code }, ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: { days: parsed.data.days } });
  });
}
