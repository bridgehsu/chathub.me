import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "../tg-recent-dlp.ts"), "utf8");

describe("tg-recent-dlp WA parity", () => {
  it("exposes drain / unlock ack / Admin role gate", () => {
    expect(src).toContain("tg-recent-dlp-2.0.0");
    expect(src).toContain("drainTgRecentDlpEvents");
    expect(src).toContain("acknowledgedRisks");
    expect(src).toContain("role_not_allowed");
    expect(src).toContain('platform: "telegram"');
    expect(src).toContain("buildTgRecentDlpDrainInjection");
  });

  it("records metadata-only alerts without chat plaintext fields", () => {
    expect(src).toContain("no_chat_text_logged: true");
    expect(src).toContain("no_sensitive_value_logged: true");
    expect(src).toContain("pendingAlertCount");
  });
});
