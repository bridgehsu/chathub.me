import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { hashForLookup } from "../../common/utils/encryption.js";
import { getPrisma } from "../../common/db.js";
import { loadActiveWipeAllByDeviceIds } from "./command.service.js";

const PAGE_SIZE_MAX = 100;
/** Agent 默认心跳 30s；连续约 3 次未上报则视为离线。 */
export const MONITOR_DEVICE_OFFLINE_AFTER_MS = 90_000;

const pageNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const offlineCutoff = (now = Date.now()) => new Date(now - MONITOR_DEVICE_OFFLINE_AFTER_MS);

export const resolveMonitorDeviceStatus = (
  lastSeenAt: Date,
  now = Date.now()
): "online" | "offline" =>
  now - lastSeenAt.getTime() <= MONITOR_DEVICE_OFFLINE_AFTER_MS ? "online" : "offline";

const toDeviceDto = (
  device: {
    id: string;
    machineId: string;
    name: string;
    os: string | null;
    version: string | null;
    ipAddress: string | null;
    status: string;
    lastSeenAt: Date;
    createdAt: Date;
    appControlVersion: string | null;
    appControlRuleCount: number | null;
    appControlAppliedAt: Date | null;
    appControlEngine: string | null;
    appControlError: string | null;
    desktopSessionState: string | null;
    lastDesktopUserId: string | null;
    lastDesktopUsername: string | null;
    lastDesktopNickname: string | null;
    lastDesktopUserRole: string | null;
    desktopUserUpdatedAt: Date | null;
    desktopLoggedOutAt: Date | null;
  },
  clearStatus: "pending" | "running" | null = null
) => ({
  id: device.id,
  machine_id: device.machineId,
  name: device.name,
  os: device.os,
  version: device.version,
  ip_address: device.ipAddress,
  status: resolveMonitorDeviceStatus(device.lastSeenAt),
  last_seen_at: device.lastSeenAt.toISOString(),
  created_at: device.createdAt.toISOString(),
  app_control_version: device.appControlVersion,
  app_control_rule_count: device.appControlRuleCount,
  app_control_applied_at: device.appControlAppliedAt?.toISOString() ?? null,
  app_control_engine: device.appControlEngine,
  app_control_error: device.appControlError,
  desktop_session_state: device.desktopSessionState,
  last_desktop_user_id: device.lastDesktopUserId,
  last_desktop_username: device.lastDesktopUsername,
  last_desktop_nickname: device.lastDesktopNickname,
  last_desktop_user_role: device.lastDesktopUserRole,
  desktop_user_updated_at: device.desktopUserUpdatedAt?.toISOString() ?? null,
  desktop_logged_out_at: device.desktopLoggedOutAt?.toISOString() ?? null,
  clear_in_progress: clearStatus !== null,
  clear_status: clearStatus
});

const markStaleDevicesOffline = async (prisma: PrismaClient, tenantId?: string) => {
  await prisma.monitorDevice.updateMany({
    where: {
      status: "online",
      lastSeenAt: { lt: offlineCutoff() },
      ...(tenantId ? { tenantId } : {})
    },
    data: { status: "offline" }
  });
};

