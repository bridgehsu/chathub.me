import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import type { createSoftwareService } from "../service/software.service.js";

const inventorySchema = z.object({
  device_id: z.string().min(1).max(64),
  items: z.array(z.object({
    name: z.string().min(1).max(256),
    version: z.string().max(128).optional(),
    install_path: z.string().max(1024).optional(),
    publisher: z.string().max(256).optional(),
    source: z.string().max(128).optional(),
    process_ids: z.array(z.number().int().nonnegative()).max(1000).default([])
  }).strict()).max(10_000)
}).strict();

type Service = ReturnType<typeof createSoftwareService>;

export const createSoftwareController = (service: Service) => ({
  ingestInventory: async (req: FastifyRequest, reply: FastifyReply) => {
    const body = inventorySchema.parse(req.body);
    if (!await service.ingestInventory(body.device_id, agentTokenHash(req), body.items)) {
      return reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    }
    return reply.send({ ok: true, data: { status: "ok" } });
  },

  list: async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const rows = await service.list(req.user!.tenant_id, req.params.id);
    if (!rows) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    return reply.send({
      ok: true,
      data: rows.map((s) => ({
        id: s.id,
        name: s.name,
        version: s.version,
        install_path: s.installPath,
        publisher: s.publisher,
        source: s.source,
        process_ids: JSON.parse(s.processIds) as number[],
        updated_at: s.updatedAt.toISOString()
      }))
    });
  }
});
