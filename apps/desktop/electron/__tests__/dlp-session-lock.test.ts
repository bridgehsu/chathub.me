import { describe, expect, it } from "vitest";
import { isDlpLockActionType, shouldHonorRemoteDlpUnlock } from "../dlp-session-lock.js";

describe("isDlpLockActionType", () => {
  it("matches level-1 lock action types", () => {
    expect(isDlpLockActionType("DLP_POLICY_LEVEL1_LOCKED")).toBe(true);
    expect(isDlpLockActionType("DLP_LEVEL_1_CHAT_LOCKED")).toBe(true);
    expect(isDlpLockActionType("RECENT_MESSAGE_DLP_LOCKED")).toBe(true);
  });

  it("does not treat BLOCKED events as session locks", () => {
    expect(isDlpLockActionType("SEND_GUARD_BLOCKED_NO_SEND")).toBe(false);
    expect(isDlpLockActionType("DLP_POLICY_BLOCKED_NO_SEND")).toBe(false);
    expect(isDlpLockActionType("SEND_GUARD_BLOCKED_REPLACED_AND_SENT")).toBe(false);
  });

  it("does not treat L2/L3 policy events as session locks", () => {
    expect(isDlpLockActionType("DLP_POLICY_LEVEL3_ALERT_ONLY")).toBe(false);
    expect(isDlpLockActionType("DLP_POLICY_REPLACED_AND_SENT_PLACEHOLDER")).toBe(false);
    expect(isDlpLockActionType("DLP_POLICY_REPLACEMENT_REQUESTED")).toBe(false);
    expect(isDlpLockActionType("DLP_LEVEL_2_REPLACED_AND_SENT")).toBe(false);
  });
});

describe("shouldHonorRemoteDlpUnlock", () => {
  const applied = new Set<string>();

  it("ignores stale recently_unlocked that predates the current local lock", () => {
    const localLockStartedAt = Date.parse("2026-08-18T12:18:00.000Z");
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: true,
      localLockStartedAt,
      appliedUnlockIds: applied,
      pendingUnlocks: [{ id: "old", unlocked_at: "2026-08-18T12:10:00.000Z" }]
    });
    expect(r.honor).toBe(false);
    expect(r.ids).toEqual([]);
  });

  it("does not unlock a brand-new local lock before it is posted to backend", () => {
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: false,
      localLockStartedAt: Date.now(),
      appliedUnlockIds: applied,
      pendingUnlocks: [{ id: "stale", unlocked_at: new Date().toISOString() }]
    });
    expect(r.honor).toBe(false);
  });

  it("honors admin unlock that happens after this local lock was posted", () => {
    const localLockStartedAt = Date.parse("2026-08-18T12:18:00.000Z");
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: true,
      localLockStartedAt,
      appliedUnlockIds: applied,
      pendingUnlocks: [{ id: "fresh", unlocked_at: "2026-08-18T12:19:00.000Z" }]
    });
    expect(r.honor).toBe(true);
    expect(r.ids).toEqual(["fresh"]);
  });
});
