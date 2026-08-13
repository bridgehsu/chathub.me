import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createNetworkPolicyController } from "../controller/network-policy.controller.js";
import { createNetworkPolicyService } from "../service/network-policy.service.js";

export const registerNetworkPolicyRoutes = async (app: FastifyInstance): Promise<void> => {
  const controller = createNetworkPolicyController(createNetworkPolicyService());
  app.get(
    "/monitor/network-policies",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.list
  );
  app.post(
    "/monitor/network-policies",
    { preHandler: [requireAuth, requirePermission("MONITOR_NETWORK_POLICY_WRITE")] },
    controller.create
  );
  app.patch<{ Params: { id: string } }>(
    "/monitor/network-policies/:id",
    { preHandler: [requireAuth, requirePermission("MONITOR_NETWORK_POLICY_WRITE")] },
    controller.update
  );
  app.delete<{ Params: { id: string } }>(
    "/monitor/network-policies/:id",
    { preHandler: [requireAuth, requirePermission("MONITOR_NETWORK_POLICY_WRITE")] },
    controller.remove
  );
  app.get<{ Querystring: { device_id?: string } }>(
    "/monitor/agent/network-policy",
    controller.getAgentPolicy
  );
  app.post("/monitor/agent/network-policy/status", controller.saveAgentStatus);
};
