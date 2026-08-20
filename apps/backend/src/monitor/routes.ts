import type { FastifyInstance } from "fastify";
import { registerActivityRoutes } from "./router/activity.router.js";
import { registerAppControlRoutes } from "./router/app-control.router.js";
import { registerClearPathsRoutes } from "./router/clear-paths.router.js";
import { registerCommandRoutes } from "./router/command.router.js";
import { registerDeviceRoutes } from "./router/device.router.js";
import { registerFileRoutes } from "./router/file.router.js";
import { registerScanConfigRoutes } from "./router/scan-config.router.js";
import { registerSoftwareRoutes } from "./router/software.router.js";
import { registerWhitelistRoutes } from "./router/whitelist.router.js";

/**
 * 终端监控 API 总入口。管理端统一使用既有 JWT/RBAC；agent 使用每设备 token。
 * 各子模块：device / activity / software / file / command / scan-config / clear-paths / app-control / whitelist。
 */
export async function monitorRoutes(app: FastifyInstance): Promise<void> {
  await registerScanConfigRoutes(app);
  await registerClearPathsRoutes(app);
  await registerWhitelistRoutes(app);
  await registerAppControlRoutes(app);
  await registerDeviceRoutes(app);
  await registerCommandRoutes(app);
  await registerActivityRoutes(app);
  await registerSoftwareRoutes(app);
  await registerFileRoutes(app);
}
