import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { writeAudit } from "../audit/write.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import * as hub from "../im/hub.js";

/*
 * MVP8 管理员接管：设备扫码绑定 + 接管标识。
 * 绑定流程：客服端 /devices/binding-qr 生成短时令牌→渲染二维码；管理员扫码 /devices/bind 直接绑定。
 * 接管：管理员 /takeover/start 置标识，经 /realtime 推 takeover.changed；客户端遮罩。/takeover/state/me 兜底轮询。
 */

const TOKEN_TTL_MS = 5 * 60 * 1000;

const qrSchema = z
  .object({ fingerprint: z.string().min(1).max(256), name: z.string().max(128).optional(), platform: z.enum(["mac", "win"]).optional() })
  .strict();
const bindSchema = z.object({ token: z.string().min(1).max(128), reason_code: z.string().max(64).optional() }).strict();
const startSchema = z
  .object({ target_user_id: z.string().min(1).max(64), env_id: z.string().max(64).optional(), reason_code: z.string().min(1).max(64) })
  .strict();
const stopSchema = z.object({ session_id: z.string().min(1).max(64) }).strict();

const bad = (reply: FastifyReply, req: FastifyRequest) => reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

export async function takeoverRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  /** 组装被接管态（供 state/me、state 与 WS 推送）。 */
  async function buildState(tenantId: string, userId: string) {
    const s = await prisma.takeoverSession.findFirst({
      where: { tenantId, targetUserId: userId, status: "active" },
      orderBy: { startedAt: "desc" }
    });
    return {
      taken_over: !!s,
      by_user_id: s?.byUserId ?? null,
      env_id: s?.envId ?? null,
      since: s ? s.startedAt.toISOString() : null
    };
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

  // ── 发起接管 ──
  app.post("/takeover/start", { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] }, async (req, reply) => {
    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;
    const target = await prisma.user.findFirst({ where: { id: d.target_user_id, tenantId: u.tenant_id } });
    if (!target) return bad(reply, req);
    const active = await prisma.takeoverSession.findFirst({ where: { tenantId: u.tenant_id, targetUserId: d.target_user_id, status: "active" } });
    const session = active
      ? await prisma.takeoverSession.update({ where: { id: active.id }, data: { byUserId: u.sub, envId: d.env_id ?? null, reasonCode: d.reason_code } })
      : await prisma.takeoverSession.create({ data: { tenantId: u.tenant_id, targetUserId: d.target_user_id, byUserId: u.sub, envId: d.env_id ?? null, reasonCode: d.reason_code, status: "active" } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "TAKEOVER_STARTED",
      resourceType: "takeover_session", resourceId: session.id, reasonCode: d.reason_code,
      metadata: { success: true, reason_code: d.reason_code, account_env_id: d.env_id ?? undefined }, ip: req.ip, userAgent: ua(req)
    });
    hub.sendToUsers([d.target_user_id], "takeover.changed", await buildState(u.tenant_id, d.target_user_id));
    return reply.status(201).send({ ok: true, data: { session_id: session.id, status: "active" } });
  });

  // ── 解除接管 ──
  app.post("/takeover/stop", { preHandler: [requireAuth, requirePermission("TAKEOVER_CONTROL")] }, async (req, reply) => {
    const parsed = stopSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const s = await prisma.takeoverSession.findFirst({ where: { id: parsed.data.session_id, tenantId: u.tenant_id } });
    if (!s) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (s.status === "active") await prisma.takeoverSession.update({ where: { id: s.id }, data: { status: "released", releasedAt: new Date() } });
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
