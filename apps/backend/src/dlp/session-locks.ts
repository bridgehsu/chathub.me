import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson, hashForLookup } from "../common/utils/encryption.js";
import { serializePendingExclusionMessageIds } from "./recent-exclusions.js";

export type SessionLockRow = {
  id: string;
  tenantId: string;
  userId: string;
  username: string | null;
  role: string | null;
  platform: string | null;
  accountEnvId: string | null;
  conversationHash: string | null;
  lockSource: string;
  status: string;
  ruleIds: string | null;
  lockReason: string | null;
  pendingExclusionMessageIds: string | null;
  metadataEncrypted: string;
  dedupKey: string | null;
  alertId: string | null;
  lockedAt: Date;
  unlockedAt: Date | null;
  unlockedBy: string | null;
  unlockReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** 同一子账号「锁定中」状态的 dedup 键（仅用于合并同一次事件的上报）。 */
export function sessionLockDedupKey(userId: string): string {
  return `session:${userId}`;
}

export function toSessionLockDto(row: SessionLockRow): Record<string, unknown> {
  let pendingIds: string[] = [];
  if (row.pendingExclusionMessageIds) {
    try {
      const parsed = JSON.parse(row.pendingExclusionMessageIds) as unknown;
      if (Array.isArray(parsed)) {
        pendingIds = parsed
          .map((x) => String(x || "").trim())
          .filter((id) => !!id)
          .slice(0, 200);
      }
    } catch {
      pendingIds = [];
    }
  }
  return {
    id: row.id,
    user_id: row.userId,
    username: row.username,
    role: row.role,
    platform: row.platform,
    account_env_id: row.accountEnvId,
    conversation_hash: row.conversationHash,
    lock_source: row.lockSource,
    status: row.status,
    rule_ids: row.ruleIds ? JSON.parse(row.ruleIds) : [],
    lock_reason: row.lockReason,
    pending_exclusion_count: pendingIds.length,
    pending_exclusion_message_ids: pendingIds,
    metadata: decryptJson<Record<string, unknown>>(row.metadataEncrypted),
    dedup_key: row.dedupKey,
    alert_id: row.alertId,
    locked_at: row.lockedAt,
    unlocked_at: row.unlockedAt,
    unlocked_by: row.unlockedBy,
    unlock_reason: row.unlockReason,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

export async function upsertSessionLock(input: {
  prisma: PrismaClient;
  tenantId: string;
  userId: string;
  username?: string | null;
  role?: string | null;
  platform?: string | null;
  accountEnvId?: string | null;
  conversationFingerprintHash?: string | null;
  lockSource: string;
  ruleIds?: string[];
  lockReason?: string | null;
  metadata?: Record<string, unknown>;
  dedupKey?: string | null;
  alertId?: string | null;
  pendingExclusionMessageIds?: string[] | null;
}): Promise<{ row: SessionLockRow; created: boolean }> {
  const {
    prisma,
    tenantId,
    userId,
    username,
    role,
    platform,
    accountEnvId,
    conversationFingerprintHash,
    lockSource,
    ruleIds = [],
    lockReason,
    metadata = {},
    alertId,
    pendingExclusionMessageIds
  } = input;
  const canonicalDedup = sessionLockDedupKey(userId);
  const conversationHash = conversationFingerprintHash ? hashForLookup(conversationFingerprintHash) : null;
  const metaBlob = encryptJson({
    ...metadata,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  });
  const ruleIdsJson = JSON.stringify(ruleIds);
  const pendingJson = serializePendingExclusionMessageIds(pendingExclusionMessageIds);
  const now = new Date();

  const active = await prisma.dlpSessionLock.findFirst({
    where: { tenantId, userId, status: "locked" },
    orderBy: { lockedAt: "desc" }
  });
  if (active) {
    const row = await prisma.dlpSessionLock.update({
      where: { id: active.id },
      data: {
        username: username ?? active.username,
        role: role ?? active.role,
        platform: platform ?? active.platform,
        accountEnvId: accountEnvId ?? active.accountEnvId,
        conversationHash: conversationHash ?? active.conversationHash,
        lockSource,
        ruleIds: ruleIds.length ? ruleIdsJson : active.ruleIds,
        lockReason: lockReason ?? active.lockReason,
        pendingExclusionMessageIds: pendingJson ?? active.pendingExclusionMessageIds,
        metadataEncrypted: metaBlob,
        alertId: alertId ?? active.alertId,
        dedupKey: canonicalDedup,
        lockedAt: now
      }
    });
    return { row, created: false };
  }

  const row = await prisma.dlpSessionLock.create({
    data: {
      tenantId,
      userId,
      username: username ?? null,
      role: role ?? null,
      platform: platform ?? null,
      accountEnvId: accountEnvId ?? null,
      conversationHash,
      lockSource,
      status: "locked",
      ruleIds: ruleIdsJson,
      lockReason: lockReason ?? null,
      pendingExclusionMessageIds: pendingJson,
      metadataEncrypted: metaBlob,
      dedupKey: canonicalDedup,
      alertId: alertId ?? null
    }
  });
  return { row, created: true };
}
