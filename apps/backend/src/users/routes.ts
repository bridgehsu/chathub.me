import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { hashPassword } from "../auth/password.js";
import { encryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { ALL_CAPABILITIES, canManageUserRole, type Capability } from "../rbac/matrix.js";
import { loadPermissionMatrix, setRoleCapability } from "../rbac/permissions.js";
import {
  parseAllowedSendLanguages,
  serializeAllowedSendLanguages,
  SEND_LANG_CODES,
  type SendLangCode
} from "./allowed-send-languages.js";

/** 昵称：1–8 个可见字符（中英文均按字计量）。 */
const nicknameSchema = z
  .string()
  .trim()
  .min(1, "nickname_required")
  .max(8, "nickname_too_long");

const sendLangCodeSchema = z.enum(["en", "zh-cn", "ms", "id", "ja"]);

type SafeUser = {
  id: string;
  username: string;
  nickname: string;
  role: string;
  status: string;
  tenant_id: string;
  permission_version: number;
  translation_enabled: boolean;
  delete_unrestricted: boolean;
  allowed_send_languages: SendLangCode[];
  last_login_at: Date | null;
  created_at: Date;
};
function toSafe(u: {
  id: string;
  username: string;
  nickname: string;
  role: string;
  status: string;
  tenantId: string;
  permissionVersion: number;
  translationEnabled: boolean;
  deleteUnrestricted?: boolean | null;
  allowedSendLanguages?: string | null;
  lastLoginAt: Date | null;
  createdAt: Date;
}): SafeUser {
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname || "",
    role: u.role,
    status: u.status,
    tenant_id: u.tenantId,
    permission_version: u.permissionVersion,
    translation_enabled: u.translationEnabled !== false,
    delete_unrestricted: u.deleteUnrestricted === true,
    allowed_send_languages: parseAllowedSendLanguages(u.allowedSendLanguages),
    last_login_at: u.lastLoginAt,
    created_at: u.createdAt
  };
}
const SAFE_SELECT = {
  id: true,
  username: true,
  nickname: true,
  role: true,
  status: true,
  tenantId: true,
  permissionVersion: true,
  translationEnabled: true,
  deleteUnrestricted: true,
  allowedSendLanguages: true,
  lastLoginAt: true,
  createdAt: true
} as const;

const createSchema = z.object({
  username: z.string().min(1).max(64),
  nickname: nicknameSchema,
  password: z.string().min(8).max(256),
  role: z.enum(["Admin", "Manager", "Agent"]).default("Agent"),
  email: z.string().email().optional()
});
const patchSchema = z.object({
  role: z.enum(["Admin", "Manager", "Agent"]).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  nickname: nicknameSchema.optional(),
  translation_enabled: z.boolean().optional(),
  delete_unrestricted: z.boolean().optional(),
  allowed_send_languages: z.array(sendLangCodeSchema).min(1).max(SEND_LANG_CODES.length).optional()
});

function peerRoleForbidden(reply: { status: (code: number) => { send: (body: unknown) => unknown } }, reqId: string) {
  return reply.status(403).send({
    ok: false,
    error: "forbidden",
    reason_code: "PEER_ROLE_FORBIDDEN",
    message: "不能操作与自己同级或更高职级的账号。",
    reqId
  });
}

