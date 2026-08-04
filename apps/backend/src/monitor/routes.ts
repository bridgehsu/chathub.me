import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { writeAudit } from "../audit/write.js";
import { requireAuth } from "../auth/middleware.js";
import { loadConfig } from "../config.js";
import { decryptJson, encryptJson, hashForLookup } from "../crypto/encryption.js";
import { getPrisma } from "../db.js";
import { requirePermission } from "../rbac/middleware.js";
import {
  activityIngestSchema,
  aggregateAppUsage,
  ingestActivityEvents,
  listActivityEvents,
  purgeExpiredActivityEvents
} from "./activity.js";

const PAGE_SIZE_MAX = 100;
const registerSchema = z.object({
  tenant_id: z.string().min(1).max(64), machine_id: z.string().min(1).max(256),
  name: z.string().min(1).max(128), os: z.string().max(64).optional(),
  version: z.string().max(128).optional(), ip_address: z.string().max(64).optional()
}).strict();
const heartbeatSchema = z.object({ device_id: z.string().min(1).max(64) }).strict();
const commandResultSchema = z.object({ command_id: z.string().min(1).max(64), output: z.string().max(100_000).default(""), exit_code: z.number().int() }).strict();
const inventorySchema = z.object({
  device_id: z.string().min(1).max(64),
  items: z.array(z.object({ name: z.string().min(1).max(256), version: z.string().max(128).optional(), install_path: z.string().max(1024).optional(), publisher: z.string().max(256).optional(), source: z.string().max(128).optional(), process_ids: z.array(z.number().int().nonnegative()).max(1000).default([]) }).strict()).max(10_000)
}).strict();
const createCommandSchema = z.object({ device_id: z.string().min(1).max(64), command: z.string().min(1).max(10_000) }).strict();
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
const RETENTION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/**
 * 行为上报专用 body 上限（Fastify 默认只有 1 MiB）。
 * 一批几百条事件带上窗口标题很容易超过 1 MiB，而 413 是非 2xx → agent 永久重传、缓冲排不空。
 */
const ACTIVITY_BODY_LIMIT_BYTES = 32 * 1024 * 1024;

function safeDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
const scanConfigSchema = z.object({ macos_paths: z.array(z.string().min(1).max(1024)).max(100), windows_paths: z.array(z.string().min(1).max(1024)).max(100) }).strict();
const SCAN_CONFIG_KEY = "monitor.scan_config";
const DEFAULT_SCAN_CONFIG = { macos_paths: ["/Applications", "/System/Applications"], windows_paths: ["C:\\Program Files", "C:\\Program Files (x86)"] };

function agentToken(req: FastifyRequest): string | null {
  const value = req.headers["x-monitor-device-token"];
  return typeof value === "string" && value.length > 0 ? value : null;
}
function agentAuthorized(req: FastifyRequest, storedHash: string): boolean {
  const token = agentToken(req);
  return token !== null && hashForLookup(token) === storedHash;
}
function pageNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * 终端监控 API。管理端统一使用既有 JWT/RBAC；agent 使用每设备 token。
 * 当前 MVP 阶段，Agent 注册、拉取指令和回传结果接口公开；后续接入设备身份认证。
 */
