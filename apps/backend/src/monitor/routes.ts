import type { FastifyInstance } from "fastify";
import { registerActivityRoutes } from "./router/activity.router.js";
import { registerAppControlRoutes } from "./router/app-control.router.js";
import { registerClearPathsRoutes } from "./router/clear-paths.router.js";
import { registerCommandRoutes } from "./router/command.router.js";
import { registerDeviceRoutes } from "./router/device.router.js";
import { registerScanConfigRoutes } from "./router/scan-config.router.js";
import { registerSoftwareRoutes } from "./router/software.router.js";

/**
 * 终端监控 API 总入口。管理端统一使用既有 JWT/RBAC；agent 使用每设备 token。
 * 各子模块：device / activity / software / command / scan-config / clear-paths / app-control。
 */
export async function monitorRoutes(app: FastifyInstance): Promise<void> {
  await registerScanConfigRoutes(app);
  await registerClearPathsRoutes(app);
  await registerAppControlRoutes(app);
  await registerDeviceRoutes(app);
  await registerCommandRoutes(app);
  await registerActivityRoutes(app);
  await registerSoftwareRoutes(app);
}
