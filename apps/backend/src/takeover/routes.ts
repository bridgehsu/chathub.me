import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import * as hub from "../im/hub.js";
import { ARCHIVE_PLATFORM_IM } from "../archive/platform.js";

/*
 * MVP8 管理员接管（会话级）：
 * - 桌面心跳 POST /presence/wa/heartbeat 或 /presence/tg/heartbeat（及 /presence/:platform/heartbeat）
 * - Admin GET /takeover/workspace 组装树；同账号 hash + 同会话可发起接管
 * - 无 live 时用最近 30 分钟归档消息兜底（含 telegram platform）
 * - live 表字段仍名 waAccountHash，语义为 account_hash（WA JID 或 tg:userId）
 */

const TOKEN_TTL_MS = 5 * 60 * 1000;
const LIVE_TTL_MS = 90_000;
const ARCHIVE_FALLBACK_MS = 30 * 60 * 1000;
const WA_PLATFORM_WHERE = { platform: { not: ARCHIVE_PLATFORM_IM } };
/** 桌面上报账号壳（无进行中会话时仍能在工作台展示账号） */
const WA_ACCOUNT_PLACEHOLDER = "__wa_account__";
const TG_ACCOUNT_PLACEHOLDER = "__tg_account__";

type PresenceAccountInput = {
  env_id?: string;
  self_account: string;
  chats: Array<{
    conversation_id: string;
    chat_type?: "direct" | "group";
    peer_account?: string;
    peer_name?: string;
  }>;
};

const qrSchema = z
  .object({ fingerprint: z.string().min(1).max(256), name: z.string().max(128).optional(), platform: z.enum(["mac", "win"]).optional() })
  .strict();
const bindSchema = z.object({ token: z.string().min(1).max(128), reason_code: z.string().max(64).optional() }).strict();

const presenceAccountSchema = z.object({
  env_id: z.string().max(64).optional(),
  self_account: z.string().min(1).max(256),
  chats: z
    .array(
      z.object({
        conversation_id: z.string().min(1).max(256),
        chat_type: z.enum(["direct", "group"]).optional(),
        peer_account: z.string().max(256).optional(),
        peer_name: z.string().max(256).optional()
      })
    )
    // 桌面 TG 会话列表常 >200；过严会导致整包 heartbeat 400 → 接管侧离线/无会话
    .max(500)
    .default([])
});

const heartbeatSchema = z
  .object({
    fingerprint: z.string().min(1).max(256).optional(),
    /** WA 兼容字段 */
    wa_accounts: z.array(presenceAccountSchema).max(20).optional(),
    /** TG / 泛化字段 */
    tg_accounts: z.array(presenceAccountSchema).max(20).optional(),
    accounts: z.array(presenceAccountSchema).max(20).optional()
  })
  .strict()
  .transform((d) => {
    const accounts: PresenceAccountInput[] =
      d.accounts?.length
        ? d.accounts
        : d.tg_accounts?.length
          ? d.tg_accounts
          : d.wa_accounts ?? [];
    return { fingerprint: d.fingerprint, accounts };
  });

const offlineSchema = z
  .object({
    fingerprint: z.string().min(1).max(256).optional(),
    /** 仅清理该桌面环境的 live；省略则清理该用户全部 WA live */
    env_id: z.string().max(64).optional(),
    reason: z.string().max(64).optional()
  })
  .strict();

const startSchema = z
  .object({
    target_user_id: z.string().min(1).max(64),
    self_account: z.string().min(1).max(256).optional(),
    wa_account_hash: z.string().min(1).max(128).optional(),
    conversation_id: z.string().min(1).max(256).optional(),
    conversation_ref: z.string().min(1).max(128).optional(),
    chat_type: z.enum(["direct", "group"]).optional(),
    peer_name: z.string().max(256).optional(),
    peer_account: z.string().max(256).optional(),
    env_id: z.string().max(64).optional(),
    reason_code: z.string().min(1).max(64)
  })
  .strict()
  .refine((d) => Boolean(d.self_account || d.wa_account_hash), { message: "wa_account_required" })
  .refine((d) => Boolean(d.conversation_id || d.conversation_ref), { message: "conversation_required" });

const stopSchema = z.object({ session_id: z.string().min(1).max(64) }).strict();

const bad = (reply: FastifyReply, req: FastifyRequest) => reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";
const enc = (v: string | undefined | null) => (v ? encryptJson(v) : null);
const dec = (v: string | null | undefined) => {
  if (!v) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};