export async function monitorRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();
  const readScanConfig = async (tenantId: string) => {
    const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key: SCAN_CONFIG_KEY } } });
    return row ? decryptJson<typeof DEFAULT_SCAN_CONFIG>(row.valueEncrypted) : DEFAULT_SCAN_CONFIG;
  };

  app.get("/monitor/scan-config", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => reply.send({ ok: true, data: await readScanConfig(req.user!.tenant_id) }));
  app.put("/monitor/scan-config", { preHandler: [requireAuth, requirePermission("SETTINGS_UPDATE")] }, async (req, reply) => {
    const config = scanConfigSchema.parse(req.body);
    const u = req.user!;
    await prisma.systemSetting.upsert({ where: { tenantId_key: { tenantId: u.tenant_id, key: SCAN_CONFIG_KEY } }, update: { valueEncrypted: encryptJson(config), updatedBy: u.sub }, create: { tenantId: u.tenant_id, key: SCAN_CONFIG_KEY, valueEncrypted: encryptJson(config), updatedBy: u.sub } });
    return reply.send({ ok: true, data: config });
  });
  app.get<{ Querystring: { tenant_id?: string } }>("/monitor/agent/scan-config", async (req, reply) => {
    if (!req.query.tenant_id) return reply.status(400).send({ ok: false, error: "tenant_id_required", reqId: req.id });
    return reply.send({ ok: true, data: await readScanConfig(req.query.tenant_id) });
  });

  app.post("/monitor/agent/register", async (req, reply) => {
    const body = registerSchema.parse(req.body);
    const tenant = await prisma.tenant.findUnique({ where: { id: body.tenant_id }, select: { id: true } });
    if (!tenant) return reply.status(404).send({ ok: false, error: "tenant_not_found", reqId: req.id });
    const rawToken = randomBytes(32).toString("base64url");
    const now = new Date();
    const device = await prisma.monitorDevice.upsert({
      where: { tenantId_machineId: { tenantId: body.tenant_id, machineId: body.machine_id } },
      create: { tenantId: body.tenant_id, machineId: body.machine_id, name: body.name, os: body.os, version: body.version, ipAddress: body.ip_address, agentTokenHash: hashForLookup(rawToken), status: "online", lastSeenAt: now },
      update: { name: body.name, os: body.os, version: body.version, ipAddress: body.ip_address, agentTokenHash: hashForLookup(rawToken), status: "online", lastSeenAt: now }
    });
    return reply.status(201).send({ ok: true, data: { id: device.id, agent_token: rawToken } });
  });

  app.post("/monitor/agent/heartbeat", async (req, reply) => {
    const body = heartbeatSchema.parse(req.body);
    const device = await prisma.monitorDevice.findUnique({ where: { id: body.device_id } });
    if (!device || !agentAuthorized(req, device.agentTokenHash)) return reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    await prisma.monitorDevice.update({ where: { id: device.id }, data: { status: "online", lastSeenAt: new Date() } });
    return reply.send({ ok: true, data: { status: "ok" } });
  });

  app.get<{ Querystring: { device_id?: string } }>("/monitor/agent/commands/pending", async (req, reply) => {
    const deviceId = req.query.device_id;
    if (!deviceId) return reply.status(400).send({ ok: false, error: "device_id_required", reqId: req.id });
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const commands = await prisma.monitorCommand.findMany({ where: { deviceId, status: "pending" }, orderBy: { createdAt: "asc" }, take: 100 });
    await prisma.monitorCommand.updateMany({ where: { id: { in: commands.map((c) => c.id) }, status: "pending" }, data: { status: "running" } });
    return reply.send({ ok: true, data: commands.map((c) => ({ id: c.id, command: c.command })) });
  });

  app.post("/monitor/agent/command-result", async (req, reply) => {
    const body = commandResultSchema.parse(req.body);
    const command = await prisma.monitorCommand.findUnique({ where: { id: body.command_id }, include: { device: true } });
    if (!command) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.monitorCommand.update({ where: { id: command.id }, data: { output: body.output, exitCode: body.exit_code, status: body.exit_code === 0 ? "success" : "failed" } });
    return reply.send({ ok: true, data: { status: "ok" } });
  });

  /**
   * 终端行为事件上报（agent → 后端）。
   * 2xx 语义：agent 收到任意 2xx 会清空本地缓冲，因此必须**落库成功后**才返回；
   * 落库失败一律返非 2xx，让 agent 重试。脏数据（未知 event_type / 时间戳越界）逐条拒绝
   * 但仍返 2xx —— 否则 agent 会拿着永远修不好的数据无限重传。
   * tenant_id 不从请求体取，一律由设备注册记录映射。
   */
  app.post("/monitor/agent/activity", { bodyLimit: ACTIVITY_BODY_LIMIT_BYTES }, async (req, reply) => {
    const parsed = activityIngestSchema.safeParse(req.body);
    if (!parsed.success) {
      // 走到这里说明请求结构本身不对（缺 device_id / events 非数组 / 条数超上限），agent 重试也修不好。
      // 必须记日志，否则现象只是"某台设备的缓冲永远排不空"，无从定位。
      req.log.warn({ reqId: req.id, issue: parsed.error.issues[0]?.path?.join(".") }, "monitor_activity_invalid_body");
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const body = parsed.data;
    const device = await prisma.monitorDevice.findUnique({ where: { id: body.device_id } });
    if (!device || !agentAuthorized(req, device.agentTokenHash)) return reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });

    const result = body.events.length
      ? await ingestActivityEvents(prisma, device.id, device.tenantId, body.events)
      : { received: 0, accepted: 0, duplicated: 0, rejected: 0, rejections: [] };

    // 上报即视为在线，省掉 agent 额外的心跳往返。事件已落库，这一步失败（如设备被并发删除）
    // 不能把成功的写入变成 5xx —— 否则 agent 会把已入库的数据整批重传。
    try {
      await prisma.monitorDevice.update({ where: { id: device.id }, data: { status: "online", lastSeenAt: new Date() } });
    } catch (error) {
      req.log.warn({ reqId: req.id, device_id: device.id, err: String(error) }, "monitor_activity_presence_update_failed");
    }
    if (result.rejected > 0) {
      req.log.warn({ reqId: req.id, device_id: device.id, rejected: result.rejected, first: result.rejections[0] }, "monitor_activity_rejected_rows");
    }
    return reply.send({ ok: true, data: result });
  });

  app.get<{ Params: { id: string }; Querystring: Record<string, string> }>("/monitor/devices/:id/activity", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => {
    const parsedQuery = activityQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const q = parsedQuery.data;
    const tenantId = req.user!.tenant_id;
    const device = await prisma.monitorDevice.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } });
    if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const { data, total } = await listActivityEvents(prisma, {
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
  });

  app.get<{ Querystring: Record<string, string> }>("/monitor/activity/app-usage", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => {
    const parsedQuery = appUsageQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const q = parsedQuery.data;
    const tenantId = req.user!.tenant_id;
    if (q.device_id) {
      const device = await prisma.monitorDevice.findFirst({ where: { id: q.device_id, tenantId }, select: { id: true } });
      if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    const usage = await aggregateAppUsage(prisma, {
      tenantId,
      deviceId: q.device_id,
      dateFrom: safeDate(q.date_from),
      dateTo: safeDate(q.date_to),
      page: q.page,
      pageSize: q.page_size
    });
    return reply.send({ ok: true, data: usage.data, pagination: { page: q.page, page_size: q.page_size, returned: usage.data.length, filtered_total: usage.total }, meta: { scanned: usage.scanned, truncated: usage.truncated, total_seconds: usage.totalSeconds } });
  });

  app.post("/monitor/agent/software-inventory", async (req, reply) => {
    const body = inventorySchema.parse(req.body);
    const device = await prisma.monitorDevice.findUnique({ where: { id: body.device_id } });
    if (!device || !agentAuthorized(req, device.agentTokenHash)) return reply.status(401).send({ ok: false, error: "unauthorized", reqId: req.id });
    await prisma.$transaction([
      prisma.monitorSoftware.deleteMany({ where: { deviceId: device.id } }),
      ...(body.items.length ? [prisma.monitorSoftware.createMany({ data: body.items.map((item) => ({ deviceId: device.id, name: item.name, version: item.version, installPath: item.install_path, publisher: item.publisher, source: item.source, processIds: JSON.stringify(item.process_ids) })) })] : [])
    ]);
    return reply.send({ ok: true, data: { status: "ok" } });
  });

  app.get<{ Querystring: { page?: string; page_size?: string; keyword?: string; status?: string } }>("/monitor/devices", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => {
    const page = pageNumber(req.query.page, 1);
    const pageSize = Math.min(pageNumber(req.query.page_size, 20), PAGE_SIZE_MAX);
    const keyword = req.query.keyword?.trim();
    const status = req.query.status === "online" || req.query.status === "offline" ? req.query.status : undefined;
    const where = {
      tenantId: req.user!.tenant_id,
      ...(keyword ? { name: { contains: keyword, mode: "insensitive" as const } } : {}),
      ...(status ? { status } : {})
    };
    const [total, rows] = await Promise.all([prisma.monitorDevice.count({ where }), prisma.monitorDevice.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize })]);
    return reply.send({ ok: true, data: rows.map((d) => ({ id: d.id, machine_id: d.machineId, name: d.name, os: d.os, version: d.version, ip_address: d.ipAddress, status: d.status, last_seen_at: d.lastSeenAt.toISOString(), created_at: d.createdAt.toISOString() })), pagination: { page, page_size: pageSize, returned: rows.length, filtered_total: total } });
  });

  app.delete<{ Params: { id: string } }>("/monitor/devices/:id", { preHandler: [requireAuth, requirePermission("MONITOR_DEVICE_DELETE")] }, async (req, reply) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id: req.params.id, tenantId: req.user!.tenant_id } });
    if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.monitorDevice.delete({ where: { id: device.id } });
    await writeAudit(prisma, { tenantId: req.user!.tenant_id, userId: req.user!.sub, role: req.user!.role, actionType: "MONITOR_DEVICE_DELETED", resourceType: "monitor_device", resourceId: device.id, metadata: { success: true }, ip: req.ip, userAgent: String(req.headers["user-agent"] ?? "") });
    return reply.send({ ok: true, data: { id: device.id, status: "deleted" } });
  });

  app.get("/monitor/devices/online", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => {
    const rows = await prisma.monitorDevice.findMany({ where: { tenantId: req.user!.tenant_id, status: "online" }, orderBy: { name: "asc" } });
    return reply.send({ ok: true, data: rows.map((d) => ({ id: d.id, name: d.name, ip_address: d.ipAddress, os: d.os })) });
  });

  app.get<{ Params: { id: string } }>("/monitor/devices/:id/software", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id: req.params.id, tenantId: req.user!.tenant_id }, select: { id: true } });
    if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const rows = await prisma.monitorSoftware.findMany({ where: { deviceId: device.id }, orderBy: { name: "asc" } });
    return reply.send({ ok: true, data: rows.map((s) => ({ id: s.id, name: s.name, version: s.version, install_path: s.installPath, publisher: s.publisher, source: s.source, process_ids: JSON.parse(s.processIds) as number[], updated_at: s.updatedAt.toISOString() })) });
  });

  app.post("/monitor/commands", { preHandler: [requireAuth, requirePermission("MONITOR_COMMAND_WRITE")] }, async (req, reply) => {
    const body = createCommandSchema.parse(req.body);
    const device = await prisma.monitorDevice.findFirst({ where: { id: body.device_id, tenantId: req.user!.tenant_id } });
    if (!device) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const command = await prisma.monitorCommand.create({ data: { tenantId: device.tenantId, deviceId: device.id, command: body.command } });
    await writeAudit(prisma, { tenantId: req.user!.tenant_id, userId: req.user!.sub, role: req.user!.role, actionType: "MONITOR_COMMAND_CREATED", resourceType: "monitor_command", resourceId: command.id, metadata: { success: true, status: "pending" }, ip: req.ip, userAgent: String(req.headers["user-agent"] ?? "") });
    return reply.status(201).send({ ok: true, data: { id: command.id, device_id: command.deviceId, command: command.command, status: command.status, created_at: command.createdAt.toISOString() } });
  });

  app.get<{ Querystring: { page?: string; page_size?: string } }>("/monitor/commands", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, async (req, reply) => {
    const page = pageNumber(req.query.page, 1); const pageSize = Math.min(pageNumber(req.query.page_size, 20), PAGE_SIZE_MAX);
    const where = { tenantId: req.user!.tenant_id };
    const [total, rows] = await Promise.all([prisma.monitorCommand.count({ where }), prisma.monitorCommand.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize })]);
    return reply.send({ ok: true, data: rows.map((c) => ({ id: c.id, device_id: c.deviceId, command: c.command, status: c.status, output: c.output, exit_code: c.exitCode, created_at: c.createdAt.toISOString(), updated_at: c.updatedAt.toISOString() })), pagination: { page, page_size: pageSize, returned: rows.length, filtered_total: total } });
  });

  // 行为事件保留期清理：量级远大于软件清单，不清理会无限增长。单测环境不起定时器。
  const config = loadConfig();
  if (config.NODE_ENV !== "test") {
    const sweep = async () => {
      try {
        const deleted = await purgeExpiredActivityEvents(prisma, config.MONITOR_ACTIVITY_RETENTION_DAYS);
        if (deleted > 0) app.log.info({ deleted, retention_days: config.MONITOR_ACTIVITY_RETENTION_DAYS }, "monitor_activity_retention_purged");
      } catch (error) {
        app.log.error({ err: { message: String(error) } }, "monitor_activity_retention_failed");
      }
    };
    const timer = setInterval(() => { void sweep(); }, RETENTION_SWEEP_INTERVAL_MS);
    timer.unref();
    app.addHook("onClose", async () => { clearInterval(timer); });
    void sweep();
  }
}
