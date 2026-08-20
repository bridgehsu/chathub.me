import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import type { createWhitelistService } from "../service/whitelist.service.js";

const globalSchema = z
  .object({
    enabled: z.boolean().default(true),
    paths: z.array(z.string().min(1).max(1024)).max(500),
    push: z.boolean().optional()
  })
  .strict();

const addSchema = z
  .object({
    software_ids: z.array(z.string().min(1).max(64)).min(1).max(500),
    push: z.boolean().optional()
  })
  .strict();

const removeSchema = z
  .object({
    ids: z.array(z.string().min(1).max(64)).min(1).max(500),
    push: z.boolean().optional()
  })
  .strict();

type Service = ReturnType<typeof createWhitelistService>;

const auditContext = (request: FastifyRequest) => ({
  ip: request.ip,
  userAgent: String(request.headers["user-agent"] ?? "")
});

export const createWhitelistController = (service: Service) => ({
  getGlobal: async (request: FastifyRequest, reply: FastifyReply) =>
    reply.send({ ok: true, data: await service.getGlobal(request.user!.tenant_id) }),

  saveGlobal: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = globalSchema.parse(request.body);
    const data = await service.saveGlobal(
      request.user!.tenant_id,
      request.user!,
      body,
      auditContext(request)
    );
    return reply.send({ ok: true, data });
  },

  listDevice: async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const data = await service.listDevice(request.user!.tenant_id, request.params.id);
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data });
  },

  addFromSoftware: async (
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) => {
    const body = addSchema.parse(request.body);
    const result = await service.addFromSoftware(
      request.user!.tenant_id,
      request.user!,
      request.params.id,
      body.software_ids,
      { push: body.push },
      auditContext(request)
    );
    if (result.kind === "not_found")
      return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    if (result.kind === "empty")
      return reply.status(400).send({
        ok: false,
        error: "no_eligible_software",
        message: "请勾选带安装路径的软件",
        reqId: request.id
      });
    return reply.send({
      ok: true,
      data: { added: result.added, created: result.created, pushed: result.pushed }
    });
  },

  removeDeviceEntries: async (
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) => {
    const body = removeSchema.parse(request.body);
    const data = await service.removeDeviceEntries(
      request.user!.tenant_id,
      request.user!,
      request.params.id,
      body.ids,
      { push: body.push },
      auditContext(request)
    );
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data });
  },

  pushDevice: async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const data = await service.pushDevice(request.user!.tenant_id, request.params.id);
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data });
  },

  getAgentPolicy: async (
    request: FastifyRequest<{ Querystring: { device_id?: string } }>,
    reply: FastifyReply
  ) => {
    const deviceId = request.query.device_id;
    if (!deviceId)
      return reply.status(400).send({ ok: false, error: "device_id_required", reqId: request.id });
    const result = await service.getAgentPolicy(deviceId, agentTokenHash(request));
    if (!result.authorized)
      return reply.status(401).send({ ok: false, error: "unauthorized", reqId: request.id });
    return reply.send({
      ok: true,
      data: {
        version: result.version,
        mode: result.mode,
        global_paths: result.global_paths,
        device_paths: result.device_paths,
        rules: result.rules
      }
    });
  }
});
