import type { FastifyRequest, FastifyReply } from "fastify";
import { getPrisma } from "../common/db.js";
import { writeAudit } from "../common/audit.js";
import { hasCapability, type Capability, type Role } from "./matrix.js";

/** requirePermission(capability)：校验 status + permission_version；Admin 取代码矩阵（不可改）；Manager/Agent 取 Permission 表。 */
export function requirePermission(capability: Capability) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const u = req.user;
    if (!u) { reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id }); return; }
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: u.sub } });
    if (!user || user.status !== "active") {
      reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
      return;
    }
    if (user.permissionVersion !== u.permission_version) {
      reply.status(401).send({ ok: false, error: "token_stale", reqId: req.id });
      return;
    }
    let allowed = false;
    if (user.role === "Admin") {
      allowed = hasCapability("Admin", capability);
    } else {
      const perm = await prisma.permission.findUnique({ where: { role_capability: { role: user.role, capability } } });
      allowed = perm != null ? perm.allowed : hasCapability(user.role as Role, capability);
    }
    if (!allowed) {
      await writeAudit(prisma, {
        tenantId: user.tenantId, userId: user.id, role: user.role,
        actionType: "PERMISSION_DENIED", reasonCode: "CAP_" + capability,
        resourceType: "capability", resourceId: capability,
        metadata: { success: false, reason_code: "CAP_" + capability },
        ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
  };
}
