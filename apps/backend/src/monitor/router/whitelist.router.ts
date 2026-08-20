import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createWhitelistController } from "../controller/whitelist.controller.js";
import { createWhitelistService } from "../service/whitelist.service.js";

export async function registerWhitelistRoutes(app: FastifyInstance): Promise<void> {
  const controller = createWhitelistController(createWhitelistService());

  app.get(
    "/monitor/whitelist/global",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.getGlobal
  );
  app.put(
    "/monitor/whitelist/global",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.saveGlobal
  );

  app.get<{ Params: { id: string } }>(
    "/monitor/devices/:id/whitelist",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.listDevice
  );
  app.post<{ Params: { id: string } }>(
    "/monitor/devices/:id/whitelist",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.addFromSoftware
  );
  app.post<{ Params: { id: string } }>(
    "/monitor/devices/:id/whitelist/remove",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.removeDeviceEntries
  );
  app.post<{ Params: { id: string } }>(
    "/monitor/devices/:id/whitelist/push",
    { preHandler: [requireAuth, requirePermission("MONITOR_APP_CONTROL_WRITE")] },
    controller.pushDevice
  );

  // Agent 拉取合并后的白名单/策略（全局 ∪ 本机）
  app.get<{ Querystring: { device_id?: string } }>(
    "/monitor/agent/application-control",
    controller.getAgentPolicy
  );
}
