import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createScanConfigController } from "../controller/scan-config.controller.js";
import { createScanConfigService } from "../service/scan-config.service.js";

export const registerScanConfigRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createScanConfigController(createScanConfigService());
  app.get("/monitor/scan-config", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, controller.getAdmin);
  app.put("/monitor/scan-config", { preHandler: [requireAuth, requirePermission("SETTINGS_UPDATE")] }, controller.updateAdmin);
  app.get<{ Querystring: { tenant_id?: string } }>("/monitor/agent/scan-config", controller.getAgent);
};
