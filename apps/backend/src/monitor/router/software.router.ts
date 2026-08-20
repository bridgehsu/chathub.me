import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createSoftwareController } from "../controller/software.controller.js";
import { createSoftwareService } from "../service/software.service.js";

export const registerSoftwareRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createSoftwareController(createSoftwareService());
  app.post("/monitor/agent/software-inventory", controller.ingestInventory);
  app.get<{ Params: { id: string } }>(
    "/monitor/devices/:id/software",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.list
  );
  app.post<{ Params: { id: string } }>(
    "/monitor/devices/:id/software/register",
    { preHandler: [requireAuth, requirePermission("MONITOR_COMMAND_WRITE")] },
    controller.registerFromFiles
  );
};
