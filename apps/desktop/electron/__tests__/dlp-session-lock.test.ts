import { describe, expect, it } from "vitest";
import { isDlpLockActionType } from "../dlp-session-lock.js";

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
