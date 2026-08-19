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
 * 是否把 GET /dlp/locks/active 的 recently_unlocked 当成「Admin 刚解锁」。
 * 必须同时满足：本地已锁、后台当前没有锁、本轮锁定已成功报到后台、
 * 且解锁时间晚于本次本地上锁（避免 10 分钟窗口内的旧解锁把新锁立刻拆掉）。
 */
export function shouldHonorRemoteDlpUnlock(input: {
  backendLocked: boolean;
  localLocked: boolean;
  sessionLockPosted: boolean;
  localLockStartedAt?: number | null;
  pendingUnlocks: RemoteDlpUnlockRow[];
  appliedUnlockIds: Set<string>;
}): { honor: boolean; ids: string[] } {
  if (input.backendLocked || !input.localLocked) return { honor: false, ids: [] };
  const ids: string[] = [];
  for (const row of input.pendingUnlocks) {
    if (typeof row.id !== "string" || !row.id || input.appliedUnlockIds.has(row.id)) continue;
    const unlockedAt = row.unlocked_at ? Date.parse(row.unlocked_at) : Number.NaN;
    if (input.localLockStartedAt && Number.isFinite(unlockedAt) && unlockedAt < input.localLockStartedAt) continue;
    ids.push(row.id);
  }
  if (!ids.length) return { honor: false, ids: [] };
  if (!input.sessionLockPosted) return { honor: false, ids: [] };
  return { honor: true, ids };
}
