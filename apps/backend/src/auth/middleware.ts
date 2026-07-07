import type { FastifyRequest, FastifyReply } from "fastify";
import { verifyAccess, type AccessPayload } from "./tokens.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: AccessPayload;
  }
}

/** requireAuth：校验 access token，注入 req.user；失败 401。 */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) {
    reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    return;
  }
  try {
    req.user = verifyAccess(h.slice(7));
  } catch {
    reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
  }
}
