import type { FastifyRequest, FastifyReply } from "fastify";
import { getPrisma } from "../common/db.js";
import { verifyAccess, type AccessPayload } from "./tokens.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: AccessPayload;
  }
}

/** requireAuth：校验 access token，并确认账号仍为 active；停用后立即 401。 */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) {
    reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    return;
  }
  try {
    const payload = verifyAccess(h.slice(7));
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { status: true, permissionVersion: true }
    });
    if (!user || user.status !== "active") {
      reply.status(401).send({
        ok: false,
        error: "unauthorized",
        reason_code: "ACCOUNT_DISABLED",
        message: "账号已停用，请重新登录。",
        reqId: req.id
      });
      return;
    }
    // permission_version：停用以外的「必须重新登录」场景（角色/能力变更、单点登录互踢等）。
    if (typeof payload.permission_version === "number" && user.permissionVersion !== payload.permission_version) {
      reply.status(401).send({
        ok: false,
        error: "unauthorized",
        reason_code: "PERMISSION_VERSION_MISMATCH",
        message: "账号已在其他地方登录或权限已变更，请重新登录。",
        reqId: req.id
      });
      return;
    }
    req.user = payload;
  } catch {
    reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    return;
  }
}
