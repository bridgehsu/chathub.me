import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { createCommandService } from "../service/command.service.js";

const resultSchema = z
  .object({
    command_id: z.string().min(1).max(64),
    output: z.string().max(100_000).default(""),
    exit_code: z.number().int()
  })
  .strict();
const createSchema = z
  .object({
    device_id: z.string().min(1).max(64),
    type: z.enum(["delete_paths", "wipe_all", "scan_software", "scan_files"]),
    paths: z.array(z.string().min(1).max(1024)).max(500).optional()
  })
  .strict();
type Service = ReturnType<typeof createCommandService>;

export const createCommandController = (service: Service) => ({
  pullPending: async (
    request: FastifyRequest<{ Querystring: { device_id?: string } }>,
    reply: FastifyReply
  ) => {
    const deviceId = request.query.device_id;
    if (!deviceId)
      return reply.status(400).send({ ok: false, error: "device_id_required", reqId: request.id });
    const data = await service.pullPending(deviceId);
    if (!data) return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data });
  },
  saveResult: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = resultSchema.parse(request.body);
    if (!(await service.saveResult(body.command_id, body.output, body.exit_code)))
      return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    return reply.send({ ok: true, data: { status: "ok" } });
  },
  create: async (request: FastifyRequest, reply: FastifyReply) => {
    const body = createSchema.parse(request.body);
    const user = request.user!;
    const result = await service.create(
      user.tenant_id,
      user,
      { deviceId: body.device_id, type: body.type, paths: body.paths },
      { ip: request.ip, userAgent: String(request.headers["user-agent"] ?? "") }
    );
    if (result.kind === "not_found")
      return reply.status(404).send({ ok: false, error: "not_found", reqId: request.id });
    if (result.kind === "unsupported_os")
      return reply.status(400).send({ ok: false, error: "unsupported_os", reqId: request.id });
    if (result.kind === "empty_paths")
      return reply.status(400).send({ ok: false, error: "clear_paths_empty", reqId: request.id });
    if (result.kind === "clear_in_progress")
      return reply.status(409).send({
        ok: false,
        error: "clear_in_progress",
        message: "该设备已有进行中的清除任务，请等待完成后再试。",
        data: { status: result.status },
        reqId: request.id
      });
    if (result.kind === "invalid_path" || result.kind === "path_not_in_file_list")
      return reply.status(400).send({
        ok: false,
        error: result.kind,
        message: result.error,
        reqId: request.id
      });
    return reply.status(201).send({ ok: true, data: result.data });
  },
  list: async (
    request: FastifyRequest<{ Querystring: { page?: string; page_size?: string } }>,
    reply: FastifyReply
  ) => reply.send({ ok: true, ...(await service.list(request.user!.tenant_id, request.query)) })
});
