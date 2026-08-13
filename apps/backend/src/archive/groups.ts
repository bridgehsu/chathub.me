import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import {
  ARCHIVE_PLATFORM_TELEGRAM,
  ARCHIVE_PLATFORM_WHATSAPP,
  externalGroupPlatformWhere,
  isTelegramGroupPeerId,
  normalizeExternalGroupId,
  parseExternalArchivePlatform
} from "./platform.js";
import { listStoredGroupMembers, replaceArchivedGroupMembers } from "./group-members.js";
import { resolveIncomingGroupTitle } from "./group-title.js";

/*
 * MVP9 群聊创建/解散留痕。复用 ARCHIVE_INGEST（上报）/ ARCHIVE_READ（查看）能力。
 * 群档案按 group_ref 幂等 upsert；仅真实标题/人数变化追加 ArchivedGroupEvent。
 * 无变化的重复同步（多客服登录查看）不写流水。
 * 档案上的操作客服仅在「创建」时写入，后续更新不抢写（流水事件仍记实际上报人）。
 */

const memberSchema = z
  .object({
    account: z.string().min(1).max(256),
    display_name: z.string().max(256).optional(),
    phone: z.string().max(64).optional(),
    role: z.string().max(64).optional(),
    is_admin: z.boolean().optional(),
    joined_at: z.string().datetime().optional(),
    left_at: z.string().datetime().optional()
  })
  .strict();

const upsertSchema = z
  .object({
    env_id: z.string().max(64).optional(),
    platform: z.string().max(32).optional(),
    group_id: z.string().min(1).max(256),
    title: z.string().max(256).optional(),
    creator: z.string().max(256).optional(),
    creator_name: z.string().max(256).optional(),
    member_count: z.number().int().min(0).max(1_000_000).optional(),
    members: z.array(memberSchema).max(2000).optional(),
    event: z.enum(["created", "updated"]).default("updated"),
    created_at: z.string().datetime().optional(),
    updated_at: z.string().datetime().optional()
  })
  .strict();
const dissolveSchema = z.object({ group_id: z.string().min(1).max(256), dissolved_at: z.string().datetime().optional() }).strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";
const enc = (v: string | undefined | null) => (v == null ? null : encryptJson(v));
const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};

