import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { loadConfig } from "../../common/config.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createActivityController } from "../controller/activity.controller.js";
import { createActivityService } from "../service/activity.service.js";

/**
 * 行为上报专用 body 上限（Fastify 默认只有 1 MiB）。
 * 一批几百条事件带上窗口标题很容易超过 1 MiB，而 413 是非 2xx → agent 永久重传、缓冲排不空。
 */
const ACTIVITY_BODY_LIMIT_BYTES = 32 * 1024 * 1024;
const RETENTION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const registerActivityRoutes = async (app: FastifyInstance): Promise<void> => {
  const service = createActivityService();
  const controller = createActivityController(service);

  app.post("/monitor/agent/activity", { bodyLimit: ACTIVITY_BODY_LIMIT_BYTES }, controller.ingest);
  app.get<{ Params: { id: string }; Querystring: Record<string, string> }>(
    "/monitor/devices/:id/activity",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.listDeviceActivity
  );
  app.get<{ Querystring: Record<string, string> }>(
    "/monitor/activity/app-usage",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.appUsage
  );

  // 行为事件保留期清理：量级远大于软件清单，不清理会无限增长。单测环境不起定时器。
  const config = loadConfig();
  if (config.NODE_ENV !== "test") {
    const sweep = async () => {
      try {
        const deleted = await service.purgeExpired(config.MONITOR_ACTIVITY_RETENTION_DAYS);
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
};
