import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { hashForLookup } from "../common/utils/encryption.js";
import { verifyPassword } from "./password.js";
import { signAccess, generateRefresh, hashRefresh, refreshExpiry } from "./tokens.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "./middleware.js";
import { parseAllowedSendLanguages } from "../users/allowed-send-languages.js";

// 用于"用户不存在"分支的恒定时延比较（防枚举/时序）；非真实账号密码。
const DUMMY_HASH = "$2a$12$nt9yFHotY0shA8AAskFWKuqbVPwx76a6LCFI93HVJGNqJPdEdb8mO";

const loginSchema = z.object({ username: z.string().min(1).max(128), password: z.string().min(1).max(256) });
const refreshSchema = z.object({ refresh: z.string().min(1).max(512) });

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.post("/auth/login", async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const { username, password } = parsed.data;
    const ip = req.ip;
    const ua = (req.headers["user-agent"] as string | undefined) ?? "";

    const user = await prisma.user.findFirst({ where: { username } });
    const active = !!user && user.status === "active";
    const passOk = active ? await verifyPassword(password, user!.passwordHash) : await verifyPassword(password, DUMMY_HASH);

    if (!user || !active || !passOk) {
      await writeAudit(prisma, {
        tenantId: user?.tenantId ?? null, userId: user?.id ?? null, role: user?.role ?? null,
        actionType: "AUTH_LOGIN_FAILED",
        reasonCode: !user ? "NO_USER" : user.status !== "active" ? "DISABLED" : "BAD_PASSWORD",
        metadata: { success: false, username_hash: hashForLookup(username) }, ip, userAgent: ua
      });
      return reply.status(401).send({ ok: false, error: "invalid_credentials", reqId: req.id }); // 统一错误
    }

    // 单点登录：新登录使该账号其他会话立即失效（吊销全部 refresh + 递增 permission_version）。
    const revoked = await prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    const bumped = await prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        permissionVersion: { increment: 1 }
      }
    });

    const access = signAccess({
      sub: bumped.id,
      tenant_id: bumped.tenantId,
      role: bumped.role,
      permission_version: bumped.permissionVersion
    });
    const refresh = generateRefresh();
    await prisma.refreshToken.create({
      data: { userId: bumped.id, tokenHash: hashRefresh(refresh), expiresAt: refreshExpiry() }
    });
    await writeAudit(prisma, {
      tenantId: bumped.tenantId,
      userId: bumped.id,
      role: bumped.role,
      actionType: "AUTH_LOGIN",
      metadata: {
        success: true,
        username_hash: hashForLookup(username),
        reason_code: "SINGLE_SESSION",
        action: "login_kick_other_sessions"
      },
      ip,
      userAgent: ua
    });

    return reply.send({
      ok: true,
      data: {
        access,
        refresh,
        user: {
          id: bumped.id,
          username: bumped.username,
          nickname: bumped.nickname || "",
          role: bumped.role,
          tenant_id: bumped.tenantId,
          status: bumped.status,
          permission_version: bumped.permissionVersion,
          translation_enabled: bumped.translationEnabled !== false,
          delete_unrestricted: bumped.deleteUnrestricted === true,
          allowed_send_languages: parseAllowedSendLanguages(bumped.allowedSendLanguages)
        },
        sessions_revoked: revoked.count
      }
    });
  });

  app.post("/auth/refresh", async (req, reply) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const ip = req.ip;
    const ua = (req.headers["user-agent"] as string | undefined) ?? "";
    const tokenHash = hashRefresh(parsed.data.refresh);
    const rec = await prisma.refreshToken.findFirst({ where: { tokenHash } });
    if (!rec || rec.revokedAt || rec.expiresAt < new Date()) {
      await writeAudit(prisma, { userId: rec?.userId ?? null, actionType: "AUTH_REFRESH", reasonCode: !rec ? "NOT_FOUND" : rec.revokedAt ? "REVOKED" : "EXPIRED", metadata: { success: false }, ip, userAgent: ua });
      return reply.status(401).send({ ok: false, error: "invalid_token", reqId: req.id });
    }
    const user = await prisma.user.findUnique({ where: { id: rec.userId } });
    if (!user || user.status !== "active") return reply.status(401).send({ ok: false, error: "invalid_token", reqId: req.id });

    await prisma.refreshToken.update({ where: { id: rec.id }, data: { revokedAt: new Date() } }); // rotation
    const newRefresh = generateRefresh();
    await prisma.refreshToken.create({ data: { userId: user.id, tokenHash: hashRefresh(newRefresh), expiresAt: refreshExpiry() } });
    const access = signAccess({ sub: user.id, tenant_id: user.tenantId, role: user.role, permission_version: user.permissionVersion });
    await writeAudit(prisma, { tenantId: user.tenantId, userId: user.id, role: user.role, actionType: "AUTH_REFRESH", metadata: { success: true }, ip, userAgent: ua });
    return reply.send({ ok: true, data: { access, refresh: newRefresh } });
  });

  app.post("/auth/logout", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    await prisma.refreshToken.updateMany({ where: { userId: u.sub, revokedAt: null }, data: { revokedAt: new Date() } });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "AUTH_LOGOUT", metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? "" });
    return reply.send({ ok: true });
  });

  app.get("/auth/me", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const user = await prisma.user.findUnique({
      where: { id: u.sub },
      select: {
        id: true,
        username: true,
        nickname: true,
        role: true,
        tenantId: true,
        status: true,
        permissionVersion: true,
        translationEnabled: true,
        deleteUnrestricted: true,
        allowedSendLanguages: true
      }
    });
    if (!user || user.status !== "active") return reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    return reply.send({
      ok: true,
      data: {
        user_id: user.id,
        username: user.username,
        nickname: user.nickname || "",
        role: user.role,
        tenant_id: user.tenantId,
        status: user.status,
        permission_version: user.permissionVersion,
        translation_enabled: user.translationEnabled !== false,
        delete_unrestricted: user.deleteUnrestricted === true,
        allowed_send_languages: parseAllowedSendLanguages(user.allowedSendLanguages)
      }
    });
  });
}