export async function userRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  // GET /users — Admin/Manager: 本租户；Agent: 仅自己
  app.get("/users", { preHandler: [requireAuth, requirePermission("USERS_READ")] }, async (req, reply) => {
    const u = req.user!;
    const where = u.role === "Agent" ? { id: u.sub } : { tenantId: u.tenant_id };
    const users = await prisma.user.findMany({ where, select: SAFE_SELECT, orderBy: { createdAt: "asc" } });
    return reply.send({ ok: true, data: users.map(toSafe) });
  });

  // POST /users — Admin only
  app.post("/users", { preHandler: [requireAuth, requirePermission("USERS_CREATE")] }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const { username, nickname, password, role, email } = parsed.data;
    const exists = await prisma.user.findFirst({ where: { tenantId: u.tenant_id, username } });
    if (exists) return reply.status(409).send({ ok: false, error: "username_taken", reqId: req.id });
    const created = await prisma.user.create({
      data: {
        tenantId: u.tenant_id,
        username,
        nickname,
        role,
        status: "active",
        passwordHash: await hashPassword(password),
        emailHash: email ? hashForLookup(email) : null,
        emailEncrypted: email ? encryptJson(email) : null
      },
      select: SAFE_SELECT
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "USER_CREATE",
      reasonCode: "USER_CREATE",
      resourceType: "user",
      resourceId: created.id,
      metadata: { success: true },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.status(201).send({ ok: true, data: toSafe(created) });
  });

  // PATCH /users/:id — Admin only
  app.patch<{ Params: { id: string } }>("/users/:id", { preHandler: [requireAuth, requirePermission("USERS_UPDATE")] }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const target = await prisma.user.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!target) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });

    const touchesPrivilege = parsed.data.role !== undefined || parsed.data.status !== undefined;
    if (touchesPrivilege && !canManageUserRole(u.role, target.role)) {
      return peerRoleForbidden(reply, req.id);
    }
    if (parsed.data.role && !canManageUserRole(u.role, parsed.data.role)) {
      return peerRoleForbidden(reply, req.id);
    }

    // 不能把最后一个 active Admin 降级
    if (target.role === "Admin" && parsed.data.role && parsed.data.role !== "Admin") {
      const admins = await prisma.user.count({ where: { tenantId: u.tenant_id, role: "Admin", status: "active" } });
      if (admins <= 1) return reply.status(409).send({ ok: false, error: "last_admin_protected", reqId: req.id });
    }

    const willDisable = parsed.data.status === "disabled" && target.status !== "disabled";
    const nextAllowed =
      parsed.data.allowed_send_languages !== undefined
        ? serializeAllowedSendLanguages(parsed.data.allowed_send_languages)
        : undefined;
    const currentAllowedSerialized = serializeAllowedSendLanguages(
      parseAllowedSendLanguages(target.allowedSendLanguages)
    );
    const languagesTouched = nextAllowed !== undefined && nextAllowed !== currentAllowedSerialized;
    const translationTouched =
      (parsed.data.translation_enabled !== undefined &&
        parsed.data.translation_enabled !== target.translationEnabled) ||
      languagesTouched;
    const deleteUnrestrictedTouched =
      parsed.data.delete_unrestricted !== undefined &&
      parsed.data.delete_unrestricted !== (target.deleteUnrestricted === true);
    const revokeRefresh = willDisable || translationTouched || deleteUnrestrictedTouched;
    const updated = await prisma.user.update({
      where: { id: target.id },
      data: {
        role: parsed.data.role ?? undefined,
        status: parsed.data.status ?? undefined,
        nickname: parsed.data.nickname ?? undefined,
        translationEnabled: parsed.data.translation_enabled ?? undefined,
        deleteUnrestricted: parsed.data.delete_unrestricted ?? undefined,
        allowedSendLanguages: nextAllowed,
        permissionVersion:
          parsed.data.role || willDisable || translationTouched || deleteUnrestrictedTouched
            ? target.permissionVersion + 1
            : undefined
      },
      select: SAFE_SELECT
    });
    if (revokeRefresh) {
      await prisma.refreshToken.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "USER_UPDATE",
      reasonCode: "USER_UPDATE",
      resourceType: "user",
      resourceId: target.id,
      metadata: { success: true },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: toSafe(updated) });
  });

  // POST /users/:id/disable — Admin only；不可停用自己或同级/更高职级
  app.post<{ Params: { id: string } }>("/users/:id/disable", { preHandler: [requireAuth, requirePermission("USERS_DISABLE")] }, async (req, reply) => {
    const u = req.user!;
    const target = await prisma.user.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!target) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (target.id === u.sub) {
      return reply.status(403).send({
        ok: false,
        error: "forbidden",
        reason_code: "SELF_DISABLE_FORBIDDEN",
        message: "不能停用当前登录账号。",
        reqId: req.id
      });
    }
    if (!canManageUserRole(u.role, target.role)) {
      return peerRoleForbidden(reply, req.id);
    }
    if (target.role === "Admin") {
      const admins = await prisma.user.count({ where: { tenantId: u.tenant_id, role: "Admin", status: "active" } });
      if (admins <= 1) return reply.status(409).send({ ok: false, error: "last_admin_protected", reqId: req.id });
    }
    const updated = await prisma.user.update({
      where: { id: target.id },
      data: { status: "disabled", permissionVersion: target.permissionVersion + 1 },
      select: SAFE_SELECT
    });
    await prisma.refreshToken.updateMany({
      where: { userId: target.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "USER_DISABLE",
      reasonCode: "USER_DISABLE",
      resourceType: "user",
      resourceId: target.id,
      metadata: { success: true, sessions_revoked: true },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: toSafe(updated) });
  });

  // POST /users/:id/enable — Admin only；恢复已停用子账号（允许同级启用以便恢复，停用仍禁同级）
  app.post<{ Params: { id: string } }>("/users/:id/enable", { preHandler: [requireAuth, requirePermission("USERS_DISABLE")] }, async (req, reply) => {
    const u = req.user!;
    const target = await prisma.user.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!target) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (target.status === "active") {
      return reply.send({ ok: true, data: toSafe(target) });
    }
    const updated = await prisma.user.update({ where: { id: target.id }, data: { status: "active" }, select: SAFE_SELECT });
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "USER_ENABLE",
      reasonCode: "USER_ENABLE",
      resourceType: "user",
      resourceId: target.id,
      metadata: { success: true },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: toSafe(updated) });
  });

  // GET /permissions — 从 DB 读矩阵（Admin 列固定为代码默认）
  app.get("/permissions", { preHandler: [requireAuth, requirePermission("PERMISSIONS_READ")] }, async (_req, reply) => {
    const prisma = getPrisma();
    const matrix = await loadPermissionMatrix(prisma);
    return reply.send({ ok: true, data: { matrix } });
  });

  // PATCH /permissions — 仅 Admin：改 Manager/Agent 的允许/禁止；Admin 列不可改
  app.patch("/permissions", { preHandler: [requireAuth, requirePermission("PERMISSIONS_WRITE")] }, async (req, reply) => {
    const parsed = z
      .object({
        role: z.enum(["Manager", "Agent"]),
        capability: z.string().min(1).max(64),
        allowed: z.boolean()
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    const { role, capability, allowed } = parsed.data;
    if (!ALL_CAPABILITIES.includes(capability as Capability)) {
      return reply.status(400).send({ ok: false, error: "unknown_capability", reqId: req.id });
    }
    const prisma = getPrisma();
    try {
      const result = await setRoleCapability({
        prisma,
        role,
        capability: capability as Capability,
        allowed
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "PERMISSION_MATRIX_UPDATED",
        reasonCode: "PERMISSION_TOGGLE",
        resourceType: "permission",
        resourceId: `${role}:${capability}`,
        metadata: {
          success: true,
          action: allowed ? "allow" : "deny",
          counts: { users_bumped: result.users_bumped }
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      const matrix = await loadPermissionMatrix(prisma);
      return reply.send({ ok: true, data: { ...result, matrix } });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "update_failed";
      return reply.status(400).send({ ok: false, error: msg, reqId: req.id });
    }
  });
}
