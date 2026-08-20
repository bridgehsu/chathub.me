import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import type { createAppControlService } from "../service/app-control.service.js";

const ruleSchema = z
  .object({
    id: z.string().min(1).max(128),
    /** block=指定拦截；allow=白名单放行（仅专业版及以上 AppLocker） */
    action: z.enum(["block", "allow"]),
    rule_type: z.enum(["exe", "msi", "script"]).default("exe"),
    publisher: z.string().min(1).max(512).optional(),
    product_name: z.string().min(1).max(256).optional(),
    file_name: z.string().min(1).max(256).optional(),
    path: z.string().min(1).max(1024).optional()
  })
  .strict()
  .refine((rule) => Boolean(rule.publisher || rule.path), {
    message: "publisher or path is required"
  })
  .refine((rule) => rule.action === "block" || Boolean(rule.path || rule.publisher), {
    message: "allow rules require publisher or path"
  });
const policySchema = z
  .object({
    name: z.string().min(1).max(128),
    description: z.string().max(500).optional(),
    enabled: z.boolean().default(true),
    rules: z.array(ruleSchema).min(1).max(200)
  })
  .strict()
  .refine((policy) => {
    const actions = new Set(policy.rules.map((rule) => rule.action));
    return actions.size === 1;
  }, { message: "a policy cannot mix allow and block rules" });
const updateSchema = z
  .object({
    name: z.string().min(1).max(128).optional(),
    description: z.string().max(500).optional(),
    enabled: z.boolean().optional(),
    rules: z.array(ruleSchema).min(1).max(200).optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "at least one field is required" })
  .refine((value) => {
    if (!value.rules) return true;
    const actions = new Set(value.rules.map((rule) => rule.action));
    return actions.size === 1;
  }, { message: "a policy cannot mix allow and block rules" });
const statusSchema = z
  .object({
    device_id: z.string().min(1).max(64),
    version: z.string().max(128),
    status: z.enum(["success", "failed"]),
    rule_count: z.number().int().min(0).max(100_000),
    engine: z.enum(["applocker", "ntfs"]).optional(),
    last_error: z.string().max(2000).optional()
  })
  .strict();
type Service = ReturnType<typeof createAppControlService>;

const auditContext = (request: FastifyRequest) => ({
  ip: request.ip,
  userAgent: String(request.headers["user-agent"] ?? "")
});

export const createAppControlController = (service: Service) => ({
  list: async (request: FastifyRequest, reply: FastifyReply) =>
    reply.send({ ok: true, data: await service.list(request.user!.tenant_id) }),
  create: async (request: FastifyRequest, reply: FastifyReply) => {
    const data = await service.create(
      request.user!.tenant_id,
      request.user!,
      policySchema.parse(request.body),
      auditContext(request)
    );
    if (!data) return reply.status(409).send({ ok: false, error: "conflict", reqId: request.id });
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
    if ("conflict" in data) return reply.status(409).send({ ok: false, error: "conflict", reqId: request.id });
    return reply.send({ ok: true, data });
  },
  remove: async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const user = request.user!;
    const data = await service.remove(user.tenant_id, user, request.params.id, auditContext(request));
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
      data: { version: result.version, mode: result.mode, rules: result.rules }
    });
  },
  saveAgentStatus: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = statusSchema.parse(request.body);
    const saved = await service.saveAgentStatus({
      deviceId: body.device_id,
      tokenHash: agentTokenHash(request),
      version: body.version,
      status: body.status,
      ruleCount: body.rule_count,
      engine: body.engine,
      lastError: body.last_error
    });
    if (!saved)
      return reply.status(401).send({ ok: false, error: "unauthorized", reqId: request.id });
    return reply.send({ ok: true, data: { status: "ok" } });
  }
});
