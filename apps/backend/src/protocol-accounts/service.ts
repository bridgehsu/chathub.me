import type { PrismaClient, ProtocolAccount } from "@prisma/client";
import { decryptJson, encryptJson, hashForLookup } from "../common/utils/encryption.js";

export type ProtocolAccountDto = {
  id: string;
  name: string;
  /** 非敏感的内部识别编号，不是 WhatsApp 凭据或可导入会话。 */
  protocol_code: string | null;
  phone_masked: string;
  status: string;
  last_error_code: string | null;
  last_connected_at: string | null;
  created_at: string;
  updated_at: string;
};

function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length <= 4 ? "****" : `+${digits.slice(0, Math.min(3, digits.length - 4))}****${digits.slice(-4)}`;
}

function dto(row: ProtocolAccount): ProtocolAccountDto {
  let phone = "";
  try { phone = decryptJson<{ phone: string }>(row.phoneEncrypted).phone; } catch { /* legacy/corrupt rows stay masked */ }
  return {
    id: row.id, name: row.name,
    // 仅在该账号至少成功上线一次后展示，避免将未授权记录误认为可使用协议号。
    protocol_code: row.lastConnectedAt ? `APP-${row.id.slice(-10).toUpperCase()}` : null,
    phone_masked: maskPhone(phone), status: row.status,
    last_error_code: row.lastErrorCode, last_connected_at: row.lastConnectedAt?.toISOString() ?? null,
    created_at: row.createdAt.toISOString(), updated_at: row.updatedAt.toISOString()
  };
}

export function normalizeE164(raw: string): string | null {
  const value = raw.trim();
  if (!/^\+[1-9]\d{7,14}$/.test(value)) return null;
  return value;
}

export async function listProtocolAccounts(prisma: PrismaClient, tenantId: string): Promise<ProtocolAccountDto[]> {
  const rows = await prisma.protocolAccount.findMany({ where: { tenantId }, orderBy: [{ updatedAt: "desc" }] });
  return rows.map(dto);
}

export async function createProtocolAccount(prisma: PrismaClient, input: { tenantId: string; userId: string; name: string; phone: string }) {
  const phone = normalizeE164(input.phone);
  if (!phone) return { ok: false as const, error: "invalid_phone" as const };
  const phoneHash = hashForLookup(phone);
  const exists = await prisma.protocolAccount.findUnique({ where: { tenantId_phoneHash: { tenantId: input.tenantId, phoneHash } } });
  if (exists) return { ok: false as const, error: "phone_exists" as const };
  const row = await prisma.protocolAccount.create({ data: {
    tenantId: input.tenantId, name: input.name.trim(), phoneHash, phoneEncrypted: encryptJson({ phone }),
    createdByUserId: input.userId, status: "pending_authorization"
  } });
  return { ok: true as const, account: dto(row) };
}

export async function getProtocolAccountPhone(prisma: PrismaClient, tenantId: string, id: string): Promise<string | null> {
  const row = await prisma.protocolAccount.findFirst({ where: { id, tenantId } });
  if (!row) return null;
  try { return decryptJson<{ phone: string }>(row.phoneEncrypted).phone; } catch { return null; }
}

export async function updateProtocolAccountStatus(prisma: PrismaClient, tenantId: string, id: string, status: string, lastErrorCode?: string) {
  const row = await prisma.protocolAccount.findFirst({ where: { id, tenantId } });
  if (!row) return null;
  return prisma.protocolAccount.update({ where: { id: row.id }, data: { status, lastErrorCode: lastErrorCode ?? null, ...(status === "online" ? { lastConnectedAt: new Date() } : {}) } }).then(dto);
}
