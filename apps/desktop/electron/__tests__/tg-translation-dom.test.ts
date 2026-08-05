import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "../tg-translation-dom.ts"), "utf8");

describe("tg-translation-dom blocked/protected term parity", () => {
  it("injects blocked term patterns like WA", () => {
    expect(src).toContain("configureBlockedTermsDriver");
    expect(src).toContain("__hxBlockedTermPatterns");
    expect(src).toContain("buildTgConfigureBlockedTermsInjection");
  });

  it("renders BLOCKED_TERM_DETECTED instead of silently skipping", () => {
    expect(src).toContain('error_code === "BLOCKED_TERM_DETECTED"');
    expect(src).toContain('isBlocked ? "blocked" : "failed"');
    expect(src).toContain("翻译结果含有黑名单词，已拦截展示");
  });
});