export const createDeviceService = (prisma: PrismaClient = getPrisma()) => ({
  list: async (
    tenantId: string,
    query: { page?: string; page_size?: string; keyword?: string; status?: string }
  ) => {
    await markStaleDevicesOffline(prisma, tenantId);
    const page = pageNumber(query.page, 1);
    const pageSize = Math.min(pageNumber(query.page_size, 20), PAGE_SIZE_MAX);
    const keyword = query.keyword?.trim();
    const status = query.status === "online" || query.status === "offline" ? query.status : undefined;
    const cutoff = offlineCutoff();
    const where = {
      tenantId,
      ...(keyword ? { name: { contains: keyword, mode: "insensitive" as const } } : {}),
      ...(status === "online"
        ? { lastSeenAt: { gte: cutoff } }
        : status === "offline"
          ? { lastSeenAt: { lt: cutoff } }
          : {})
    };
    const [total, rows] = await Promise.all([
      prisma.monitorDevice.count({ where }),
      prisma.monitorDevice.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);
    const activeClears = await loadActiveWipeAllByDeviceIds(
      prisma,
      rows.map((row) => row.id)
    );
    return {
      data: rows.map((row) => toDeviceDto(row, activeClears.get(row.id) ?? null)),
      pagination: { page, page_size: pageSize, returned: rows.length, filtered_total: total }
    };
  },
  remove: async (
    tenantId: string,
    user: { sub: string; role: string },
    id: string,
    audit: { ip: string; userAgent: string }
  ) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id, tenantId } });
    if (!device) return null;
    await prisma.monitorDevice.delete({ where: { id: device.id } });
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_DEVICE_DELETED",
      resourceType: "monitor_device",
      resourceId: device.id,
      metadata: { success: true },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return { id: device.id, status: "deleted" };
  },
  listOnline: async (tenantId: string) => {
    await markStaleDevicesOffline(prisma, tenantId);
    return (
      await prisma.monitorDevice.findMany({
        where: { tenantId, lastSeenAt: { gte: offlineCutoff() } },
        orderBy: { name: "asc" }
      })
    ).map((device) => ({
      id: device.id,
      name: device.name,
      ip_address: device.ipAddress,
      os: device.os
    }));
  },

  agentRegister: async (body: {
    tenant_id: string;
    machine_id: string;
    name: string;
    os?: string;
    version?: string;
    ip_address?: string;
  }) => {
    const tenant = await prisma.tenant.findUnique({
      where: { id: body.tenant_id },
      select: { id: true }
    });
    if (!tenant) return null;
    const rawToken = randomBytes(32).toString("base64url");
    const now = new Date();
    const device = await prisma.monitorDevice.upsert({
      where: { tenantId_machineId: { tenantId: body.tenant_id, machineId: body.machine_id } },
      create: {
        tenantId: body.tenant_id,
        machineId: body.machine_id,
        name: body.name,
        os: body.os,
        version: body.version,
        ipAddress: body.ip_address,
        agentTokenHash: hashForLookup(rawToken),
        status: "online",
        lastSeenAt: now
      },
      update: {
        name: body.name,
        os: body.os,
        version: body.version,
        ipAddress: body.ip_address,
        agentTokenHash: hashForLookup(rawToken),
        status: "online",
        lastSeenAt: now
      }
    });
    return { id: device.id, agent_token: rawToken };
  },

  agentHeartbeat: async (
    deviceId: string,
    tokenHash: string | null,
    desktopSession?: {
      state: "logged_in" | "logged_out";
      last_user?: {
        user_id: string;
        username?: string;
        nickname?: string;
        role?: string;
        tenant_id?: string;
      };
      session_updated_at?: string;
      logged_out_at?: string;
    }
  ) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash) return false;

    const now = new Date();
    const update: {
      status: string;
      lastSeenAt: Date;
      desktopSessionState?: string;
      lastDesktopUserId?: string;
      lastDesktopUsername?: string | null;
      lastDesktopNickname?: string | null;
      lastDesktopUserRole?: string | null;
      desktopUserUpdatedAt?: Date;
      desktopLoggedOutAt?: Date | null;
    } = { status: "online", lastSeenAt: now };

    if (desktopSession?.last_user?.user_id) {
      const user = desktopSession.last_user;
      update.desktopSessionState = desktopSession.state;
      update.lastDesktopUserId = user.user_id;
      update.lastDesktopUsername = user.username?.trim() || null;
      update.lastDesktopNickname = user.nickname?.trim() || null;
      update.lastDesktopUserRole = user.role?.trim() || null;
      if (desktopSession.session_updated_at) {
        const parsed = new Date(desktopSession.session_updated_at);
        if (!Number.isNaN(parsed.getTime())) {
          update.desktopUserUpdatedAt = parsed;
        }
      }
      if (desktopSession.state === "logged_out") {
        if (desktopSession.logged_out_at) {
          const parsed = new Date(desktopSession.logged_out_at);
          update.desktopLoggedOutAt = Number.isNaN(parsed.getTime()) ? now : parsed;
        } else {
          update.desktopLoggedOutAt = now;
        }
      } else {
        update.desktopLoggedOutAt = null;
      }
    }

    await prisma.monitorDevice.update({
      where: { id: device.id },
      data: update
    });
    return true;
  }
});
