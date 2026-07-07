import { describe, it, expect } from "vitest";
import { evaluateDlpPolicies, DEFAULT_DLP_POLICIES, type DlpPolicy } from "../dlp-policy-engine.js";

const SAMPLE = {
  PHONE: "+14155550132",
  EMAIL: "john@example.com",
  CARD: "4111 1111 1111 1111",
  ETH: "0xabcdef0123456789abcdef0123456789abcdef01",
  MNEMONIC: "abandon ability able about above absent absorb abstract absurd abuse access accident",
  TENDIGIT: "1234567890"
};

const evalOut = (text: string, dir: "incoming" | "outgoing" | "recent_window" = "outgoing", role = "Agent", policies = DEFAULT_DLP_POLICIES) =>
  evaluateDlpPolicies({ direction: dir, platform: "whatsapp", role, text }, policies);

describe("M3.11 evaluateDlpPolicies — three levels via default seed", () => {
  it("Level 1: bank card → lock_chat", () => {
    const o = evalOut("pay to card " + SAMPLE.CARD);
    expect(o.matched).toBe(true);
    expect(o.highest_level).toBe("LEVEL_1_LOCK_CHAT");
    expect(o.action).toBe("lock_chat");
  });
  it("Level 1: crypto address → lock_chat", () => {
    expect(evalOut("wallet " + SAMPLE.ETH).action).toBe("lock_chat");
  });
  it("Level 1: mnemonic → lock_chat", () => {
    expect(evalOut(SAMPLE.MNEMONIC).action).toBe("lock_chat");
  });
  it("Level 2: phone (outgoing) → replace_with_placeholder with 🔒", () => {
    const o = evalOut("call me at " + SAMPLE.PHONE);
    expect(o.highest_level).toBe("LEVEL_2_REPLACE_AND_ALERT");
    expect(o.action).toBe("replace_with_placeholder");
    expect(o.placeholder).toBe("🔒");
  });
  it("Level 2: email (outgoing) → replace_with_placeholder", () => {
    expect(evalOut("mail me " + SAMPLE.EMAIL).action).toBe("replace_with_placeholder");
  });
  it("Level 3: observation keyword → alert_only", () => {
    const o = evalOut("可以私下联系我吗");
    expect(o.highest_level).toBe("LEVEL_3_ALERT_ONLY");
    expect(o.action).toBe("alert_only");
  });
  it("plain text → no match", () => {
    const o = evalOut("see you tomorrow near the cafe");
    expect(o.matched).toBe(false);
    expect(o.action).toBe("none");
  });
});

describe("M3.11 multi-rule highest-level-wins", () => {
  it("phone (L2) + bank card (L1) in one message → lock_chat (L1 wins)", () => {
    const o = evalOut("card " + SAMPLE.CARD + " phone " + SAMPLE.PHONE);
    expect(o.action).toBe("lock_chat");
    expect(o.matched_policy_ids.length).toBeGreaterThanOrEqual(2); // both recorded
    expect(o.levels).toContain("LEVEL_1_LOCK_CHAT");
    expect(o.levels).toContain("LEVEL_2_REPLACE_AND_ALERT");
  });
});

describe("M3.11 rule types", () => {
  it("RECENT_10_WINDOW: split across messages → lock_chat", () => {
    const o = evaluateDlpPolicies(
      { direction: "recent_window", platform: "whatsapp", role: "Agent", recentMessages: ["one two three", "four five six", "seven eight nine"] },
      DEFAULT_DLP_POLICIES
    );
    expect(o.action).toBe("lock_chat");
  });
  it("REGEX rule matches", () => {
    const policy: DlpPolicy = {
      id: "r1", name: "regex test", level: "LEVEL_2_REPLACE_AND_ALERT", rule_type: "REGEX",
      enabled: true, priority: 50, conditions: { regex: "ABC-\\d{4}" }, actions: ["replace_with_placeholder"], scan_direction: "all"
    };
    expect(evalOut("ref ABC-1234 here", "outgoing", "Agent", [policy]).action).toBe("replace_with_placeholder");
    expect(evalOut("no code here", "outgoing", "Agent", [policy]).matched).toBe(false);
  });
  it("KEYWORD rule is case-insensitive", () => {
    const policy: DlpPolicy = {
      id: "k1", name: "kw", level: "LEVEL_3_ALERT_ONLY", rule_type: "KEYWORD",
      enabled: true, priority: 10, conditions: { keywords: ["WhatsApp"] }, actions: ["alert_only"], scan_direction: "all"
    };
    expect(evalOut("moving to whatsapp", "outgoing", "Agent", [policy]).matched).toBe(true);
  });
});

