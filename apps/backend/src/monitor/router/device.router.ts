import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createDeviceController } from "../controller/device.controller.js";
import { createDeviceService } from "../service/device.service.js";

export const registerDeviceRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createDeviceController(createDeviceService());
  app.get<{ Querystring: { page?: string; page_size?: string; keyword?: string; status?: string } }>("/monitor/devices", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, controller.list);
  app.delete<{ Params: { id: string } }>("/monitor/devices/:id", { preHandler: [requireAuth, requirePermission("MONITOR_DEVICE_DELETE")] }, controller.remove);
  app.get("/monitor/devices/online", { preHandler: [requireAuth, requirePermission("MONITOR_READ")] }, controller.listOnline);
  app.post("/monitor/agent/register", controller.agentRegister);
  app.post("/monitor/agent/heartbeat", controller.agentHeartbeat);
};
