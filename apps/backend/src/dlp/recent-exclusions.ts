import type { PrismaClient } from "@prisma/client";
import { hashForLookup } from "../common/utils/encryption.js";

export const MAX_RECENT_EXCLUSIONS_PER_ACCOUNT = 50;

function parseMessageIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.map((x) => String(x || "").trim()).filter((id) => !!id && id.length <= 256))
    ).slice(0, 200);
  } catch {
    return [];
  }
}

/** 写入豁免表；同一账号环境+平台最多保留 50 条（按 created_at 删最旧）。 */
export async function upsertRecentExclusionMessageIds(input: {
  prisma: PrismaClient;
  tenantId: string;
  userId: string;
  accountEnvId: string;
  platform: string;
  /** 已是 lookup hash，或原始 fingerprint（会再 hash） */
  conversationHashOrFingerprint: string;
  conversationHashAlreadyHashed?: boolean;
  messageIds: string[];
  sourceLockId?: string | null;
  createdBy?: string | null;
}): Promise<{ inserted: number; requested: number }> {
  const accountEnvId = String(input.accountEnvId || "").trim();
  const platform = String(input.platform || "").trim() || "whatsapp";
  const uniqueIds = Array.from(
    new Set(input.messageIds.map((id) => String(id || "").trim()).filter((id) => !!id && id.length <= 256))
  ).slice(0, 200);
  if (!accountEnvId || !uniqueIds.length) return { inserted: 0, requested: 0 };

  const conversationHash = input.conversationHashAlreadyHashed
    ? String(input.conversationHashOrFingerprint || "").trim()
    : hashForLookup(String(input.conversationHashOrFingerprint || "").trim() || "__account_scope__");
  if (!conversationHash) return { inserted: 0, requested: uniqueIds.length };

  let inserted = 0;
  for (const messageId of uniqueIds) {
    try {
      await input.prisma.dlpRecentExclusion.create({
        data: {
          tenantId: input.tenantId,
          userId: input.userId,
          accountEnvId,
          platform,
          conversationHash,
          messageId,
          sourceLockId: input.sourceLockId ?? null,
          createdBy: input.createdBy ?? null
        }
      });
      inserted += 1;
    } catch {
      /* unique 冲突视为已存在 */
    }
  }

  const all = await input.prisma.dlpRecentExclusion.findMany({
    where: {
      tenantId: input.tenantId,
      userId: input.userId,
      accountEnvId,
      platform
    },
    orderBy: { createdAt: "asc" },
    select: { id: true }
  });
  if (all.length > MAX_RECENT_EXCLUSIONS_PER_ACCOUNT) {
    const drop = all.slice(0, all.length - MAX_RECENT_EXCLUSIONS_PER_ACCOUNT).map((r) => r.id);
    await input.prisma.dlpRecentExclusion.deleteMany({ where: { id: { in: drop } } });
  }
  return { inserted, requested: uniqueIds.length };
}

/** Admin 解锁前：把该锁（及同用户其它锁）上挂的 pending message id 落入豁免表。 */
export async function persistPendingExclusionsFromSessionLocks(input: {
  prisma: PrismaClient;
  tenantId: string;
  userId: string;
  unlockedBy: string;
}): Promise<{ locks: number; inserted: number }> {
  const locked = await input.prisma.dlpSessionLock.findMany({
    where: { tenantId: input.tenantId, userId: input.userId, status: "locked" },
    orderBy: { lockedAt: "desc" }
  });
  let inserted = 0;
  for (const lock of locked) {
    const messageIds = parseMessageIds(lock.pendingExclusionMessageIds);
    if (!messageIds.length) continue;
    const accountEnvId = String(lock.accountEnvId || "").trim();
    const platform = String(lock.platform || "whatsapp").trim() || "whatsapp";
    const conversationHash = String(lock.conversationHash || "").trim() || hashForLookup("__account_scope__");
    if (!accountEnvId) continue;
    const r = await upsertRecentExclusionMessageIds({
      prisma: input.prisma,
      tenantId: input.tenantId,
      userId: lock.userId,
      accountEnvId,
      platform,
      conversationHashOrFingerprint: conversationHash,
      conversationHashAlreadyHashed: true,
      messageIds,
      sourceLockId: lock.id,
      createdBy: input.unlockedBy
    });
    inserted += r.inserted;
  }
  return { locks: locked.length, inserted };
}

export function serializePendingExclusionMessageIds(ids: string[] | undefined | null): string | null {
  if (!ids || !ids.length) return null;
  const unique = Array.from(new Set(ids.map((id) => String(id || "").trim()).filter(Boolean))).slice(0, 200);
  if (!unique.length) return null;
  return JSON.stringify(unique);
}
