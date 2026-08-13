import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import type { createNetworkPolicyService } from "../service/network-policy.service.js";

const ruleSchema = z
  .object({
    id: z.string().min(1).max(128),
    action: z.enum(["allow", "block", "audit"]),
    application_path: z.string().min(1).max(1024).optional(),
    application_exe_name: z.string().min(1).max(256).optional(),
    domains: z.array(z.string().min(1).max(253)).max(100).default([]),
    ports: z.array(z.number().int().min(1).max(65535)).max(100).default([]),
    block_all_network: z.boolean().default(false)
  })
  .strict()
  .refine((rule) => Boolean(rule.application_path || rule.application_exe_name), {
    message: "application_path or application_exe_name is required"
  });
const policySchema = z
  .object({
    name: z.string().min(1).max(128),
    description: z.string().max(500).optional(),
    enabled: z.boolean().default(true),
    rules: z.array(ruleSchema).length(1, "a policy must contain exactly one rule")
  })
  .strict();
const updateSchema = policySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "at least one field is required" });
const statusSchema = z
  .object({
    device_id: z.string().min(1).max(64),
    version: z.string().max(128),
    status: z.enum(["success", "failed"]),
    rule_count: z.number().int().min(0).max(100_000),
    last_error: z.string().max(2000).optional()
  })
  .strict();
type Service = ReturnType<typeof createNetworkPolicyService>;

const auditContext = (request: FastifyRequest) => ({
  ip: request.ip,
  userAgent: String(request.headers["user-agent"] ?? "")
});

export const createNetworkPolicyController = (service: Service) => ({
  list: async (request: FastifyRequest, reply: FastifyReply) =>
    reply.send({ ok: true, data: await service.list(request.user!.tenant_id) }),
  create: async (request: FastifyRequest, reply: FastifyReply) => {
    const data = await service.create(
      request.user!.tenant_id,
      request.user!,
      policySchema.parse(request.body),
      auditContext(request)
    );
    return reply.status(201).send({ ok: true, data });
  },
  update: async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const data = await service.update(
      request.user!.tenant_id,
      request.user!,
      request.params.id,
      updateSchema.parse(request.body),
      auditContext(request)
    );
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data });
  },
  remove: async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const user = request.user!;
    const data = await service.remove(
      user.tenant_id,
      user,
      request.params.id,
      auditContext(request)
    );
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
    return reply.send({ ok: true, data: { version: result.version, rules: result.rules } });
  },
  saveAgentStatus: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = statusSchema.parse(request.body);
    const saved = await service.saveAgentStatus({
      deviceId: body.device_id,
      tokenHash: agentTokenHash(request),
      version: body.version,
      status: body.status,
      ruleCount: body.rule_count,
      lastError: body.last_error
    });
    if (!saved)
      return reply.status(401).send({ ok: false, error: "unauthorized", reqId: request.id });
    return reply.send({ ok: true, data: { status: "ok" } });
  }
});
