import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { createClearPathsService } from "../service/clear-paths.service.js";

const clearPathsSchema = z
  .object({
    macos_paths: z.array(z.string().min(1).max(1024)).max(100),
    windows_paths: z.array(z.string().min(1).max(1024)).max(100)
  })
  .strict();

type ClearPathsService = ReturnType<typeof createClearPathsService>;

export const createClearPathsController = (service: ClearPathsService) => ({
  getAdmin: async (request: FastifyRequest, reply: FastifyReply) =>
    reply.send({ ok: true, data: await service.read(request.user!.tenant_id) }),

  updateAdmin: async (request: FastifyRequest, reply: FastifyReply) => {
    const config = clearPathsSchema.parse(request.body);
    const user = request.user!;
    try {
      return reply.send({ ok: true, data: await service.save(user.tenant_id, user.sub, config) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "invalid_clear_paths";
      return reply.status(400).send({ ok: false, error: "invalid_clear_paths", message, reqId: request.id });
    }
  }
});
