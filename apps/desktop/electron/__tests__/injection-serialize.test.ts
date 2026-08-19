import { describe, expect, it } from "vitest";
import { serializeForInjection } from "../injection-serialize.js";
import { firstHit, getTgConversationRoot } from "../tg-adapter.js";
import { detectNumericRisk } from "../numeric-sequence-detector.js";

describe("serializeForInjection", () => {
  it("rewrites CommonJS module refs to local var names", () => {
    const s = serializeForInjection(getTgConversationRoot);
    expect(s).not.toMatch(/exports\./);
    expect(s).not.toMatch(/tg_adapter_js_1\./);
    expect(s).toContain("TG_CONV_ROOT_SELS");
    expect(s).toContain("firstHit");
  });

  it("rewrites numeric detector refs", () => {
    const s = serializeForInjection(detectNumericRisk);
    expect(s).not.toMatch(/numeric_sequence_detector_js_1\./);
    expect(s).toContain("stripRecentDlpTimeNoise");
  });

  it("rewrites (0, ns.export) style access", () => {
    const s = serializeForInjection(firstHit);
    expect(s).not.toMatch(/\(0,/);
  });
});
