import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createAppControlController } from "../controller/app-control.controller.js";
import { createAppControlService } from "../service/app-control.service.js";

export const registerAppControlRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createAppControlController(createAppControlService());
  app.get(
    "/monitor/app-control-policies",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.list
  );
  app.post(
    "/monitor/app-control-policies",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.create
  );
  app.patch<{ Params: { id: string } }>(
    "/monitor/app-control-policies/:id",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.update
  );
  app.delete<{ Params: { id: string } }>(
    "/monitor/app-control-policies/:id",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.remove
  );
  // Agent 策略拉取改由 whitelist.router 提供（全局 ∪ 本机）。
  app.post("/monitor/agent/application-control/status", controller.saveAgentStatus);
};
