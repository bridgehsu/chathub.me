import { describe, it, expect } from "vitest";
import { buildDlpNotifyTemplateVars, formatRuleHitSummary } from "../src/dlp/alert-notify.js";
import { DEFAULT_DLP_NOTIFY_TEXT } from "../src/dlp/notify-settings.js";

describe("DLP alert notify templates", () => {
  it("includes trigger_text in template variables", () => {
    const vars = buildDlpNotifyTemplateVars(
      {
        tenantId: "t1",
        eventId: "a1",
        kind: "alert",
        username: "agent1",
        role: "Agent",
        platform: "whatsapp",
        severity: "high",
        ruleIds: ["p1"],
        sensitiveTypes: ["PHONE_LIKE_SEQUENCE"],
        counts: { digit_unit_count: 10 },
        actionTaken: "alert_only",
        triggerText: "my number 1234567890",
        createdAt: new Date("2026-08-18T07:00:00.000Z")
      },
      "最近10条窗口 · 测试规则"
    );
    expect(vars.trigger_text).toBe("my number 1234567890");
    const text = DEFAULT_DLP_NOTIFY_TEXT.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? "");
    expect(text).toContain("my number 1234567890");
    expect(text).toContain("最近10条窗口 · 测试规则");
  });

  it("uses em dash when trigger_text is absent", () => {
    const vars = buildDlpNotifyTemplateVars(
      {
        tenantId: "t1",
        eventId: "a1",
        kind: "lock",
        username: null,
        role: "Agent",
        platform: "telegram",
        severity: "critical",
        ruleIds: [],
        sensitiveTypes: [],
        counts: {},
        actionTaken: "lock_chat",
        createdAt: new Date()
      },
      "—"
    );
    expect(vars.trigger_text).toBe("—");
  });

  it("groups multiple RECENT_10_WINDOW rules under one type label", () => {
    const reason = formatRuleHitSummary(
      ["p1", "p2"],
      [
        { id: "p1", name: "最近10条长数字锁定", ruleType: "RECENT_10_WINDOW" },
        { id: "p2", name: "替换长数字锁定", ruleType: "RECENT_10_WINDOW" }
      ]
    );
    expect(reason).toBe("最近10条窗口 · 最近10条长数字锁定、替换长数字锁定");
  });
});
