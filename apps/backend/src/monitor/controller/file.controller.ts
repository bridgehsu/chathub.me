import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import type { createFileService } from "../service/file.service.js";

const itemSchema = z
  .object({
    path: z.string().min(1).max(2048),
    name: z.string().min(1).max(512),
    kind: z.enum(["file", "dir"]),
    size: z.union([z.number(), z.string()]).optional(),
    modified_at: z.string().max(64).nullable().optional()
  })
  .strict();
const ingestSchema = z
  .object({
    device_id: z.string().min(1).max(64),
    items: z.array(itemSchema).max(50_000)
  })
  .strict();

type Service = ReturnType<typeof createFileService>;

export const createFileController = (service: Service) => ({
  ingest: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = ingestSchema.parse(request.body);
    const ok = await service.ingest(body.device_id, agentTokenHash(request), body.items);
    if (!ok) return reply.status(401).send({ ok: false, error: "unauthorized", reqId: request.id });
    return reply.send({ ok: true, data: { status: "ok" } });
  },
  list: async (
    request: FastifyRequest<{
      Params: { id: string };
      Querystring: { page?: string; page_size?: string; keyword?: string; kind?: string };
    }>,
    reply: FastifyReply
  ) => {
    const data = await service.list(request.user!.tenant_id, request.params.id, request.query);
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, ...data });
  }
});