/** 批量解析操作客服 user_id → username（客服名称） */
async function operatorNameMap(tenantId: string, userIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return new Map();
  const users = await getPrisma().user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, username: true }
  });
  return new Map(users.map((u) => [u.id, u.username]));
}
export async function archiveGroupRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  // ── 保存群创建/更新（幂等 upsert + 追加事件） ──
  app.post("/archive/groups", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;
    const platform =
      d.platform === "telegram" || d.group_id.startsWith("tg:")
        ? "telegram"
        : d.platform === "im"
          ? "im"
          : (d.platform ?? ARCHIVE_PLATFORM_WHATSAPP);
    const externalGroupId = normalizeExternalGroupId(platform, d.group_id);
    // TG 正数 peer 是用户单聊，不能进群档案；顺带纠偏误标的消息 chat_type
    if (platform === ARCHIVE_PLATFORM_TELEGRAM && isTelegramGroupPeerId(externalGroupId) === false) {
      const groupRefDrop = hashForLookup(externalGroupId);
      const conversationRef = groupRefDrop; // 与消息 conversation_id=tg:{userId} 同源哈希
      const bogus = await prisma.archivedGroup.findUnique({
        where: { tenantId_groupRef: { tenantId: u.tenant_id, groupRef: groupRefDrop } }
      });
      if (bogus) {
        await prisma.archivedGroup.delete({ where: { id: bogus.id } }).catch(() => undefined);
      }
      await prisma.archivedMessage
        .updateMany({
          where: {
            tenantId: u.tenant_id,
            platform: ARCHIVE_PLATFORM_TELEGRAM,
            conversationRef,
            chatType: "group"
          },
          data: { chatType: "direct", groupNameEnc: null }
        })
        .catch(() => undefined);
      return reply.send({ ok: true, data: { skipped: true, reason: "telegram_direct_peer_not_group" } });
    }
    const groupRef = hashForLookup(externalGroupId);
    const existing = await prisma.archivedGroup.findUnique({ where: { tenantId_groupRef: { tenantId: u.tenant_id, groupRef } } });
    const now = new Date();
    const when = d.updated_at ? new Date(d.updated_at) : d.created_at ? new Date(d.created_at) : now;

    // 人数 0 多为 Store 未加载，不可信：不入库、不记「人数变更」
    const incomingCount = d.member_count != null && d.member_count > 0 ? d.member_count : null;

    let event: string | null;
    let groupId: string;
    let acceptedTitle: string | null = null;
    if (!existing) {
      event = "created";
      const g = await prisma.archivedGroup.create({
        data: {
          tenantId: u.tenant_id, operatorUserId: u.sub, envId: d.env_id ?? null, platform,
          groupRef, groupIdEnc: enc(externalGroupId), titleEnc: enc(d.title),
          creatorHash: d.creator ? hashForLookup(d.creator) : null, creatorEnc: enc(d.creator), creatorNameEnc: enc(d.creator_name),
          memberCount: incomingCount, status: "active",
          createdAtSrc: d.created_at ? new Date(d.created_at) : now, updatedAtSrc: d.updated_at ? new Date(d.updated_at) : null
        }
      });
      groupId = g.id;
    } else {
      const prevCount = existing.memberCount;
      const titleRes = resolveIncomingGroupTitle(d.title, dec(existing.titleEnc));
      acceptedTitle = titleRes.accept;
      const rosterLen = Array.isArray(d.members) ? d.members.length : 0;
      // 有成员名单时以名单为准（踢人后 Store.size 常滞后偏高，勿用 max）
      const bestIncoming = (rosterLen > 0 ? rosterLen : incomingCount) || null;
      const memberChanged =
        bestIncoming != null
        && prevCount != null
        && prevCount > 0
        && bestIncoming !== prevCount;
      if (memberChanged) event = "member_count_changed";
      else if (titleRes.changed) event = "title_changed";
      else event = null; // 查看/重复同步：不写流水

      // 无真实变更时：可补成员快照与首次人数；档案客服永不被后续上报抢写
      const g = await prisma.archivedGroup.update({
        where: { id: existing.id },
        data: {
          ...(existing.platform !== platform ? { platform } : {}),
          titleEnc: titleRes.accept != null ? enc(titleRes.accept) : existing.titleEnc,
          memberCount: bestIncoming != null ? bestIncoming : existing.memberCount,
          creatorEnc: d.creator != null ? enc(d.creator) : existing.creatorEnc,
          creatorHash: d.creator != null ? hashForLookup(d.creator) : existing.creatorHash,
          creatorNameEnc: d.creator_name != null ? enc(d.creator_name) : existing.creatorNameEnc,
          ...(event ? { updatedAtSrc: when } : {})
        }
      });
      groupId = g.id;
    }
    if (event) {
      const rosterLen = Array.isArray(d.members) ? d.members.length : 0;
      const eventCount = (rosterLen > 0 ? rosterLen : incomingCount) || existing?.memberCount || null;
      await prisma.archivedGroupEvent.create({
        data: {
          tenantId: u.tenant_id, groupId, event, operatorUserId: u.sub,
          titleEnc:
            event === "title_changed" && acceptedTitle != null
              ? enc(acceptedTitle)
              : (existing?.titleEnc ?? enc(d.title) ?? null),
          memberCount: eventCount,
          occurredAt: when
        }
      });
    }
    let memberSynced = 0;
    if (d.members && d.members.length > 0) {
      memberSynced = await replaceArchivedGroupMembers({
        tenantId: u.tenant_id,
        archivedGroupId: groupId,
        members: d.members
      });
      // 有名单时以快照人数为准（勿与滞后 size 取 max）
      const bestCount = memberSynced > 0 ? memberSynced : (incomingCount ?? 0);
      if (bestCount > 0) {
        const prev = existing?.memberCount ?? null;
        if (prev == null || prev !== bestCount) {
          await prisma.archivedGroup.update({
            where: { id: groupId },
            data: {
              memberCount: bestCount,
              ...(event ? { updatedAtSrc: when } : { updatedAtSrc: when })
            }
          });
          // 仅名单变长/变短且尚未记人数事件时补一条人数变更
          if (existing && prev != null && prev > 0 && prev !== bestCount && event !== "member_count_changed") {
            event = "member_count_changed";
            await prisma.archivedGroupEvent.create({
              data: {
                tenantId: u.tenant_id,
                groupId,
                event: "member_count_changed",
                operatorUserId: u.sub,
                titleEnc: existing.titleEnc,
                memberCount: bestCount,
                occurredAt: when
              }
            });
            await prisma.archivedGroup.update({
              where: { id: groupId },
              data: { updatedAtSrc: when }
            });
          }
        }
      }
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_GROUP_UPSERTED",
      resourceType: "archived_group", resourceId: groupId,
      metadata: {
        success: true,
        action: existing ? (event ?? "silent_upsert") : "created",
        platform,
        counts: {
          ...(incomingCount != null ? { members: incomingCount } : {}),
          ...(memberSynced > 0 ? { member_snapshots: memberSynced } : {})
        }
      },
      ip: req.ip, userAgent: ua(req)
    });
    return reply.status(existing ? 200 : 201).send({
      ok: true,
      data: { id: groupId, event: event ?? "noop", existed: !!existing, member_synced: memberSynced }
    });
  });

  // ── 标记群解散 ──
  app.post("/archive/groups/dissolve", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const parsed = dissolveSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const rawId = parsed.data.group_id;
    const platformHint = rawId.startsWith("tg:") ? "telegram" : "whatsapp";
    const groupRef = hashForLookup(normalizeExternalGroupId(platformHint, rawId));
    const g = await prisma.archivedGroup.findUnique({ where: { tenantId_groupRef: { tenantId: u.tenant_id, groupRef } } });
    if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const when = parsed.data.dissolved_at ? new Date(parsed.data.dissolved_at) : new Date();
    await prisma.archivedGroup.update({ where: { id: g.id }, data: { status: "dissolved", dissolvedAt: when, operatorUserId: u.sub } });
    await prisma.archivedGroupEvent.create({
      data: { tenantId: u.tenant_id, groupId: g.id, event: "dissolved", operatorUserId: u.sub, memberCount: g.memberCount, occurredAt: when }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_GROUP_DISSOLVED",
      resourceType: "archived_group", resourceId: g.id, metadata: { success: true, action: "dissolved" }, ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: { id: g.id, status: "dissolved" } });
  });

  // ── 群档案列表（明文；platform=whatsapp|telegram） ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/groups",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const q = req.query;
      const page = Math.max(Number(q.page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(q.page_size) || 20, 1), 100);
      const platform = parseExternalArchivePlatform(q.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const where: Record<string, unknown> = {
        tenantId: u.tenant_id,
        ...externalGroupPlatformWhere(platform)
      };
      if (q.status) where.status = q.status;
      if (q.env_id) where.envId = q.env_id;
      if (q.operator_user_id) where.operatorUserId = q.operator_user_id;
      const total = await prisma.archivedGroup.count({ where });
      // 按群侧时间倒序：优先修改时间，再创建时间（无「消息时间」字段）
      const rows = await prisma.archivedGroup.findMany({
        where,
        orderBy: [{ updatedAtSrc: "desc" }, { createdAtSrc: "desc" }, { capturedAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      });
      const names = await operatorNameMap(u.tenant_id, rows.map((g) => g.operatorUserId));
      const mapped = rows.map((g) => ({
        id: g.id,
        operator_user_id: g.operatorUserId,
        operator_name: g.operatorUserId ? names.get(g.operatorUserId) ?? null : null,
        platform: g.platform,
        env_id: g.envId, title: dec(g.titleEnc),
        group_id: dec(g.groupIdEnc), creator: dec(g.creatorEnc), creator_name: dec(g.creatorNameEnc),
        member_count: g.memberCount, status: g.status,
        created_at_src: g.createdAtSrc ? g.createdAtSrc.toISOString() : null,
        updated_at_src: g.updatedAtSrc ? g.updatedAtSrc.toISOString() : null,
        dissolved_at: g.dissolvedAt ? g.dissolvedAt.toISOString() : null, captured_at: g.capturedAt.toISOString()
      }));
      // 历史误把 TG 单聊写成群：列表隐藏，并异步清掉脏数据 / 纠偏消息类型
      if (platform === ARCHIVE_PLATFORM_TELEGRAM) {
        const bogus = mapped.filter((g) => isTelegramGroupPeerId(g.group_id || "") === false);
        if (bogus.length) {
          void Promise.all(
            bogus.map(async (g) => {
              const peer = normalizeExternalGroupId(ARCHIVE_PLATFORM_TELEGRAM, String(g.group_id || ""));
              const conversationRef = hashForLookup(peer);
              await prisma.archivedGroup.delete({ where: { id: g.id } }).catch(() => undefined);
              await prisma.archivedMessage
                .updateMany({
                  where: {
                    tenantId: u.tenant_id,
                    platform: ARCHIVE_PLATFORM_TELEGRAM,
                    conversationRef,
                    chatType: "group"
                  },
                  data: { chatType: "direct", groupNameEnc: null }
                })
                .catch(() => undefined);
            })
          );
        }
      }
      const data = mapped.filter(
        (g) => !(platform === ARCHIVE_PLATFORM_TELEGRAM && isTelegramGroupPeerId(g.group_id || "") === false)
      );
      return reply.send({ ok: true, data, pagination: { page, page_size: pageSize, returned: data.length, filtered_total: total } });
    }
  );

  // ── 群详情（明文） ──
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    "/archive/groups/:id",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const platform = parseExternalArchivePlatform(req.query.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const g = await prisma.archivedGroup.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...externalGroupPlatformWhere(platform) }
      });
      if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_GROUP_VIEWED",
        resourceType: "archived_group", resourceId: g.id, metadata: { success: true, platform: g.platform }, ip: req.ip, userAgent: ua(req)
      });
      const names = await operatorNameMap(u.tenant_id, [g.operatorUserId]);
      const base = {
        id: g.id,
        operator_user_id: g.operatorUserId,
        operator_name: g.operatorUserId ? names.get(g.operatorUserId) ?? null : null,
        platform: g.platform,
        env_id: g.envId, title: dec(g.titleEnc),
        member_count: g.memberCount, status: g.status,
        created_at_src: g.createdAtSrc ? g.createdAtSrc.toISOString() : null,
        updated_at_src: g.updatedAtSrc ? g.updatedAtSrc.toISOString() : null,
        dissolved_at: g.dissolvedAt ? g.dissolvedAt.toISOString() : null, captured_at: g.capturedAt.toISOString()
      };
      const data = { ...base, group_id: dec(g.groupIdEnc), creator: dec(g.creatorEnc), creator_name: dec(g.creatorNameEnc) };
      return reply.send({ ok: true, data });
    }
  );

  // ── 群事件流水（人数/标题趋势、导出用） ──
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    "/archive/groups/:id/events",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const platform = parseExternalArchivePlatform(req.query.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const g = await prisma.archivedGroup.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...externalGroupPlatformWhere(platform) },
        select: { id: true }
      });
      if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const events = await prisma.archivedGroupEvent.findMany({ where: { groupId: g.id }, orderBy: { occurredAt: "asc" } });
      const names = await operatorNameMap(u.tenant_id, events.map((e) => e.operatorUserId));
      return reply.send({
        ok: true,
        data: events.map((e) => ({
          event: e.event,
          operator_user_id: e.operatorUserId,
          operator_name: e.operatorUserId ? names.get(e.operatorUserId) ?? null : null,
          member_count: e.memberCount,
          title: dec(e.titleEnc), occurred_at: e.occurredAt.toISOString(), captured_at: e.capturedAt.toISOString()
        }))
      });
    }
  );

  // ── 群成员列表（可读字段；不含 hash） ──
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    "/archive/groups/:id/members",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const platform = parseExternalArchivePlatform(req.query.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const g = await prisma.archivedGroup.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...externalGroupPlatformWhere(platform) },
        select: { id: true, titleEnc: true, memberCount: true }
      });
      if (!g) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const members = await listStoredGroupMembers({ tenantId: u.tenant_id, archivedGroupId: g.id });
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
}