/** 过滤桌面端曾把 Promise 字符串化写入的脏名 */
const cleanPeerName = (v: string | null | undefined): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s || s === "[object Promise]" || s === "[object Object]" || s === "[object Undefined]") return null;
  return s;
};

type ChatKey = string;
function chatKey(waAccountHash: string, conversationRef: string): ChatKey {
  return `${waAccountHash}::${conversationRef}`;
}

export async function takeoverRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  async function buildState(tenantId: string, userId: string) {
    const [asTarget, asAdmin] = await Promise.all([
      prisma.takeoverSession.findMany({
        where: { tenantId, targetUserId: userId, status: "active", waAccountHash: { not: null }, conversationRef: { not: null } },
        orderBy: { startedAt: "desc" }
      }),
      prisma.takeoverSession.findMany({
        where: { tenantId, byUserId: userId, status: "active", waAccountHash: { not: null }, conversationRef: { not: null } },
        orderBy: { startedAt: "desc" }
      })
    ]);
    const userIds = [...new Set([...asTarget.map((s) => s.byUserId), ...asAdmin.map((s) => s.targetUserId)])];
    const users = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true } })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.username]));
    const mapOne = (s: (typeof asTarget)[0], role: "target" | "admin") => ({
      session_id: s.id,
      role,
      by_user_id: s.byUserId,
      by_username: nameById.get(s.byUserId) ?? null,
      target_user_id: s.targetUserId,
      target_username: nameById.get(s.targetUserId) ?? null,
      env_id: s.envId,
      wa_account_hash: s.waAccountHash,
      wa_account: dec(s.waAccountEnc),
      conversation_ref: s.conversationRef,
      conversation_id: dec(s.conversationIdEnc),
      chat_type: s.chatType,
      peer_name: cleanPeerName(dec(s.peerNameEnc)),
      peer_account: dec(s.peerAccountEnc),
      since: s.startedAt.toISOString()
    });
    const sessions = asTarget.map((s) => mapOne(s, "target"));
    const controlling = asAdmin.map((s) => mapOne(s, "admin"));
    const primary = asTarget[0] ?? null;
    return {
      taken_over: sessions.length > 0,
      controlling: controlling.length > 0,
      by_user_id: primary?.byUserId ?? null,
      by_username: primary ? (nameById.get(primary.byUserId) ?? null) : null,
      env_id: primary?.envId ?? null,
      since: primary ? primary.startedAt.toISOString() : null,
      wa_account_hash: primary?.waAccountHash ?? null,
      conversation_ref: primary?.conversationRef ?? null,
      chat_type: primary?.chatType ?? null,
      sessions,
      controlling_sessions: controlling
    };
  }

  async function mapSessionRows(
    rows: Array<{
      id: string;
      targetUserId: string;
      byUserId: string;
      envId: string | null;
      waAccountHash: string | null;
      conversationRef: string | null;
      chatType: string | null;
      waAccountEnc: string | null;
      conversationIdEnc: string | null;
      peerNameEnc: string | null;
      peerAccountEnc: string | null;
      status: string;
      reasonCode: string | null;
      startedAt: Date;
      releasedAt: Date | null;
    }>
  ) {
    const userIds = [...new Set(rows.flatMap((r) => [r.targetUserId, r.byUserId]))];
    const users = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true } })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.username]));
    return rows.map((s) => ({
      id: s.id,
      target_user_id: s.targetUserId,
      target_username: nameById.get(s.targetUserId) ?? null,
      by_user_id: s.byUserId,
      by_username: nameById.get(s.byUserId) ?? null,
      env_id: s.envId,
      wa_account_hash: s.waAccountHash,
      wa_account: dec(s.waAccountEnc),
      conversation_ref: s.conversationRef,
      conversation_id: dec(s.conversationIdEnc),
      chat_type: s.chatType,
      peer_name: cleanPeerName(dec(s.peerNameEnc)),
      peer_account: dec(s.peerAccountEnc),
      status: s.status,
      reason_code: s.reasonCode,
      started_at: s.startedAt.toISOString(),
      released_at: s.releasedAt ? s.releasedAt.toISOString() : null
    }));
  }

  // ── 客服端出示二维码（生成短时绑定令牌） ──
  app.post("/devices/binding-qr", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = qrSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const token = randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
    await prisma.deviceBindingToken.create({
      data: { token, tenantId: u.tenant_id, userId: u.sub, fingerprint: parsed.data.fingerprint, name: parsed.data.name ?? null, platform: parsed.data.platform ?? null, expiresAt }
    });
    return reply.status(201).send({ ok: true, data: { token, qr_payload: `hxbind:${token}`, expires_at: expiresAt.toISOString() } });
  });

  // ── 管理员扫码后绑定设备 ──
  app.post("/devices/bind", { preHandler: [requireAuth, requirePermission("DEVICE_BIND")] }, async (req, reply) => {
    const parsed = bindSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const bt = await prisma.deviceBindingToken.findUnique({ where: { token: parsed.data.token } });
    if (!bt || bt.tenantId !== u.tenant_id) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (bt.consumedAt) return reply.status(409).send({ ok: false, error: "conflict", reqId: req.id });
    if (bt.expiresAt.getTime() < Date.now()) return reply.status(400).send({ ok: false, error: "expired", reqId: req.id });
    const now = new Date();
    const device = await prisma.$transaction(async (tx) => {
      const d = await tx.device.upsert({
        where: { tenantId_fingerprint: { tenantId: u.tenant_id, fingerprint: bt.fingerprint } },
        create: { tenantId: u.tenant_id, userId: bt.userId, fingerprint: bt.fingerprint, name: bt.name, platform: bt.platform, status: "bound", boundByUserId: u.sub, boundAt: now },
        update: { userId: bt.userId, name: bt.name, platform: bt.platform, status: "bound", boundByUserId: u.sub, boundAt: now }
      });
      await tx.deviceBindingToken.update({ where: { token: bt.token }, data: { consumedAt: now } });
      return d;
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "DEVICE_BOUND",
      resourceType: "device", resourceId: device.id, metadata: { success: true }, ip: req.ip, userAgent: ua(req)
    });
    return reply.status(201).send({ ok: true, data: { id: device.id, user_id: device.userId, status: device.status } });
  });

  // ── 设备列表（Agent 仅自己） ──
  app.get<{ Querystring: { user_id?: string } }>(
    "/devices",
    { preHandler: [requireAuth, requirePermission("DEVICE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const where: Record<string, unknown> = { tenantId: u.tenant_id };
      if (u.role === "Agent") where.userId = u.sub;
      else if (req.query.user_id) where.userId = req.query.user_id;
      const rows = await prisma.device.findMany({ where, orderBy: { createdAt: "desc" } });
      return reply.send({
        ok: true,
        data: rows.map((d) => ({
          id: d.id, user_id: d.userId, name: d.name, platform: d.platform, status: d.status,
          bound_by_user_id: d.boundByUserId, bound_at: d.boundAt ? d.boundAt.toISOString() : null,
          last_seen_at: d.lastSeenAt ? d.lastSeenAt.toISOString() : null, created_at: d.createdAt.toISOString()
        }))
      });
    }
  );

  // ── 吊销设备 ──
  app.post<{ Params: { id: string } }>(
    "/devices/:id/revoke",
    { preHandler: [requireAuth, requirePermission("DEVICE_BIND")] },
    async (req, reply) => {
      const u = req.user!;
      const d = await prisma.device.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
      if (!d) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await prisma.device.update({ where: { id: d.id }, data: { status: "revoked" } });
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "DEVICE_REVOKED",
        resourceType: "device", resourceId: d.id, metadata: { success: true }, ip: req.ip, userAgent: ua(req)
      });
      return reply.send({ ok: true, data: { id: d.id, status: "revoked" } });
    }
  );

  const applyPresenceHeartbeat = async (
    req: FastifyRequest,
    reply: FastifyReply,
    opts: { accountPlaceholder: string; platform: "whatsapp" | "telegram" | string }
  ) => {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const now = new Date();
    const keepKeys = new Set<string>();
    const touchedHashes = new Set<string>();
    const rows: Array<{
      tenantId: string;
      userId: string;
      envId: string | null;
      waAccountHash: string;
      waAccountEnc: string | null;
      conversationRef: string;
      conversationIdEnc: string | null;
      chatType: string;
      peerNameEnc: string | null;
      peerAccountEnc: string | null;
      lastSeenAt: Date;
    }> = [];

    for (const acct of parsed.data.accounts) {
      const waAccountHash = hashForLookup(acct.self_account);
      const waAccountEnc = enc(acct.self_account);
      touchedHashes.add(waAccountHash);

      // 账号壳：即使 chats 为空也保留账号，避免工作台只见归档兜底。
      const accountRef = hashForLookup(opts.accountPlaceholder);
      keepKeys.add(chatKey(waAccountHash, accountRef));
      rows.push({
        tenantId: u.tenant_id,
        userId: u.sub,
        envId: acct.env_id ?? null,
        waAccountHash,
        waAccountEnc,
        conversationRef: accountRef,
        conversationIdEnc: null,
        chatType: "account",
        peerNameEnc: null,
        peerAccountEnc: null,
        lastSeenAt: now
      });

      for (const chat of acct.chats) {
        if (
          chat.conversation_id === WA_ACCOUNT_PLACEHOLDER
          || chat.conversation_id === TG_ACCOUNT_PLACEHOLDER
        ) {
          continue;
        }
        const conversationRef = hashForLookup(chat.conversation_id);
        keepKeys.add(chatKey(waAccountHash, conversationRef));
        rows.push({
          tenantId: u.tenant_id,
          userId: u.sub,
          envId: acct.env_id ?? null,
          waAccountHash,
          waAccountEnc,
          conversationRef,
          conversationIdEnc: enc(chat.conversation_id),
          chatType: chat.chat_type ?? "direct",
          peerNameEnc: enc(cleanPeerName(chat.peer_name)),
          peerAccountEnc: enc(chat.peer_account),
          lastSeenAt: now
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.userPresence.upsert({
        where: { userId: u.sub },
        create: { userId: u.sub, tenantId: u.tenant_id, status: "online", lastSeenAt: now },
        update: { status: "online", lastSeenAt: now, tenantId: u.tenant_id }
      });

      if (parsed.data.fingerprint) {
        await tx.device.updateMany({
          where: { tenantId: u.tenant_id, fingerprint: parsed.data.fingerprint, status: "bound" },
          data: { lastSeenAt: now, userId: u.sub }
        });
      }

      for (const row of rows) {
        await tx.waLivePresence.upsert({
          where: {
            tenantId_userId_waAccountHash_conversationRef: {
              tenantId: row.tenantId,
              userId: row.userId,
              waAccountHash: row.waAccountHash,
              conversationRef: row.conversationRef
            }
          },
          create: row,
          update: {
            envId: row.envId,
            waAccountEnc: row.waAccountEnc,
            conversationIdEnc: row.conversationIdEnc,
            chatType: row.chatType,
            // 心跳偶发拿不到名字时不要把已有 peerName 清成 null（避免后台长期空白 / 脏名残留）
            ...(row.peerNameEnc != null ? { peerNameEnc: row.peerNameEnc } : {}),
            peerAccountEnc: row.peerAccountEnc,
            lastSeenAt: row.lastSeenAt
          }
        });
      }

      // 仅清理本请求触及的账号 hash，避免 WA/TG 心跳互相抹掉对方 live
      if (touchedHashes.size) {
        const existing = await tx.waLivePresence.findMany({
          where: {
            tenantId: u.tenant_id,
            userId: u.sub,
            waAccountHash: { in: [...touchedHashes] }
          },
          select: { id: true, waAccountHash: true, conversationRef: true }
        });
        const staleIds = existing
          .filter((e) => !keepKeys.has(chatKey(e.waAccountHash, e.conversationRef)))
          .map((e) => e.id);
        if (staleIds.length) {
          await tx.waLivePresence.deleteMany({ where: { id: { in: staleIds } } });
        }
      }
    });

    return reply.send({
      ok: true,
      data: {
        accepted: rows.length,
        accounts: parsed.data.accounts.length,
        platform: opts.platform,
        at: now.toISOString()
      }
    });
  };

  const applyPresenceOffline = async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = offlineSchema.safeParse(req.body ?? {});
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const now = new Date();
    const envId = parsed.data.env_id?.trim() || null;

    const deleted = await prisma.$transaction(async (tx) => {
      const whereLive = envId
        ? { tenantId: u.tenant_id, userId: u.sub, envId }
        : { tenantId: u.tenant_id, userId: u.sub };
      const del = await tx.waLivePresence.deleteMany({ where: whereLive });

      const remaining = await tx.waLivePresence.count({
        where: { tenantId: u.tenant_id, userId: u.sub }
      });

      // 该用户已无任何 live：标离线；仅清某一环境且仍有其它环境 live 时保持 online
      if (remaining === 0) {
        await tx.userPresence.upsert({
          where: { userId: u.sub },
          create: { userId: u.sub, tenantId: u.tenant_id, status: "offline", lastSeenAt: now },
          update: { status: "offline", lastSeenAt: now, tenantId: u.tenant_id }
        });
      }

      if (parsed.data.fingerprint) {
        await tx.device.updateMany({
          where: { tenantId: u.tenant_id, fingerprint: parsed.data.fingerprint, status: "bound" },
          data: { lastSeenAt: now }
        });
      }

      return del.count;
    });

    hub.sendToTenant(u.tenant_id, "presence.wa.changed", {
      user_id: u.sub,
      env_id: envId,
      reason: parsed.data.reason ?? "offline",
      cleared: deleted,
      at: now.toISOString()
    });

    return reply.send({
      ok: true,
      data: { cleared: deleted, env_id: envId, at: now.toISOString() }
    });
  };

  // ── 桌面心跳 / 离线（WA 别名 + TG + 泛化 platform）──
  app.post("/presence/wa/heartbeat", { preHandler: [requireAuth] }, async (req, reply) =>
    applyPresenceHeartbeat(req, reply, { accountPlaceholder: WA_ACCOUNT_PLACEHOLDER, platform: "whatsapp" })
  );
  app.post("/presence/tg/heartbeat", { preHandler: [requireAuth] }, async (req, reply) =>
    applyPresenceHeartbeat(req, reply, { accountPlaceholder: TG_ACCOUNT_PLACEHOLDER, platform: "telegram" })
  );
  app.post("/presence/:platform/heartbeat", { preHandler: [requireAuth] }, async (req, reply) => {
    const platform = String((req.params as { platform?: string }).platform || "").toLowerCase();
    if (platform !== "whatsapp" && platform !== "telegram" && platform !== "wa" && platform !== "tg") {
      return reply.status(404).send({ ok: false, error: "unknown_platform", reqId: req.id });
    }
    const normalized = platform === "wa" || platform === "whatsapp" ? "whatsapp" : "telegram";
    return applyPresenceHeartbeat(req, reply, {
      accountPlaceholder: normalized === "whatsapp" ? WA_ACCOUNT_PLACEHOLDER : TG_ACCOUNT_PLACEHOLDER,
      platform: normalized
    });
  });
  app.post("/presence/wa/offline", { preHandler: [requireAuth] }, async (req, reply) => applyPresenceOffline(req, reply));
  app.post("/presence/tg/offline", { preHandler: [requireAuth] }, async (req, reply) => applyPresenceOffline(req, reply));
  app.post("/presence/:platform/offline", { preHandler: [requireAuth] }, async (req, reply) => {
    const platform = String((req.params as { platform?: string }).platform || "").toLowerCase();
    if (platform !== "whatsapp" && platform !== "telegram" && platform !== "wa" && platform !== "tg") {
      return reply.status(404).send({ ok: false, error: "unknown_platform", reqId: req.id });
    }
    return applyPresenceOffline(req, reply);
  });

  // ── Admin 工作台：在线账号树 + 可接管会话 ──
  app.get("/takeover/workspace", { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] }, async (req, reply) => {
    const u = req.user!;
    const now = Date.now();
    const liveCutoff = new Date(now - LIVE_TTL_MS);
    const archiveCutoff = new Date(now - ARCHIVE_FALLBACK_MS);

    const users = await prisma.user.findMany({
      where: { tenantId: u.tenant_id, status: "active" },
      select: { id: true, username: true, role: true }
    });
    users.sort((a, b) => {
      if (a.id === u.sub) return -1;
      if (b.id === u.sub) return 1;
      return a.username.localeCompare(b.username);
    });

    const userIds = users.map((x) => x.id);
    const [presenceRows, liveRows, archiveRows, activeTakeovers] = await Promise.all([
      prisma.userPresence.findMany({ where: { tenantId: u.tenant_id, userId: { in: userIds } } }),
      prisma.waLivePresence.findMany({
        where: { tenantId: u.tenant_id, userId: { in: userIds }, lastSeenAt: { gte: liveCutoff } }
      }),
      prisma.archivedMessage.findMany({
        where: {
          tenantId: u.tenant_id,
          operatorUserId: { in: userIds },
          capturedAt: { gte: archiveCutoff },
          selfAccountHash: { not: null },
          ...WA_PLATFORM_WHERE
        },
        orderBy: { capturedAt: "desc" },
        take: 2000
      }),
      prisma.takeoverSession.findMany({
        where: { tenantId: u.tenant_id, status: "active", waAccountHash: { not: null }, conversationRef: { not: null } }
      })
    ]);

    const presenceByUser = new Map(presenceRows.map((p) => [p.userId, p]));
    const liveByUser = new Map<string, typeof liveRows>();
    for (const row of liveRows) {
      const list = liveByUser.get(row.userId) ?? [];
      list.push(row);
      liveByUser.set(row.userId, list);
    }

    type FlatChat = {
      wa_account_hash: string;
      wa_account: string | null;
      conversation_ref: string;
      chat_type: string;
      peer_name: string | null;
      peer_account: string | null;
      env_id: string | null;
      source: "live" | "archive";
      last_seen_at: string;
      platform: "whatsapp" | "telegram";
    };

    const inferPlatform = (
      account: string | null | undefined,
      peer?: string | null,
      archivePlatform?: string | null
    ): "whatsapp" | "telegram" => {
      if ((archivePlatform || "").toLowerCase() === "telegram") return "telegram";
      const a = (account || "").toLowerCase();
      const p = (peer || "").toLowerCase();
      if (
        a.startsWith("tg:") ||
        a.startsWith("tg_peer:") ||
        a.startsWith("tg_name:") ||
        p.startsWith("tg:") ||
        p.startsWith("tg_peer:") ||
        p.startsWith("tg_name:") ||
        a.includes("telegram") ||
        p.includes("telegram")
      ) {
        return "telegram";
      }
      return "whatsapp";
    };

    function chatsForUser(userId: string): FlatChat[] {
      const live = liveByUser.get(userId) ?? [];
      const seen = new Set<string>();
      const out: FlatChat[] = [];

      for (const r of live) {
        const key = chatKey(r.waAccountHash, r.conversationRef);
        if (seen.has(key)) continue;
        seen.add(key);
        const wa_account = dec(r.waAccountEnc);
        const peer_account = dec(r.peerAccountEnc);
        out.push({
          wa_account_hash: r.waAccountHash,
          wa_account,
          conversation_ref: r.conversationRef,
          chat_type: r.chatType,
          peer_name: cleanPeerName(dec(r.peerNameEnc)),
          peer_account,
          env_id: r.envId,
          source: "live",
          last_seen_at: r.lastSeenAt.toISOString(),
          platform: inferPlatform(wa_account, peer_account)
        });
      }

      const p = presenceByUser.get(userId);
      const liveFresh = live.length > 0;
      // 显式离线 / 无近期在线且无 live：不用归档兜底，避免关客户端后会话长时间幽灵残留
      if (
        !liveFresh &&
        (!p || p.status === "offline" || p.lastSeenAt.getTime() < liveCutoff.getTime())
      ) {
        return out;
      }

      // live 优先，再合并归档中尚未出现的会话（避免仅有 WA live 时把 TG 归档会话整段丢掉）
      for (const m of archiveRows) {
        if (m.operatorUserId !== userId || !m.selfAccountHash) continue;
        const key = chatKey(m.selfAccountHash, m.conversationRef);
        if (seen.has(key)) continue;
        seen.add(key);
        const wa_account = dec(m.selfAccountEnc);
        const peer_account = dec(m.peerAccountEnc);
        out.push({
          wa_account_hash: m.selfAccountHash,
          wa_account,
          conversation_ref: m.conversationRef,
          chat_type: m.chatType,
          peer_name: cleanPeerName(dec(m.peerNameEnc)),
          peer_account,
          env_id: m.envId,
          source: "archive",
          last_seen_at: m.capturedAt.toISOString(),
          platform: inferPlatform(wa_account, peer_account, m.platform)
        });
      }
      return out;
    }

    const adminChats = chatsForUser(u.sub);
    const adminKeys = new Set(
      adminChats.filter((c) => c.chat_type !== "account").map((c) => chatKey(c.wa_account_hash, c.conversation_ref))
    );

    const takeoverByChat = new Map<string, (typeof activeTakeovers)[0]>();
    for (const s of activeTakeovers) {
      if (!s.waAccountHash || !s.conversationRef) continue;
      takeoverByChat.set(`${s.targetUserId}::${chatKey(s.waAccountHash, s.conversationRef)}`, s);
    }

    const agents = users.map((usr) => {
      const p = presenceByUser.get(usr.id);
      const chats = chatsForUser(usr.id);
      const liveFresh = (liveByUser.get(usr.id) ?? []).length > 0;
      // 有近期 WA 心跳 → 在线；否则沿用 UserPresence（内聊 WS）。IM 断开时若仍有 WA live 不会被标离线。
      const online =
        liveFresh ||
        (p?.status === "online" && p.lastSeenAt.getTime() >= liveCutoff.getTime());

      const accountsMap = new Map<
        string,
        {
          wa_account_hash: string;
          wa_account: string | null;
          env_id: string | null;
          platform: "whatsapp" | "telegram";
          chats: Array<{
            conversation_ref: string;
            chat_type: string;
            peer_name: string | null;
            peer_account: string | null;
            source: "live" | "archive";
            last_seen_at: string;
            can_takeover: boolean;
            takeover_session_id: string | null;
            platform: "whatsapp" | "telegram";
          }>;
        }
      >();

      for (const c of chats) {
        // 按桌面环境维度拆分：env + 账号 hash
        const acctKey = `${c.env_id || "default"}::${c.wa_account_hash}`;
        let acct = accountsMap.get(acctKey);
        if (!acct) {
          acct = {
            wa_account_hash: c.wa_account_hash,
            wa_account: c.wa_account,
            env_id: c.env_id,
            platform: c.platform,
            chats: []
          };
          accountsMap.set(acctKey, acct);
        } else if (c.platform === "telegram") {
          acct.platform = "telegram";
        }
        // 账号壳只用于挂号，不进入可接管会话列表
        if (c.chat_type === "account") continue;
        const isSelf = usr.id === u.sub;
        const matchAdmin = adminKeys.has(chatKey(c.wa_account_hash, c.conversation_ref));
        const existing = takeoverByChat.get(`${usr.id}::${chatKey(c.wa_account_hash, c.conversation_ref)}`);
        acct.chats.push({
          conversation_ref: c.conversation_ref,
          chat_type: c.chat_type,
          peer_name: c.peer_name,
          peer_account: c.peer_account,
          source: c.source,
          last_seen_at: c.last_seen_at,
          can_takeover: !isSelf && matchAdmin && !existing,
          takeover_session_id: existing?.id ?? null,
          platform: c.platform
        });
      }

      return {
        user_id: usr.id,
        username: usr.username,
        role: usr.role,
        is_self: usr.id === u.sub,
        online,
        last_seen_at: p?.lastSeenAt.toISOString() ?? null,
        wa_accounts: Array.from(accountsMap.values()).sort((a, b) =>
          String(a.env_id || "").localeCompare(String(b.env_id || ""))
        )
      };
    });

    // Admin 自己始终首位；其后：在线优先，再按用户名
    const self = agents.find((a) => a.is_self);
    const others = agents
      .filter((a) => !a.is_self)
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return a.username.localeCompare(b.username);
      });

    return reply.send({
      ok: true,
      data: {
        generated_at: new Date().toISOString(),
        live_ttl_ms: LIVE_TTL_MS,
        agents: self ? [self, ...others] : others
      }
    });
  });

  // ── 接管记录列表（含历史） ──
  app.get("/takeover/sessions", { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] }, async (req, reply) => {
    const u = req.user!;
    const rows = await prisma.takeoverSession.findMany({
      where: { tenantId: u.tenant_id },
      orderBy: { startedAt: "desc" },
      take: 5000
    });
    return reply.send({ ok: true, data: await mapSessionRows(rows) });
  });

  // ── 发起会话级接管 ──
  app.post("/takeover/start", { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] }, async (req, reply) => {
    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;
    if (d.target_user_id === u.sub) return bad(reply, req);

    const target = await prisma.user.findFirst({ where: { id: d.target_user_id, tenantId: u.tenant_id } });
    if (!target) return bad(reply, req);

    const waAccountHash = d.wa_account_hash ?? hashForLookup(d.self_account!);
    const conversationRef = d.conversation_ref ?? hashForLookup(d.conversation_id!);
    const chatType = d.chat_type ?? "direct";

    const liveCutoff = new Date(Date.now() - LIVE_TTL_MS);
    const archiveCutoff = new Date(Date.now() - ARCHIVE_FALLBACK_MS);

    async function userHasChat(userId: string): Promise<boolean> {
      const live = await prisma.waLivePresence.findFirst({
        where: {
          tenantId: u.tenant_id,
          userId,
          waAccountHash,
          conversationRef,
          lastSeenAt: { gte: liveCutoff }
        }
      });
      if (live) return true;
      const archived = await prisma.archivedMessage.findFirst({
        where: {
          tenantId: u.tenant_id,
          operatorUserId: userId,
          selfAccountHash: waAccountHash,
          conversationRef,
          capturedAt: { gte: archiveCutoff },
          ...WA_PLATFORM_WHERE
        }
      });
      return !!archived;
    }

    const [adminHas, targetHas] = await Promise.all([userHasChat(u.sub), userHasChat(d.target_user_id)]);
    if (!adminHas || !targetHas) {
      return reply.status(409).send({ ok: false, error: "chat_not_matched", reqId: req.id });
    }

    const [liveSnap, archiveSnap] = await Promise.all([
      prisma.waLivePresence.findFirst({
        where: { tenantId: u.tenant_id, waAccountHash, conversationRef, lastSeenAt: { gte: archiveCutoff } },
        orderBy: { lastSeenAt: "desc" }
      }),
      prisma.archivedMessage.findFirst({
        where: {
          tenantId: u.tenant_id,
          selfAccountHash: waAccountHash,
          conversationRef,
          capturedAt: { gte: archiveCutoff },
          ...WA_PLATFORM_WHERE
        },
        orderBy: { capturedAt: "desc" }
      })
    ]);

    const snapConversationId =
      d.conversation_id ??
      dec(liveSnap?.conversationIdEnc) ??
      d.peer_account ??
      dec(liveSnap?.peerAccountEnc) ??
      dec(archiveSnap?.peerAccountEnc);
    const snapPeerName = d.peer_name ?? dec(liveSnap?.peerNameEnc) ?? dec(archiveSnap?.peerNameEnc);
    const snapPeerAccount =
      d.peer_account ?? dec(liveSnap?.peerAccountEnc) ?? dec(archiveSnap?.peerAccountEnc) ?? snapConversationId;
    const snapWaAccount = d.self_account ?? dec(liveSnap?.waAccountEnc) ?? dec(archiveSnap?.selfAccountEnc);

    const snapData = {
      byUserId: u.sub,
      envId: d.env_id ?? null,
      reasonCode: d.reason_code,
      chatType,
      waAccountHash,
      conversationRef,
      waAccountEnc: enc(snapWaAccount),
      conversationIdEnc: enc(snapConversationId),
      peerNameEnc: enc(snapPeerName),
      peerAccountEnc: enc(snapPeerAccount)
    };

    const active = await prisma.takeoverSession.findFirst({
      where: {
        tenantId: u.tenant_id,
        targetUserId: d.target_user_id,
        waAccountHash,
        conversationRef,
        status: "active"
      }
    });

    const session = active
      ? await prisma.takeoverSession.update({ where: { id: active.id }, data: snapData })
      : await prisma.takeoverSession.create({
          data: {
            tenantId: u.tenant_id,
            targetUserId: d.target_user_id,
            status: "active",
            ...snapData
          }
        });

    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TAKEOVER_STARTED",
      resourceType: "takeover_session",
      resourceId: session.id,
      reasonCode: d.reason_code,
      metadata: {
        success: true,
        reason_code: d.reason_code,
        account_env_id: d.env_id ?? undefined,
        no_chat_text_logged: true
      },
      ip: req.ip,
      userAgent: ua(req)
    });
    hub.sendToUsers([d.target_user_id], "takeover.changed", await buildState(u.tenant_id, d.target_user_id));
    const [mapped] = await mapSessionRows([session]);
    return reply.status(201).send({ ok: true, data: mapped });
  });

  // ── 解除接管 ──
  app.post("/takeover/stop", { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] }, async (req, reply) => {
    const parsed = stopSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const s = await prisma.takeoverSession.findFirst({ where: { id: parsed.data.session_id, tenantId: u.tenant_id } });
    if (!s) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (s.status === "active") {
      await prisma.takeoverSession.update({ where: { id: s.id }, data: { status: "released", releasedAt: new Date() } });
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "TAKEOVER_STOPPED",
      resourceType: "takeover_session", resourceId: s.id, metadata: { success: true }, ip: req.ip, userAgent: ua(req)
    });
    hub.sendToUsers([s.targetUserId], "takeover.changed", await buildState(u.tenant_id, s.targetUserId));
    return reply.send({ ok: true, data: { session_id: s.id, status: "released" } });
  });

  // ── 管理员查某客服接管态 ──
  app.get<{ Querystring: { target_user_id?: string } }>(
    "/takeover/state",
    { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] },
    async (req, reply) => {
      if (!req.query.target_user_id) return bad(reply, req);
      return reply.send({ ok: true, data: await buildState(req.user!.tenant_id, req.query.target_user_id) });
    }
  );

  // ── 客户端轮询：本账号是否被接管 ──
  app.get("/takeover/state/me", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    return reply.send({ ok: true, data: await buildState(u.tenant_id, u.sub) });
  });
}
