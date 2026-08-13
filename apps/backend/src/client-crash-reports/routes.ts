import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";

const reportSchema = z.object({
  id: z.string().uuid(),
  occurred_at: z.string().datetime(),
  type: z.enum(["main_exception", "main_rejection", "renderer_exception", "renderer_rejection", "renderer_crashed", "child_process_gone", "previous_run_crashed"]),
  process: z.string().min(1).max(64),
  error_name: z.string().max(128).optional(),
  stack: z.string().max(4000).optional(),
  reason: z.string().max(128).optional(),
  exit_code: z.number().int().optional(),
  app_version: z.string().min(1).max(128),
  platform: z.string().min(1).max(32),
  electron_version: z.string().min(1).max(32)
}).strict();
const bodySchema = z.object({ reports: z.array(reportSchema).min(1).max(20) }).strict();
const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(20),
  type: reportSchema.shape.type.optional(), platform: z.string().min(1).max(32).optional(), process: z.string().min(1).max(64).optional(),
  app_version: z.string().min(1).max(128).optional(), user_id: z.string().min(1).max(128).optional()
}).strict();

/** Metadata-only crash reports. No dump, message body, chat data, token or URL is accepted. */
export async function clientCrashReportRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();
  app.post("/client-crash-reports", { preHandler: requireAuth }, async (req, reply) => {
    const { reports } = bodySchema.parse(req.body);
    const user = req.user!;
    const acceptedIds: string[] = [];
    for (const report of reports) {
      try {
        await prisma.clientCrashReport.create({
          data: {
            id: report.id,
            tenantId: user.tenant_id,
            userId: user.sub,
            type: report.type,
            process: report.process,
            errorName: report.error_name,
            stack: report.stack,
            reason: report.reason,
            exitCode: report.exit_code,
            appVersion: report.app_version,
            platform: report.platform,
            electronVersion: report.electron_version,
            occurredAt: new Date(report.occurred_at)
          }
        });
        acceptedIds.push(report.id);
      } catch (error) {
        // A duplicate UUID means this report was accepted before a client-side retry.
        if ((error as { code?: string }).code === "P2002") acceptedIds.push(report.id);
        else throw error;
      }
    }
    return reply.status(201).send({ ok: true, data: { accepted_ids: acceptedIds } });
  });

  app.get("/client-crash-reports", { preHandler: [requireAuth, requirePermission("AUDIT_READ")] }, async (req, reply) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const q = parsed.data; const user = req.user!;
    if (user.role === "Agent" && q.user_id && q.user_id !== user.sub) return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    const where = {
      tenantId: user.tenant_id, ...(user.role === "Agent" ? { userId: user.sub } : {}), ...(q.user_id && user.role !== "Agent" ? { userId: q.user_id } : {}),
      ...(q.type ? { type: q.type } : {}), ...(q.platform ? { platform: q.platform } : {}), ...(q.process ? { process: q.process } : {}), ...(q.app_version ? { appVersion: q.app_version } : {})
    };
    const [total, rows] = await Promise.all([prisma.clientCrashReport.count({ where }), prisma.clientCrashReport.findMany({ where, orderBy: { occurredAt: "desc" }, skip: (q.page - 1) * q.page_size, take: q.page_size })]);
    return reply.send({
      ok: true,
      data: rows.map((row) => ({
        id: row.id,
        occurred_at: row.occurredAt.toISOString(),
        received_at: row.receivedAt.toISOString(),
        user_id: row.userId,
        type: row.type,
        process: row.process,
        error_name: row.errorName,
        reason: row.reason,
        stack: row.stack,
        exit_code: row.exitCode,
        app_version: row.appVersion,
        platform: row.platform,
        electron_version: row.electronVersion
      })),
      pagination: { page: q.page, page_size: q.page_size, returned: rows.length, filtered_total: total }
    });
  });
}
