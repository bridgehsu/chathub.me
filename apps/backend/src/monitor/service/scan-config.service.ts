import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson } from "../../common/utils/encryption.js";
import { getPrisma } from "../../common/db.js";

const key = "monitor.scan_config";
export const defaultScanConfig = { macos_paths: ["/Applications", "/System/Applications"], windows_paths: ["C:\\Program Files", "C:\\Program Files (x86)"] };
export const createScanConfigService = (prisma: PrismaClient = getPrisma()) => ({
  read: async (tenantId: string) => { const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key } } }); return row ? decryptJson<typeof defaultScanConfig>(row.valueEncrypted) : defaultScanConfig; },
  save: async (tenantId: string, userId: string, value: typeof defaultScanConfig) => { await prisma.systemSetting.upsert({ where: { tenantId_key: { tenantId, key } }, update: { valueEncrypted: encryptJson(value), updatedBy: userId }, create: { tenantId, key, valueEncrypted: encryptJson(value), updatedBy: userId } }); return value; }
});
