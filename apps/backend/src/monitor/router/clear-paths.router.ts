import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createClearPathsController } from "../controller/clear-paths.controller.js";
import { createClearPathsService } from "../service/clear-paths.service.js";

export const registerClearPathsRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createClearPathsController(createClearPathsService());
  app.get("/monitor/clear-paths", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, controller.getAdmin);
  app.put("/monitor/clear-paths", { preHandler: [requireAuth, requirePermission("SETTINGS_UPDATE")] }, controller.updateAdmin);
};
