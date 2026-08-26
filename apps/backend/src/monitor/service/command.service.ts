import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";
import { validateClearPath } from "../clear-paths.js";
import {
  decodeMonitorCommand,
  encodeMonitorCommand,
  isWipeAllCommand,
  WIPE_ALL_ACTIVE_STATUSES
} from "../commands.js";
import { createClearPathsService } from "./clear-paths.service.js";
import { selectClearPaths } from "../clear-paths.js";

const PAGE_SIZE_MAX = 100;
const pageNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** 查询各设备是否存在进行中的 wipe_all（pending / running）。 */
export const loadActiveWipeAllByDeviceIds = async (
  prisma: PrismaClient,
  deviceIds: string[]
): Promise<Map<string, "pending" | "running">> => {
  if (deviceIds.length === 0) return new Map();
  const rows = await prisma.monitorCommand.findMany({
    where: {
      deviceId: { in: deviceIds },
      status: { in: [...WIPE_ALL_ACTIVE_STATUSES] }
    },
    select: { deviceId: true, command: true, status: true },
    orderBy: { createdAt: "desc" }
  });
  const out = new Map<string, "pending" | "running">();
  for (const row of rows) {
    if (out.has(row.deviceId) || !isWipeAllCommand(row.command)) continue;
    if (row.status === "pending" || row.status === "running") {
      out.set(row.deviceId, row.status);
    }
  }
  return out;
};

const findActiveWipeAll = async (prisma: PrismaClient, deviceId: string) => {
  const rows = await prisma.monitorCommand.findMany({
    where: {
      deviceId,
      status: { in: [...WIPE_ALL_ACTIVE_STATUSES] }
    },
    select: { command: true, status: true },
    orderBy: { createdAt: "desc" },
    take: 20
  });
  return rows.find((row) => isWipeAllCommand(row.command)) ?? null;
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
  const payload = decodeMonitorCommand(command.command);
  return {
    id: command.id,
    device_id: command.deviceId,
    type: payload?.type ?? "unsupported",
    paths: payload && payload.type === "delete_paths" ? payload.paths : [],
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
      const payload = decodeMonitorCommand(command.command);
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
      paths: payload.type === "delete_paths" ? payload.paths : []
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
    input: {
      deviceId: string;
      type: "delete_paths" | "wipe_all" | "scan_software" | "scan_files";
      paths?: string[];
    },
    audit: { ip: string; userAgent: string }
  ) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id: input.deviceId, tenantId } });
    if (!device) return { kind: "not_found" as const };

    let encoded: string;
    if (input.type === "scan_software") {
      encoded = encodeMonitorCommand({ type: "scan_software" });
    } else if (input.type === "scan_files") {
      encoded = encodeMonitorCommand({ type: "scan_files" });
    } else if (input.type === "wipe_all") {
      if (device.os !== "windows") return { kind: "unsupported_os" as const };
      const active = await findActiveWipeAll(prisma, device.id);
      if (active) {
        return {
          kind: "clear_in_progress" as const,
          status: active.status as "pending" | "running"
        };
      }
      encoded = encodeMonitorCommand({ type: "wipe_all" });
    } else if (input.paths && input.paths.length > 0) {
      for (const path of input.paths) {
        const error = validateClearPath(path, "windows");
        if (error) return { kind: "invalid_path" as const, error: `${path}: ${error}` };
        const known = await prisma.monitorFile.findFirst({
          where: { deviceId: device.id, path },
          select: { id: true }
        });
        if (!known) return { kind: "path_not_in_file_list" as const, error: path };
      }
      encoded = encodeMonitorCommand({ type: "delete_paths", paths: input.paths });
    } else {
      // 设备「清除」已改为 wipe_all；无 paths 的 delete_paths 保留兼容，仍读租户路径
      const config = await createClearPathsService(prisma).read(tenantId);
      const selected = selectClearPaths(device.os, config);
      if (selected.platform === "unsupported") return { kind: "unsupported_os" as const };
      if (selected.paths.length === 0) return { kind: "empty_paths" as const };
      encoded = encodeMonitorCommand({ type: "delete_paths", paths: selected.paths });
    }

    const command = await prisma.monitorCommand.create({
      data: {
        tenantId: device.tenantId,
        deviceId: device.id,
        command: encoded
      }
    });
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_COMMAND_CREATED",
      resourceType: "monitor_command",
      resourceId: command.id,
      metadata: { success: true, status: "pending", type: input.type },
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
