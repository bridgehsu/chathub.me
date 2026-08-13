import type { PrismaClient, TtsApiKey } from "@prisma/client";
import { decryptJson, encryptJson } from "../../common/utils/encryption.js";
import { maskApiKey } from "../utils/constants.js";

interface StoredApiKey {
  api_key: string;
}

export function apiKeyDto(row: TtsApiKey) {
  return {
    id: row.id,
    provider: row.provider,
    name: row.name,
    masked_api_key: row.maskedApiKey,
    enabled: row.enabled,
    remark: row.remark,
    created_by: row.createdBy,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

export async function listApiKeys(prisma: PrismaClient, tenantId: string) {
  const rows = await prisma.ttsApiKey.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" }
  });
  return rows.map(apiKeyDto);
}

export async function createApiKey(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  input: { provider: string; name: string; api_key: string; remark?: string | null; enabled?: boolean }
) {
  const masked = maskApiKey(input.api_key);
  const row = await prisma.ttsApiKey.create({
    data: {
      tenantId,
      provider: input.provider,
      name: input.name.trim(),
      encryptedApiKey: encryptJson({ api_key: input.api_key.trim() } satisfies StoredApiKey),
      maskedApiKey: masked,
      enabled: input.enabled !== false,
      remark: input.remark?.trim() || null,
      createdBy: userId
    }
  });
  return apiKeyDto(row);
}

export async function updateApiKey(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  input: { name?: string; api_key?: string; remark?: string | null; enabled?: boolean }
) {
  const existing = await prisma.ttsApiKey.findFirst({ where: { id, tenantId } });
  if (!existing) return null;
  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.remark !== undefined) data.remark = input.remark?.trim() || null;
  if (input.enabled !== undefined) data.enabled = input.enabled;
  if (input.api_key !== undefined && input.api_key.trim()) {
    data.encryptedApiKey = encryptJson({ api_key: input.api_key.trim() } satisfies StoredApiKey);
    data.maskedApiKey = maskApiKey(input.api_key);
  }
  const row = await prisma.ttsApiKey.update({ where: { id }, data });
  return apiKeyDto(row);
}

export async function deleteApiKey(prisma: PrismaClient, tenantId: string, id: string): Promise<boolean> {
  const existing = await prisma.ttsApiKey.findFirst({ where: { id, tenantId } });
  if (!existing) return false;
  await prisma.ttsApiKey.delete({ where: { id } });
  return true;
}

export async function setApiKeyStatus(prisma: PrismaClient, tenantId: string, id: string, enabled: boolean) {
  const existing = await prisma.ttsApiKey.findFirst({ where: { id, tenantId } });
  if (!existing) return null;
  const row = await prisma.ttsApiKey.update({ where: { id }, data: { enabled } });
  return apiKeyDto(row);
}

/** 服务端解密 API Key；绝不下发前端。 */
export async function resolveDecryptedApiKey(prisma: PrismaClient, tenantId: string, id: string): Promise<string | null> {
  const row = await prisma.ttsApiKey.findFirst({ where: { id, tenantId, enabled: true } });
  if (!row) return null;
  const payload = decryptJson<StoredApiKey>(row.encryptedApiKey);
  return payload.api_key?.trim() || null;
}
