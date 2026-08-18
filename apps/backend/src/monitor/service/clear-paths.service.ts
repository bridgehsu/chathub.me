import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson } from "../../common/utils/encryption.js";
import { getPrisma } from "../../common/db.js";
import {
  assertClearPaths,
  defaultClearPathsConfig,
  type ClearPathsConfig
} from "../clear-paths.js";

const key = "monitor.clear_paths";

export const createClearPathsService = (prisma: PrismaClient = getPrisma()) => ({
  read: async (tenantId: string): Promise<ClearPathsConfig> => {
    const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key } } });
    if (!row) return defaultClearPathsConfig;
    const value = decryptJson<ClearPathsConfig>(row.valueEncrypted);
    return {
      macos_paths: Array.isArray(value.macos_paths) ? value.macos_paths : [],
      windows_paths: Array.isArray(value.windows_paths) ? value.windows_paths : []
    };
  },
  save: async (tenantId: string, userId: string, value: ClearPathsConfig) => {
    const config = assertClearPaths(value);
    await prisma.systemSetting.upsert({
      where: { tenantId_key: { tenantId, key } },
      update: { valueEncrypted: encryptJson(config), updatedBy: userId },
      create: { tenantId, key, valueEncrypted: encryptJson(config), updatedBy: userId }
    });
    return config;
  }
});
