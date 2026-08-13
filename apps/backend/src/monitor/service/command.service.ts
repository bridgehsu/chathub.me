import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";

const PAGE_SIZE_MAX = 100;
const pageNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const createCommandService = (prisma: PrismaClient = getPrisma()) => ({
  pullPending: async (deviceId: string) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device) return null;
    const commands = await prisma.monitorCommand.findMany({ where: { deviceId, status: "pending" }, orderBy: { createdAt: "asc" }, take: 100 });
    await prisma.monitorCommand.updateMany({ where: { id: { in: commands.map((command) => command.id) }, status: "pending" }, data: { status: "running" } });
    return commands.map((command) => ({ id: command.id, command: command.command }));
  },
  saveResult: async (commandId: string, output: string, exitCode: number) => {
    const command = await prisma.monitorCommand.findUnique({ where: { id: commandId } });
    if (!command) return false;
    await prisma.monitorCommand.update({ where: { id: command.id }, data: { output, exitCode, status: exitCode === 0 ? "success" : "failed" } });
    return true;
  },
  create: async (tenantId: string, user: { sub: string; role: string }, deviceId: string, commandText: string, audit: { ip: string; userAgent: string }) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id: deviceId, tenantId } });
    if (!device) return null;
    const command = await prisma.monitorCommand.create({ data: { tenantId: device.tenantId, deviceId: device.id, command: commandText } });
    await writeAudit(prisma, { tenantId, userId: user.sub, role: user.role, actionType: "MONITOR_COMMAND_CREATED", resourceType: "monitor_command", resourceId: command.id, metadata: { success: true, status: "pending" }, ip: audit.ip, userAgent: audit.userAgent });
    return { id: command.id, device_id: command.deviceId, command: command.command, status: command.status, created_at: command.createdAt.toISOString() };
  },
  list: async (tenantId: string, query: { page?: string; page_size?: string }) => {
    const page = pageNumber(query.page, 1);
    const pageSize = Math.min(pageNumber(query.page_size, 20), PAGE_SIZE_MAX);
    const where = { tenantId };
    const [total, rows] = await Promise.all([prisma.monitorCommand.count({ where }), prisma.monitorCommand.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize })]);
    return { data: rows.map((command) => ({ id: command.id, device_id: command.deviceId, command: command.command, status: command.status, output: command.output, exit_code: command.exitCode, created_at: command.createdAt.toISOString(), updated_at: command.updatedAt.toISOString() })), pagination: { page, page_size: pageSize, returned: rows.length, filtered_total: total } };
  }
});
