import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import type { createDeviceService } from "../service/device.service.js";

const registerSchema = z.object({
  tenant_id: z.string().min(1).max(64), machine_id: z.string().min(1).max(256),
  name: z.string().min(1).max(128), os: z.string().max(64).optional(),
  version: z.string().max(128).optional(), ip_address: z.string().max(64).optional()
}).strict();

const desktopSessionUserSchema = z.object({
  user_id: z.string().min(1).max(128),
  username: z.string().max(128).optional(),
  nickname: z.string().max(128).optional(),
  role: z.string().max(64).optional(),
  tenant_id: z.string().max(64).optional()
}).strict();

const desktopSessionSchema = z.object({
  state: z.enum(["logged_in", "logged_out"]),
  last_user: desktopSessionUserSchema.optional(),
  session_updated_at: z.string().max(64).optional(),
  logged_out_at: z.string().max(64).optional()
}).strict();

const heartbeatSchema = z.object({
  device_id: z.string().min(1).max(64),
  desktop_session: desktopSessionSchema.optional()
}).strict();

type Service = ReturnType<typeof createDeviceService>;

export const createDeviceController = (service: Service) => ({
  list: async (request: FastifyRequest<{ Querystring: { page?: string; page_size?: string; keyword?: string; status?: string } }>, reply: FastifyReply) => {
    const result = await service.list(request.user!.tenant_id, request.query);
    return reply.send({ ok: true, ...result });
  },
  remove: async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const user = request.user!;
    const data = await service.remove(user.tenant_id, user, request.params.id, { ip: request.ip, userAgent: String(request.headers["user-agent"] ?? "") });
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data });
  },
  listOnline: async (request: FastifyRequest, reply: FastifyReply) => reply.send({ ok: true, data: await service.listOnline(request.user!.tenant_id) }),

  agentRegister: async (request: FastifyRequest, reply: FastifyReply) => {
    const data = await service.agentRegister(registerSchema.parse(request.body));
    if (!data) return reply.status(404).send({ ok: false, error: "tenant_not_found", reqId: request.id });
    return reply.status(201).send({ ok: true, data });
  },

  agentHeartbeat: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = heartbeatSchema.parse(request.body);
    if (!await service.agentHeartbeat(body.device_id, agentTokenHash(request), body.desktop_session)) {
      return reply.status(401).send({ ok: false, error: "unauthorized", reqId: request.id });
    }
    return reply.send({ ok: true, data: { status: "ok" } });
  }
});
