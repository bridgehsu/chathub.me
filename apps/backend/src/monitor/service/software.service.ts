import type { PrismaClient } from "@prisma/client";
import { getPrisma } from "../../common/db.js";

type InventoryItem = {
  name: string;
  version?: string;
  install_path?: string;
  publisher?: string;
  source?: string;
  process_ids: number[];
};

export const createSoftwareService = (prisma: PrismaClient = getPrisma()) => ({
  ingestInventory: async (deviceId: string, tokenHash: string | null, items: InventoryItem[]) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash) return false;
    await prisma.$transaction([
      prisma.monitorSoftware.deleteMany({ where: { deviceId: device.id } }),
      ...(items.length
        ? [prisma.monitorSoftware.createMany({
            data: items.map((item) => ({
              deviceId: device.id,
              name: item.name,
              version: item.version,
              installPath: item.install_path,
              publisher: item.publisher,
              source: item.source,
              processIds: JSON.stringify(item.process_ids)
            }))
          })]
        : [])
    ]);
    return true;
  },

  list: async (tenantId: string, deviceId: string) => {
    const device = await prisma.monitorDevice.findFirst({ where: { id: deviceId, tenantId }, select: { id: true } });
    if (!device) return null;
    return prisma.monitorSoftware.findMany({ where: { deviceId: device.id }, orderBy: { name: "asc" } });
  }
});
