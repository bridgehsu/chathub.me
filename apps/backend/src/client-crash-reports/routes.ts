import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { requireAuth } from "../auth/middleware.js";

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
}
