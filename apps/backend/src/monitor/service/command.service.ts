import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";
import { decodeDeletePathsCommand, encodeDeletePathsCommand, selectClearPaths } from "../clear-paths.js";
import { createClearPathsService } from "./clear-paths.service.js";

const PAGE_SIZE_MAX = 100;
const pageNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const toCommandDto = (command: {
  id: string;
  deviceId: string;
  command: string;
  status: string;
  output: string | null;
  exitCode: number | null;
  createdAt: Date;
  updatedAt: Date;
}) => {
  const payload = decodeDeletePathsCommand(command.command);
  return {
    id: command.id,
    device_id: command.deviceId,
    type: payload?.type ?? "unsupported",
    paths: payload?.paths ?? [],
    status: command.status,
    output: command.output,
    exit_code: command.exitCode,
    created_at: command.createdAt.toISOString(),
    updated_at: command.updatedAt.toISOString()
  };
};

export const createCommandService = (prisma: PrismaClient = getPrisma()) => ({
  pullPending: async (deviceId: string) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device) return null;
    const commands = await prisma.monitorCommand.findMany({
      where: { deviceId, status: "pending" },
      orderBy: { createdAt: "asc" },
      take: 100
    });
    const supported = [];
    const rejectedIds: string[] = [];
    for (const command of commands) {
      const payload = decodeDeletePathsCommand(command.command);
      if (payload) supported.push({ command, payload });
      else rejectedIds.push(command.id);
    }
    if (rejectedIds.length > 0) {
      await prisma.monitorCommand.updateMany({
        where: { id: { in: rejectedIds }, status: "pending" },
        data: { status: "failed", output: "unsupported command type", exitCode: 1 }
      });
    }
    if (supported.length > 0) {
      await prisma.monitorCommand.updateMany({
        where: { id: { in: supported.map((item) => item.command.id) }, status: "pending" },
        data: { status: "running" }
      });
    }
    return supported.map(({ command, payload }) => ({
      id: command.id,
      type: payload.type,
      paths: payload.paths
    }));
  },
  saveResult: async (commandId: string, output: string, exitCode: number) => {
    const command = await prisma.monitorCommand.findUnique({ where: { id: commandId } });
    if (!command) return false;
    await prisma.monitorCommand.update({
      where: { id: command.id },
      data: { output, exitCode, status: exitCode === 0 ? "success" : "failed" }
    });
    return true;
  },
  create: async (
    tenantId: string,
    user: { sub: string; role: string },
    deviceId: string,
    audit: { ip: string; userAgent: string }
  ) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id: deviceId, tenantId } });
    if (!device) return { kind: "not_found" as const };
    const config = await createClearPathsService(prisma).read(tenantId);
    const selected = selectClearPaths(device.os, config);
    if (selected.platform === "unsupported") return { kind: "unsupported_os" as const };
    if (selected.paths.length === 0) return { kind: "empty_paths" as const };
    const command = await prisma.monitorCommand.create({
      data: {
        tenantId: device.tenantId,
        deviceId: device.id,
        command: encodeDeletePathsCommand(selected.paths)
      }
    });
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_COMMAND_CREATED",
      resourceType: "monitor_command",
      resourceId: command.id,
      metadata: { success: true, status: "pending" },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return { kind: "ok" as const, data: toCommandDto(command) };
  },
  list: async (tenantId: string, query: { page?: string; page_size?: string }) => {
    const page = pageNumber(query.page, 1);
    const pageSize = Math.min(pageNumber(query.page_size, 20), PAGE_SIZE_MAX);
    const where = { tenantId };
    const [total, rows] = await Promise.all([
      prisma.monitorCommand.count({ where }),
      prisma.monitorCommand.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);
    return {
      data: rows.map(toCommandDto),
      pagination: { page, page_size: pageSize, returned: rows.length, filtered_total: total }
    };
  }
});
