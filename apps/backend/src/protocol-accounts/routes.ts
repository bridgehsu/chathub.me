import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { writeAudit } from "../common/audit.js";
import { createProtocolAccount, listProtocolAccounts, updateProtocolAccountStatus } from "./service.js";
import { ProtocolBaileysManager } from "./baileys-manager.js";

const createSchema = z.object({ name: z.string().trim().min(1).max(64), phone_e164: z.string().trim().max(20) }).strict();
const idSchema = z.string().min(1).max(128);

function adminOnly(role: string): boolean { return role === "Admin" || role === "Manager"; }

export async function protocolAccountRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();
  const sessions = new ProtocolBaileysManager(prisma);
  // 尚未执行本版本迁移时，不能让协议号恢复任务阻断整个后端启动。
  // 管理接口会在被调用时返回数据库错误，部署阶段应先应用 Prisma migration。
  void sessions.resumeAll().catch(() => undefined);
  app.get("/protocol-accounts", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    return reply.send({ ok: true, data: await listProtocolAccounts(prisma, u.tenant_id) });
  });
  app.post("/protocol-accounts", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    const u = req.user!;
    if (!adminOnly(u.role)) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const result = await createProtocolAccount(prisma, { tenantId: u.tenant_id, userId: u.sub, name: parsed.data.name, phone: parsed.data.phone_e164 });
    if (!result.ok) return reply.status(409).send({ ok: false, error: result.error, reqId: req.id });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "PROTOCOL_ACCOUNT_CREATED", reasonCode: "PROTOCOL_ACCOUNT_CREATED", resourceType: "protocol_account", resourceId: result.account.id, metadata: { status: result.account.status, no_sensitive_value_logged: true }, ip: req.ip, userAgent: String(req.headers["user-agent"] ?? "") });
    return reply.status(201).send({ ok: true, data: result.account });
  });
  app.post("/protocol-accounts/:id/revoke", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id?: string }).id);
    const u = req.user!;
    if (!adminOnly(u.role)) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (!id.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const account = await updateProtocolAccountStatus(prisma, u.tenant_id, id.data, "revoked");
    if (!account) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    return reply.send({ ok: true, data: account });
  });
  app.post("/protocol-accounts/:id/pairing", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id?: string }).id);
    const u = req.user!;
    if (!adminOnly(u.role)) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (!id.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    try {
      const result = await sessions.startPairing(u.tenant_id, id.data);
      if (!result) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      return reply.send({ ok: true, data: { pairing_code: result.code } });
    } catch (error) {
      const e = error as { name?: unknown; message?: unknown };
      // 配对码与号码均不写日志；仅保留可诊断的失败类别。
      req.log.warn({
        protocol_account_id: id.data,
        error_name: typeof e.name === "string" ? e.name : "Error",
        error_message: typeof e.message === "string" ? e.message.slice(0, 160) : "pairing_error"
      }, "protocol_pairing_start_failed");
      await updateProtocolAccountStatus(prisma, u.tenant_id, id.data, "failed", "pairing_start_failed");
      return reply.status(502).send({ ok: false, error: "pairing_start_failed", reqId: req.id });
    }
  });
  app.post("/protocol-accounts/:id/qr", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id?: string }).id);
    const u = req.user!;
    if (!adminOnly(u.role)) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (!id.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    try {
      const result = await sessions.startQrPairing(u.tenant_id, id.data);
      if (!result) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      return reply.send({ ok: true, data: { qr: result.qr } });
    } catch (error) {
      const e = error as { name?: unknown; message?: unknown };
      req.log.warn({ protocol_account_id: id.data, error_name: typeof e.name === "string" ? e.name : "Error", error_message: typeof e.message === "string" ? e.message.slice(0, 160) : "qr_error" }, "protocol_qr_start_failed");
      await updateProtocolAccountStatus(prisma, u.tenant_id, id.data, "failed", "qr_start_failed");
      return reply.status(502).send({ ok: false, error: "qr_start_failed", reqId: req.id });
    }
  });
  app.get("/protocol-accounts/:id/qr", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id?: string }).id);
    const u = req.user!;
    if (!adminOnly(u.role)) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (!id.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const qr = await sessions.getCurrentQr(u.tenant_id, id.data);
    if (!qr) return reply.status(404).send({ ok: false, error: "qr_not_available", reqId: req.id });
    return reply.send({ ok: true, data: { qr } });
  });
  app.post("/protocol-accounts/:id/disconnect", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id?: string }).id);
    const u = req.user!;
    if (!adminOnly(u.role)) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    if (!id.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const ok = await sessions.disconnect(u.tenant_id, id.data);
    if (!ok) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    return reply.send({ ok: true, data: { disconnected: true } });
  });
  app.post("/protocol-accounts/:id/connect", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id?: string }).id);
    const u = req.user!;
    if (!id.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const connected = await sessions.resume(u.tenant_id, id.data).catch(() => false);
    if (!connected) return reply.status(409).send({ ok: false, error: "protocol_not_authorized", reqId: req.id });
    return reply.send({ ok: true, data: { connecting: true } });
  });
}