describe("M3.11 enable/disable + scope", () => {
  it("disabled policy does not apply", () => {
    const policy: DlpPolicy = {
      id: "d1", name: "disabled", level: "LEVEL_1_LOCK_CHAT", rule_type: "SENSITIVE_TYPE",
      enabled: false, priority: 90, conditions: { sensitive_types: ["PHONE"] }, actions: ["lock_chat"], scan_direction: "all"
    };
    expect(evalOut("call " + SAMPLE.PHONE, "outgoing", "Agent", [policy]).matched).toBe(false);
  });
  it("role scope mismatch does not apply", () => {
    const policy: DlpPolicy = {
      id: "rs1", name: "admin only", level: "LEVEL_1_LOCK_CHAT", rule_type: "SENSITIVE_TYPE",
      enabled: true, priority: 90, conditions: { sensitive_types: ["PHONE"] }, actions: ["lock_chat"],
      applies_to_roles: ["Admin"], scan_direction: "all"
    };
    expect(evalOut("call " + SAMPLE.PHONE, "outgoing", "Agent", [policy]).matched).toBe(false);
    expect(evalOut("call " + SAMPLE.PHONE, "outgoing", "Admin", [policy]).matched).toBe(true);
  });
  it("platform scope mismatch does not apply", () => {
    const policy: DlpPolicy = {
      id: "ps1", name: "tg only", level: "LEVEL_1_LOCK_CHAT", rule_type: "SENSITIVE_TYPE",
      enabled: true, priority: 90, conditions: { sensitive_types: ["PHONE"] }, actions: ["lock_chat"],
      applies_to_platforms: ["telegram"], scan_direction: "all"
    };
    expect(evaluateDlpPolicies({ direction: "outgoing", platform: "whatsapp", role: "Agent", text: "call " + SAMPLE.PHONE }, [policy]).matched).toBe(false);
  });
  it("outgoing-only rule does not fire on incoming", () => {
    expect(evalOut("call " + SAMPLE.PHONE, "incoming").matched).toBe(false); // seed phone rule is outgoing-only
  });
});

describe("M3.11 privacy: output carries no plaintext", () => {
  it("evaluation output has no original values; hash is non-reversible", () => {
    const o = evalOut("card " + SAMPLE.CARD + " phone " + SAMPLE.PHONE + " mail " + SAMPLE.EMAIL);
    const json = JSON.stringify(o);
    expect(json).not.toContain(SAMPLE.CARD);
    expect(json).not.toContain("4111");
    expect(json).not.toContain(SAMPLE.PHONE);
    expect(json).not.toContain(SAMPLE.EMAIL);
    expect(o.risk_hash).not.toContain("4111");
  });
  it("risk_hash is stable for the same match set (dedup key)", () => {
    const a = evalOut("card " + SAMPLE.CARD);
    const b = evalOut("card " + SAMPLE.CARD);
    expect(a.risk_hash).toBe(b.risk_hash);
  });
});

describe("M3.11 default seed", () => {
  it("ships 7 default policies across all three levels", () => {
    expect(DEFAULT_DLP_POLICIES.length).toBe(7);
    const levels = new Set(DEFAULT_DLP_POLICIES.map((p) => p.level));
    expect(levels.has("LEVEL_1_LOCK_CHAT")).toBe(true);
    expect(levels.has("LEVEL_2_REPLACE_AND_ALERT")).toBe(true);
    expect(levels.has("LEVEL_3_ALERT_ONLY")).toBe(true);
    expect(DEFAULT_DLP_POLICIES.every((p) => p.enabled)).toBe(true);
  });
});
