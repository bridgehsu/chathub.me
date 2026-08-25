/** True only for level-1 session lock events (not L2 replace / L3 alert / BLOCKED). */
export function isDlpLockActionType(actionType: string): boolean {
  if (!actionType) return false;
  if (actionType.includes("BLOCKED")) return false;
  return (
    actionType === "DLP_POLICY_LEVEL1_LOCKED" ||
    actionType === "DLP_LEVEL_1_CHAT_LOCKED" ||
    actionType === "RECENT_MESSAGE_DLP_LOCKED" ||
    actionType.includes("LEVEL_1") ||
    actionType.includes("LEVEL1")
  );
}

export type RemoteDlpUnlockRow = {
  id?: string;
  unlocked_at?: string | null;
};

/**
 * 是否把 GET /dlp/locks/active 的 recently_unlocked 当成「Admin 刚解锁」并允许 force logout。
 *
 * 硬规则（产品）：只有后台 Admin 解锁才可踢出登录；发送触阈上锁绝不能踢。
 * 必须：本地已锁、后台当前无锁、有本轮 localLockStartedAt、解锁不早于上锁、且未应用过。
 *
 * 调用方应在「本地未锁」时把窗口内旧 recently_unlocked 全部 mark applied，
 * 避免下一轮发送触阈时仍看到陈旧解锁。切勿回拨 startedAt 到旧解锁之前。
 */
export function shouldHonorRemoteDlpUnlock(input: {
  backendLocked: boolean;
  localLocked: boolean;
  sessionLockPosted: boolean;
  localLockStartedAt?: number | null;
  pendingUnlocks: RemoteDlpUnlockRow[];
  appliedUnlockIds: Set<string>;
  nowMs?: number;
}): { honor: boolean; ids: string[] } {
  if (input.backendLocked || !input.localLocked) return { honor: false, ids: [] };
  const startedAt =
    typeof input.localLockStartedAt === "number" && Number.isFinite(input.localLockStartedAt)
      ? input.localLockStartedAt
      : null;
  // 没有本轮上锁起点就绝不 honor：避免发送触阈瞬间误踢。
  if (startedAt == null) return { honor: false, ids: [] };
  const ids: string[] = [];
  for (const row of input.pendingUnlocks) {
    if (typeof row.id !== "string" || !row.id || input.appliedUnlockIds.has(row.id)) continue;
    const unlockedAt = row.unlocked_at ? Date.parse(row.unlocked_at) : Number.NaN;
    if (!Number.isFinite(unlockedAt)) continue;
    if (unlockedAt < startedAt - 2000) continue;
    ids.push(row.id);
  }
  if (!ids.length) return { honor: false, ids: [] };
  return { honor: true, ids };
}

/** 过滤出真正可应用的远程解锁（与 shouldHonor 同一时间规则）。 */
export function filterActionableRemoteUnlocks(input: {
  pendingUnlocks: RemoteDlpUnlockRow[];
  appliedUnlockIds: Set<string>;
  localLockStartedAt?: number | null;
}): Array<{ id: string; unlocked_at?: string | null }> {
  const startedAt =
    typeof input.localLockStartedAt === "number" && Number.isFinite(input.localLockStartedAt)
      ? input.localLockStartedAt
      : null;
  const out: Array<{ id: string; unlocked_at?: string | null }> = [];
  if (startedAt == null) return out;
  for (const row of input.pendingUnlocks) {
    if (typeof row.id !== "string" || !row.id || input.appliedUnlockIds.has(row.id)) continue;
    const unlockedAt = row.unlocked_at ? Date.parse(row.unlocked_at) : Number.NaN;
    if (!Number.isFinite(unlockedAt)) continue;
    if (unlockedAt < startedAt - 2000) continue;
    out.push({ id: row.id, unlocked_at: row.unlocked_at });
  }
  return out;
}

/** 相对本轮上锁已过期、应标记为已应用以免反复骚扰的解锁 id。 */
export function staleRemoteUnlockIds(input: {
  pendingUnlocks: RemoteDlpUnlockRow[];
  appliedUnlockIds: Set<string>;
  localLockStartedAt?: number | null;
}): string[] {
  const actionable = new Set(filterActionableRemoteUnlocks(input).map((r) => r.id));
  const out: string[] = [];
  for (const row of input.pendingUnlocks) {
    if (typeof row.id !== "string" || !row.id || input.appliedUnlockIds.has(row.id)) continue;
    if (actionable.has(row.id)) continue;
    out.push(row.id);
  }
  return out;
}
