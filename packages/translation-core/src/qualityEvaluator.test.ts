import { describe, it, expect } from "vitest";
import { evaluateTranslationQuality, type BlockedTermPattern, type QualityEvaluationInput } from "./qualityEvaluator.js";

const noSensitive = () => null;
const phoneDetector = (text: string) => {
  if (/\+?\d[\d\s().-]{8,}\d/.test(text)) return "PHONE";
  return null;
};

const noBlocked: BlockedTermPattern[] = [];
const noProtected: string[] = [];

function input(overrides: Partial<QualityEvaluationInput> = {}): QualityEvaluationInput {
  return {
    translatedText: "这是翻译结果",
    blockedTermPatterns: noBlocked,
    expectedProtectedTerms: noProtected,
    sensitiveDetector: noSensitive,
    ...overrides
  };
}

describe("evaluateTranslationQuality", () => {
  it("1. empty translation → score=0, emptyTranslation=true", () => {
    const r = evaluateTranslationQuality(input({ translatedText: "" }));
    expect(r.score).toBe(0);
    expect(r.emptyTranslation).toBe(true);
    expect(r.flags).toContain("EMPTY_TRANSLATION");
  });

  it("2. whitespace-only → empty", () => {
    const r = evaluateTranslationQuality(input({ translatedText: "   " }));
    expect(r.emptyTranslation).toBe(true);
  });

  it("3. unsafe sensitive in result → unsafeSensitiveDetected=true, score deducted", () => {
    const r = evaluateTranslationQuality(input({
      translatedText: "call +8613900139000 now",
      sensitiveDetector: phoneDetector
    }));
    expect(r.unsafeSensitiveDetected).toBe(true);
    expect(r.flags).toContain("UNSAFE_SENSITIVE_IN_RESULT");
    expect(r.score).toBeLessThanOrEqual(60);
  });

  it("4. protected term missing → protectedTermsPreserved=false", () => {
    const r = evaluateTranslationQuality(input({
      translatedText: "翻译结果不含品牌",
      expectedProtectedTerms: ["HX Platform"]
    }));
    expect(r.protectedTermsPreserved).toBe(false);
    expect(r.flags).toContain("PROTECTED_TERM_MISSING");
  });

  it("5. blocked term detected", () => {
    const pattern: BlockedTermPattern = {
      id: "bt1", term: "scam", matchType: "contains", severity: "high", termHash: "hash_scam"
    };
    const r = evaluateTranslationQuality(input({
      translatedText: "this is a scam message",
      blockedTermPatterns: [pattern]
    }));
    expect(r.blockedTermsDetected).toContain("hash_scam");
    expect(r.flags).toContain("BLOCKED_TERM_DETECTED");
    expect(r.score).toBeLessThan(100);
  });

  it("6. length ratio abnormal (too short) → lengthRatioOk=false", () => {
    const r = evaluateTranslationQuality(input({
      translatedText: "x",
      originalCharCount: 1000
    }));
    expect(r.lengthRatioOk).toBe(false);
    expect(r.flags).toContain("LENGTH_RATIO_ABNORMAL");
  });

  it("7. language direction mismatch → languageDirectionOk=false", () => {
    // target=zh-cn (CJK expected) but result is Latin
    const r = evaluateTranslationQuality(input({
      translatedText: "hello world this is latin text here",
      targetLang: "zh-cn"
    }));
    expect(r.languageDirectionOk).toBe(false);
    expect(r.flags).toContain("LANGUAGE_DIRECTION_MISMATCH");
  });

  it("8. regex invalid in blocked term → 不崩溃，safe fallback", () => {
    const badPattern: BlockedTermPattern = {
      id: "bt_bad", term: "((((invalid[", matchType: "regex", severity: "low", termHash: "hash_bad"
    };
    expect(() => evaluateTranslationQuality(input({
      translatedText: "hello",
      blockedTermPatterns: [badPattern]
    }))).not.toThrow();
  });

  it("9. quality metadata 不含 text 字段", () => {
    const r = evaluateTranslationQuality(input({ translatedText: "good translation 翻译结果" }));
    const json = JSON.stringify(r);
    // result object should not have any fields named *text
    expect(json).not.toContain("translatedText");
    expect(json).not.toContain("originalText");
    expect(json).not.toContain("rawText");
  });

  it("10. good translation → score=100, no flags", () => {
    const r = evaluateTranslationQuality(input({
      translatedText: "这是一段中文翻译结果",
      targetLang: "zh-cn",
      originalCharCount: 20,
      expectedProtectedTerms: ["这是"],
      sensitiveDetector: noSensitive
    }));
    expect(r.score).toBe(100);
    expect(r.flags).toHaveLength(0);
    expect(r.emptyTranslation).toBe(false);
    expect(r.protectedTermsPreserved).toBe(true);
  });

  it("11. provider error → score deducted", () => {
    const r = evaluateTranslationQuality(input({
      translatedText: "partial translation 部分翻译",
      providerError: "TIMEOUT"
    }));
    expect(r.flags).toContain("PROVIDER_ERROR");
    expect(r.score).toBeLessThan(100);
  });
});
