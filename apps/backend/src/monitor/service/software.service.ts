import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";

type InventoryItem = {
  name: string;
  version?: string;
  install_path?: string;
  publisher?: string;
  source?: string;
  process_ids: number[];
};

const toDto = (row: {
  id: string;
  name: string;
  version: string | null;
  installPath: string | null;
  publisher: string | null;
  source: string | null;
  processIds: string;
  createdAt?: Date;
  updatedAt: Date;
}) => ({
  id: row.id,
  name: row.name,
  version: row.version,
  install_path: row.installPath,
  publisher: row.publisher,
  source: row.source,
  process_ids: JSON.parse(row.processIds) as number[],
  created_at: row.createdAt?.toISOString?.() ?? row.updatedAt.toISOString(),
  updated_at: row.updatedAt.toISOString()
});

export const createSoftwareService = (prisma: PrismaClient = getPrisma()) => ({
  ingestInventory: async (deviceId: string, tokenHash: string | null, items: InventoryItem[]) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash) return false;
    const now = new Date();
    const existing = await prisma.monitorSoftware.findMany({
      where: { deviceId: device.id },
      select: { id: true, installPath: true, name: true, source: true, createdAt: true }
    });
    const byKey = new Map(
      existing.map((row) => [
        (row.installPath?.trim() || `${row.name}|${row.source ?? ""}`).toLowerCase(),
        row
      ])
    );
    const keepIds: string[] = [];
    const creates = [];
    const updates = [];
    for (const item of items) {
      const key = (item.install_path?.trim() || `${item.name}|${item.source ?? ""}`).toLowerCase();
      const prev = byKey.get(key);
      if (prev) {
        keepIds.push(prev.id);
        updates.push(
          prisma.monitorSoftware.update({
            where: { id: prev.id },
            data: {
              name: item.name,
              version: item.version,
              installPath: item.install_path,
              publisher: item.publisher,
              source: item.source,
              processIds: JSON.stringify(item.process_ids ?? [])
            }
          })
        );
      } else {
        creates.push({
          deviceId: device.id,
          name: item.name,
          version: item.version,
          installPath: item.install_path,
          publisher: item.publisher,
          source: item.source,
          processIds: JSON.stringify(item.process_ids ?? []),
          createdAt: now
        });
      }
    }
    await prisma.$transaction([
      prisma.monitorSoftware.deleteMany({
        where: { deviceId: device.id, id: { notIn: keepIds } }
      }),
      ...updates,
      ...(creates.length ? [prisma.monitorSoftware.createMany({ data: creates })] : [])
    ]);
    return true;
  },

  list: async (tenantId: string, deviceId: string) => {
    const device = await prisma.monitorDevice.findFirst({
      where: { id: deviceId, tenantId },
      select: { id: true }
    });
    if (!device) return null;
    const rows = await prisma.monitorSoftware.findMany({
      where: { deviceId: device.id },
      orderBy: [{ createdAt: "desc" }, { name: "asc" }]
    });
    return rows.map(toDto);
  },

  registerFromFiles: async (
    tenantId: string,
    user: { sub: string; role: string },
    deviceId: string,
    fileIds: string[],
    audit: { ip: string; userAgent: string }
  ) => {
    const device = await prisma.monitorDevice.findFirst({
      where: { id: deviceId, tenantId },
      select: { id: true }
    });
    if (!device) return null;
    const files = await prisma.monitorFile.findMany({
      where: {
        deviceId: device.id,
        id: { in: fileIds },
        kind: "file"
      }
    });
    const eligible = files.filter((file) => /\.(exe|msi)$/i.test(file.name));
    if (eligible.length === 0) return { kind: "empty" as const };
    let created = 0;
    for (const file of eligible) {
      const existing = await prisma.monitorSoftware.findFirst({
        where: { deviceId: device.id, installPath: file.path }
      });
      if (existing) {
        await prisma.monitorSoftware.update({
          where: { id: existing.id },
          data: {
            name: file.name.replace(/\.(exe|msi)$/i, ""),
            source: "file-list",
            processIds: "[]"
          }
        });
        continue;
      }
      await prisma.monitorSoftware.create({
        data: {
          deviceId: device.id,
          name: file.name.replace(/\.(exe|msi)$/i, ""),
          installPath: file.path,
          source: "file-list",
          processIds: "[]"
        }
      });
      created += 1;
    }
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_SOFTWARE_REGISTERED",
      resourceType: "monitor_software",
      resourceId: device.id,
      metadata: { success: true, registered: eligible.length, created },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return { kind: "ok" as const, registered: eligible.length, created };
  }
});
