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
