import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";
import { decryptJson, encryptJson } from "../../common/utils/encryption.js";
import { encodeMonitorCommand } from "../commands.js";

const GLOBAL_KEY = "monitor.global_whitelist";

export type GlobalWhitelistConfig = {
  enabled: boolean;
  paths: string[];
};

const defaultGlobal = (): GlobalWhitelistConfig => ({ enabled: false, paths: [] });

const normalizePaths = (paths: unknown): string[] => {
  if (!Array.isArray(paths)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of paths) {
    if (typeof item !== "string") continue;
    const path = item.trim();
    if (!path) continue;
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(path);
  }
  return out;
};

const toAllowRule = (id: string, path: string) => ({
  id,
  action: "allow" as const,
  rule_type: "exe" as const,
  path
});

export const createWhitelistService = (prisma: PrismaClient = getPrisma()) => {
  const readGlobal = async (tenantId: string): Promise<GlobalWhitelistConfig> => {
    const row = await prisma.systemSetting.findUnique({
      where: { tenantId_key: { tenantId, key: GLOBAL_KEY } }
    });
    if (!row) return defaultGlobal();
    const value = decryptJson<Partial<GlobalWhitelistConfig>>(row.valueEncrypted);
    return {
      enabled: Boolean(value.enabled),
      paths: normalizePaths(value.paths)
    };
  };

  const enqueueApply = async (tenantId: string, deviceIds: string[]) => {
    if (deviceIds.length === 0) return 0;
    const encoded = encodeMonitorCommand({ type: "apply_whitelist" });
    await prisma.monitorCommand.createMany({
      data: deviceIds.map((deviceId) => ({
        tenantId,
        deviceId,
        command: encoded
      }))
    });
    return deviceIds.length;
  };

  const buildMerged = async (deviceId: string, tokenHash: string | null) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash) {
      return { authorized: false as const };
    }
    const global = await readGlobal(device.tenantId);
    const deviceRows = await prisma.monitorDeviceWhitelist.findMany({
      where: { deviceId: device.id },
      orderBy: { createdAt: "asc" }
    });
    const paths = normalizePaths([...global.paths, ...deviceRows.map((row) => row.path)]);
    const rules = paths.map((path, index) => toAllowRule(`wl-${index + 1}`, path));
    // 兼容：白名单未启用时仍下发旧版 path-block 策略。
    if (!global.enabled) {
      const policies = await prisma.monitorAppControlPolicy.findMany({
        where: { tenantId: device.tenantId, enabled: true },
        orderBy: { updatedAt: "asc" }
      });
      const blockRules = policies.flatMap(
        (policy) => JSON.parse(policy.rulesJson) as Array<{ action?: string }>
      );
      const versions = policies.map((policy) => policy.version);
      return {
        authorized: true as const,
        mode: "blacklist" as const,
        version: versions.length
          ? createHash("sha256").update(versions.join(":")).digest("hex")
          : "empty",
        global_paths: global.paths,
        device_paths: deviceRows.map((row) => row.path),
        rules: blockRules
      };
    }
    const version = createHash("sha256")
      .update(
        JSON.stringify({
          enabled: global.enabled,
          global: global.paths,
          device: deviceRows.map((row) => ({ path: row.path, updated: row.updatedAt.toISOString() }))
        })
      )
      .digest("hex");
    return {
      authorized: true as const,
      mode: "whitelist" as const,
      version,
      global_paths: global.paths,
      device_paths: deviceRows.map((row) => row.path),
      rules
    };
  };

  return {
    getGlobal: readGlobal,

    saveGlobal: async (
      tenantId: string,
      user: { sub: string; role: string },
      input: { enabled: boolean; paths: string[]; push?: boolean },
      audit: { ip: string; userAgent: string }
    ) => {
      const config: GlobalWhitelistConfig = {
        enabled: Boolean(input.enabled),
        paths: normalizePaths(input.paths)
      };
      await prisma.systemSetting.upsert({
        where: { tenantId_key: { tenantId, key: GLOBAL_KEY } },
        update: { valueEncrypted: encryptJson(config), updatedBy: user.sub },
        create: {
          tenantId,
          key: GLOBAL_KEY,
          valueEncrypted: encryptJson(config),
          updatedBy: user.sub
        }
      });
      let pushed = 0;
      if (input.push) {
        const devices = await prisma.monitorDevice.findMany({
          where: { tenantId },
          select: { id: true }
        });
        pushed = await enqueueApply(
          tenantId,
          devices.map((device) => device.id)
        );
      }
      await writeAudit(prisma, {
        tenantId,
        userId: user.sub,
        role: user.role,
        actionType: "MONITOR_GLOBAL_WHITELIST_UPDATED",
        resourceType: "monitor_global_whitelist",
        resourceId: tenantId,
        metadata: {
          success: true,
          enabled: config.enabled,
          path_count: config.paths.length,
          pushed
        },
        ip: audit.ip,
        userAgent: audit.userAgent
      });
      return { ...config, pushed };
    },

    listDevice: async (tenantId: string, deviceId: string) => {
      const device = await prisma.monitorDevice.findFirst({
        where: { id: deviceId, tenantId },
        select: { id: true }
      });
      if (!device) return null;
      const rows = await prisma.monitorDeviceWhitelist.findMany({
        where: { deviceId: device.id },
        orderBy: { createdAt: "desc" }
      });
      return rows.map((row) => ({
        id: row.id,
        software_id: row.softwareId,
        name: row.name,
        path: row.path,
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString()
      }));
    },

    addFromSoftware: async (
      tenantId: string,
      user: { sub: string; role: string },
      deviceId: string,
      softwareIds: string[],
      options: { push?: boolean },
      audit: { ip: string; userAgent: string }
    ) => {
      const device = await prisma.monitorDevice.findFirst({
        where: { id: deviceId, tenantId },
        select: { id: true, tenantId: true }
      });
      if (!device) return { kind: "not_found" as const };
      const software = await prisma.monitorSoftware.findMany({
        where: { deviceId: device.id, id: { in: softwareIds } }
      });
      const eligible = software.filter((item) => item.installPath?.trim());
      if (eligible.length === 0) return { kind: "empty" as const };
      let created = 0;
      for (const item of eligible) {
        const path = item.installPath!.trim();
        const existing = await prisma.monitorDeviceWhitelist.findUnique({
          where: { deviceId_path: { deviceId: device.id, path } }
        });
        if (existing) {
          await prisma.monitorDeviceWhitelist.update({
            where: { id: existing.id },
            data: { name: item.name, softwareId: item.id }
          });
          continue;
        }
        await prisma.monitorDeviceWhitelist.create({
          data: {
            deviceId: device.id,
            softwareId: item.id,
            name: item.name,
            path
          }
        });
        created += 1;
      }
      let pushed = 0;
      if (options.push !== false) {
        pushed = await enqueueApply(device.tenantId, [device.id]);
      }
      await writeAudit(prisma, {
        tenantId,
        userId: user.sub,
        role: user.role,
        actionType: "MONITOR_DEVICE_WHITELIST_UPDATED",
        resourceType: "monitor_device_whitelist",
        resourceId: device.id,
        metadata: { success: true, added: eligible.length, created, pushed },
        ip: audit.ip,
        userAgent: audit.userAgent
      });
      return { kind: "ok" as const, added: eligible.length, created, pushed };
    },

    removeDeviceEntries: async (
      tenantId: string,
      user: { sub: string; role: string },
      deviceId: string,
      ids: string[],
      options: { push?: boolean },
      audit: { ip: string; userAgent: string }
    ) => {
      const device = await prisma.monitorDevice.findFirst({
        where: { id: deviceId, tenantId },
        select: { id: true, tenantId: true }
      });
      if (!device) return null;
      const result = await prisma.monitorDeviceWhitelist.deleteMany({
        where: { deviceId: device.id, id: { in: ids } }
      });
      let pushed = 0;
      if (options.push !== false) {
        pushed = await enqueueApply(device.tenantId, [device.id]);
      }
      await writeAudit(prisma, {
        tenantId,
        userId: user.sub,
        role: user.role,
        actionType: "MONITOR_DEVICE_WHITELIST_UPDATED",
        resourceType: "monitor_device_whitelist",
        resourceId: device.id,
        metadata: { success: true, removed: result.count, pushed },
        ip: audit.ip,
        userAgent: audit.userAgent
      });
      return { removed: result.count, pushed };
    },

    pushDevice: async (tenantId: string, deviceId: string) => {
      const device = await prisma.monitorDevice.findFirst({
        where: { id: deviceId, tenantId },
        select: { id: true, tenantId: true }
      });
      if (!device) return null;
      const pushed = await enqueueApply(device.tenantId, [device.id]);
      return { pushed };
    },

    getAgentPolicy: buildMerged
  };
};
