import { describe, expect, it } from "vitest";
import {
  filterActionableRemoteUnlocks,
  isDlpLockActionType,
  shouldHonorRemoteDlpUnlock,
  staleRemoteUnlockIds
} from "../dlp-session-lock.js";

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

  it("honors pending admin unlock even if sessionLockPosted flag was lost", () => {
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: false,
      localLockStartedAt: Date.now() - 60_000,
      appliedUnlockIds: applied,
      pendingUnlocks: [{ id: "fresh", unlocked_at: new Date().toISOString() }]
    });
    expect(r.honor).toBe(true);
    expect(r.ids).toEqual(["fresh"]);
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

  it("never honors when localLockStartedAt is missing (send-threshold must not force logout)", () => {
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: false,
      localLockStartedAt: null,
      appliedUnlockIds: applied,
      pendingUnlocks: [{ id: "any", unlocked_at: new Date().toISOString() }]
    });
    expect(r.honor).toBe(false);
  });

  it("ignores unlocks already marked applied", () => {
    const appliedIds = new Set(["done"]);
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: true,
      localLockStartedAt: Date.now() - 60_000,
      appliedUnlockIds: appliedIds,
      pendingUnlocks: [{ id: "done", unlocked_at: new Date().toISOString() }]
    });
    expect(r.honor).toBe(false);
  });

  it("after re-login re-lock: old unlock before new startedAt must not honor", () => {
    const newLockAt = Date.parse("2026-08-25T12:10:00.000Z");
    const r = shouldHonorRemoteDlpUnlock({
      backendLocked: false,
      localLocked: true,
      sessionLockPosted: false,
      localLockStartedAt: newLockAt,
      appliedUnlockIds: applied,
      pendingUnlocks: [{ id: "prev_admin_unlock", unlocked_at: "2026-08-25T12:00:00.000Z" }]
    });
    expect(r.honor).toBe(false);
  });
});

describe("filterActionableRemoteUnlocks", () => {
  it("drops unlocks that predate the current local lock", () => {
    const rows = filterActionableRemoteUnlocks({
      localLockStartedAt: Date.parse("2026-08-25T12:10:00.000Z"),
      appliedUnlockIds: new Set(),
      pendingUnlocks: [
        { id: "old", unlocked_at: "2026-08-25T12:00:00.000Z" },
        { id: "fresh", unlocked_at: "2026-08-25T12:11:00.000Z" }
      ]
    });
    expect(rows.map((r) => r.id)).toEqual(["fresh"]);
  });

  it("drops everything when localLockStartedAt is missing", () => {
    const rows = filterActionableRemoteUnlocks({
      localLockStartedAt: null,
      appliedUnlockIds: new Set(),
      pendingUnlocks: [{ id: "x", unlocked_at: new Date().toISOString() }]
    });
    expect(rows).toEqual([]);
  });
});

describe("staleRemoteUnlockIds", () => {
  it("returns unlock ids that are not actionable for this lock cycle", () => {
    const ids = staleRemoteUnlockIds({
      localLockStartedAt: Date.parse("2026-08-25T12:10:00.000Z"),
      appliedUnlockIds: new Set(),
      pendingUnlocks: [
        { id: "old", unlocked_at: "2026-08-25T12:00:00.000Z" },
        { id: "fresh", unlocked_at: "2026-08-25T12:11:00.000Z" }
      ]
    });
    expect(ids).toEqual(["old"]);
  });
});
