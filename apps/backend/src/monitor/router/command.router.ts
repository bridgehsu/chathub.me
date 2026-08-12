import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createCommandController } from "../controller/command.controller.js";
import { createCommandService } from "../service/command.service.js";

export const registerCommandRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createCommandController(createCommandService());
  app.get<{ Querystring: { device_id?: string } }>("/monitor/agent/commands/pending", controller.pullPending);
  app.post("/monitor/agent/command-result", controller.saveResult);
  app.post("/monitor/commands", { preHandler: [requireAuth, requirePermission("MONITOR_COMMAND_WRITE")] }, controller.create);
  app.get<{ Querystring: { page?: string; page_size?: string } }>("/monitor/commands", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, controller.list);
};
