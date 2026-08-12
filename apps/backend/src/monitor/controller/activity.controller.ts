import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentTokenHash } from "../agent-auth.js";
import { activityIngestSchema } from "../service/activity.service.js";
import type { createActivityService } from "../service/activity.service.js";

const PAGE_SIZE_MAX = 100;
const activityQuerySchema = z.object({
  event_type: z.string().max(64).optional(),
  app_name: z.string().max(256).optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(50)
});
const appUsageQuerySchema = z.object({
  device_id: z.string().min(1).max(64).optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(20)
});

function safeDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

type Service = ReturnType<typeof createActivityService>;

export const createActivityController = (service: Service) => ({
  /**
   * 终端行为事件上报（agent → 后端）。
   * 2xx 语义：agent 收到任意 2xx 会清空本地缓冲，因此必须**落库成功后**才返回；
   * 落库失败一律返非 2xx，让 agent 重试。脏数据（未知 event_type / 时间戳越界）逐条拒绝
   * 但仍返 2xx —— 否则 agent 会拿着永远修不好的数据无限重传。
   */
  ingest: async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = activityIngestSchema.safeParse(req.body);
    if (!parsed.success) {
      req.log.warn({ reqId: req.id, issue: parsed.error.issues[0]?.path?.join(".") }, "monitor_activity_invalid_body");
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const body = parsed.data;
    const device = await service.findDeviceByToken(body.device_id, agentTokenHash(req));
    if (!device) return reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });

    const result = body.events.length
      ? await service.ingest(device.id, device.tenantId, body.events)
      : { received: 0, accepted: 0, duplicated: 0, rejected: 0, rejections: [] };

    try {
      await service.updatePresence(device.id);
    } catch (error) {
      req.log.warn({ reqId: req.id, device_id: device.id, err: String(error) }, "monitor_activity_presence_update_failed");
    }
    if (result.rejected > 0) {
      req.log.warn({ reqId: req.id, device_id: device.id, rejected: result.rejected, first: result.rejections[0] }, "monitor_activity_rejected_rows");
    }
    return reply.send({ ok: true, data: result });
  },

  listDeviceActivity: async (req: FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string> }>, reply: FastifyReply) => {
    const parsedQuery = activityQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const q = parsedQuery.data;
    const tenantId = req.user!.tenant_id;
    const device = await service.findDeviceForTenant(req.params.id, tenantId);
    if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const { data, total } = await service.list({
      deviceId: device.id,
      tenantId,
      eventType: q.event_type,
      appName: q.app_name,
      dateFrom: safeDate(q.date_from),
      dateTo: safeDate(q.date_to),
      page: q.page,
      pageSize: q.page_size
    });
    return reply.send({ ok: true, data, pagination: { page: q.page, page_size: q.page_size, returned: data.length, filtered_total: total } });
  },

  appUsage: async (req: FastifyRequest<{ Querystring: Record<string, string> }>, reply: FastifyReply) => {
    const parsedQuery = appUsageQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const q = parsedQuery.data;
    const tenantId = req.user!.tenant_id;
    if (q.device_id) {
      const device = await service.findDeviceForTenant(q.device_id, tenantId);
      if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    const usage = await service.aggregate({
      tenantId,
      deviceId: q.device_id,
      dateFrom: safeDate(q.date_from),
      dateTo: safeDate(q.date_to),
      page: q.page,
      pageSize: q.page_size
    });
    return reply.send({
      ok: true,
      data: usage.data,
      pagination: { page: q.page, page_size: q.page_size, returned: usage.data.length, filtered_total: usage.total },
      meta: { scanned: usage.scanned, truncated: usage.truncated, total_seconds: usage.totalSeconds }
    });
  }
});
