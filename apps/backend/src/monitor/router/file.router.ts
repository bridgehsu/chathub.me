import type { FastifyInstance } from "fastify";
import { requireAuth } from "../../auth/middleware.js";
import { requirePermission } from "../../rbac/middleware.js";
import { createFileController } from "../controller/file.controller.js";
import { createFileService } from "../service/file.service.js";

export async function registerFileRoutes(app: FastifyInstance): Promise<void> {
  const controller = createFileController(createFileService());
  app.post("/monitor/agent/file-inventory", controller.ingest);
  app.get<{
    Params: { id: string };
    Querystring: { page?: string; page_size?: string; keyword?: string; kind?: string };
  }>(
    "/monitor/devices/:id/files",
    { preHandler: [requireAuth, requirePermission("MONITOR_READ")] },
    controller.list
  );
}
