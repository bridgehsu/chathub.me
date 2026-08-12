import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { createScanConfigService } from "../service/scan-config.service.js";

const scanConfigSchema = z.object({
  macos_paths: z.array(z.string().min(1).max(1024)).max(100),
  windows_paths: z.array(z.string().min(1).max(1024)).max(100)
}).strict();

type ScanConfigService = ReturnType<typeof createScanConfigService>;
type AgentScanConfigRequest = FastifyRequest<{ Querystring: { tenant_id?: string } }>;

export const createScanConfigController = (service: ScanConfigService) => ({
  getAdmin: async (request: FastifyRequest, reply: FastifyReply) =>
    reply.send({ ok: true, data: await service.read(request.user!.tenant_id) }),

  updateAdmin: async (request: FastifyRequest, reply: FastifyReply) => {
    const config = scanConfigSchema.parse(request.body);
    const user = request.user!;
    return reply.send({ ok: true, data: await service.save(user.tenant_id, user.sub, config) });
  },

  getAgent: async (request: AgentScanConfigRequest, reply: FastifyReply) => {
    const tenantId = request.query.tenant_id;
    if (!tenantId) return reply.status(400).send({ ok: false, error: "tenant_id_required", reqId: request.id });
    return reply.send({ ok: true, data: await service.read(tenantId) });
  }
});
