import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildTgRecentDlpEnableInjection } from "../tg-recent-dlp.js";

const src = readFileSync(join(__dirname, "../tg-recent-dlp.ts"), "utf8");

describe("tg-recent-dlp WA parity", () => {
  it("exposes drain / unlock ack / Admin role gate", () => {
    expect(src).toContain("tg-recent-dlp-2.0.0");
    expect(src).toContain("drainTgRecentDlpEvents");
    expect(src).toContain("acknowledgedRisks");
    expect(src).toContain("role_not_allowed");
    expect(src).toContain('platform: "telegram"');
    expect(src).toContain("buildTgRecentDlpDrainInjection");
    expect(src).toContain("excludedMessageIds");
    expect(src).toContain("snapshotTgRecentOutgoingMessageIds");
    expect(src).toContain("buildTgRecentDlpSetExclusionsInjection");
  });

  it("records metadata-only alerts without chat plaintext fields", () => {
    expect(src).toContain("no_chat_text_logged: true");
    expect(src).toContain("no_sensitive_value_logged: true");
    expect(src).toContain("pendingAlertCount");
  });

  it("uses serializeForInjection for browser-safe TG recent-dlp bundle", () => {
    expect(src).toContain("serializeForInjection");
    expect(src).toContain("inj(firstHit)");
    const inj = buildTgRecentDlpEnableInjection({
      autoLock: true,
      threshold: 9,
      windowSize: 10,
      recentPolicies: [{ id: "p1", level: "LEVEL_1_LOCK_CHAT", threshold: 9 }]
    });
    expect(inj).not.toMatch(/exports\.TG_/);
    expect(inj).not.toMatch(/tg_adapter_js_1\./);
    expect(inj).not.toMatch(/numeric_sequence_detector_js_1\./);
    expect(inj).toContain("var TG_CONV_ROOT_SELS=");
    expect(inj).toContain("var getTgConversationRoot=");
  });
});
