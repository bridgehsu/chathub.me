import type { FastifyRequest, FastifyReply } from "fastify";
import { getPrisma } from "../db.js";
import { writeAudit } from "../audit/write.js";
import type { Capability } from "./matrix.js";

/** requirePermission(capability)：从 Permission 表读取；校验 status + permission_version；拒绝写 PERMISSION_DENIED 审计。 */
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
    const perm = await prisma.permission.findUnique({ where: { role_capability: { role: user.role, capability } } });
    if (!perm?.allowed) {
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
