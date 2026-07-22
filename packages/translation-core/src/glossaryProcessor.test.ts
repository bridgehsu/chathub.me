import { describe, it, expect } from "vitest";
import {
  applyProtectedTerms,
  restoreProtectedTerms,
  applyGlossaryHints,
  isSensitiveAsTerm,
  type ProtectedTermRule,
  type GlossaryTermRule
} from "./glossaryProcessor.js";

const noSensitive = () => null;
const phoneDetector = (text: string): string | null => {
  if (/\+?\d[\d\s().-]{8,}\d/.test(text)) return "PHONE";
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) return "EMAIL";
  return null;
};

const brandRule: ProtectedTermRule = { id: "p1", term: "HX Platform", matchType: "exact", category: "brand" };
const productRule: ProtectedTermRule = { id: "p2", term: "SuperApp", matchType: "contains", category: "product" };

describe("applyProtectedTerms / restoreProtectedTerms", () => {
  it("1. protected term 翻译前占位，翻译后恢复", () => {
    const text = "Please use HX Platform to translate.";
    const { text: placeholded, placeholders } = applyProtectedTerms(text, [brandRule], noSensitive);
    expect(placeholded).not.toContain("HX Platform");
    expect(Object.keys(placeholders).length).toBe(1);
    const restored = restoreProtectedTerms(placeholded, placeholders, noSensitive);
    expect(restored).toContain("HX Platform");
    expect(restored).toBe(text);
  });

  it("1b. 翻译引擎剥掉包装符后仍能还原（避免 UI 泄露 HXPT0）", () => {
    const text = "Use MI today";
    const miRule: ProtectedTermRule = { id: "mi", term: "MI", matchType: "exact", category: "brand" };
    const { placeholders } = applyProtectedTerms(text, [miRule], noSensitive);
    const mangledByProvider = "使用 HXPT0。";
    const restored = restoreProtectedTerms(mangledByProvider, placeholders, noSensitive);
    expect(restored).toContain("MI");
    expect(restored).not.toContain("HXPT0");
  });

  it("1c. 忽略大小写匹配 XiaoMi / Xiaomi", () => {
    const rule: ProtectedTermRule = { id: "xm", term: "XiaoMi", matchType: "exact", category: "brand" };
    const text = "Using a Xiaomi phone";
    const { text: placeholded, placeholders } = applyProtectedTerms(text, [rule], noSensitive);
    expect(placeholded).not.toMatch(/Xiaomi/i);
    const fakeTranslated = `使用 ${Object.keys(placeholders)[0]} 手机`;
    const restored = restoreProtectedTerms(fakeTranslated, placeholders, noSensitive);
    expect(restored).toContain("XiaoMi");
    expect(restored).not.toContain("小米");
  });

  it("2. sensitive value 不能作为 protected term 使用 (DLP 优先)", () => {
    const sensitiveRule: ProtectedTermRule = { id: "p3", term: "+8613900139000", matchType: "exact", category: "brand" };
    const text = "contact +8613900139000 now";
    const { text: result, placeholders } = applyProtectedTerms(text, [sensitiveRule], phoneDetector);
    // sensitive term should NOT be placeholded
    expect(result).toContain("+8613900139000");
    expect(Object.keys(placeholders).length).toBe(0);
  });

  it("3. restore 时再次检查 sensitive (double check)", () => {
    const placeholders: Record<string, string> = { "⟦HXPT0⟧": "+8613900139000" };
    const restored = restoreProtectedTerms("hello ⟦HXPT0⟧ world", placeholders, phoneDetector);
    // should NOT restore the sensitive value
    expect(restored).not.toContain("+8613900139000");
  });

  it("4. regex rule — invalid regex 不崩溃", () => {
    const badRule: ProtectedTermRule = { id: "p4", term: "((((bad[", matchType: "regex", category: "brand" };
    expect(() => applyProtectedTerms("test text", [badRule], noSensitive)).not.toThrow();
  });

  it("5. multiple protected terms", () => {
    const text = "Use HX Platform and SuperApp together.";
    const { text: placeholded, placeholders } = applyProtectedTerms(text, [brandRule, productRule], noSensitive);
    expect(placeholded).not.toContain("HX Platform");
    expect(placeholded).not.toContain("SuperApp");
    const restored = restoreProtectedTerms(placeholded, placeholders, noSensitive);
    expect(restored).toContain("HX Platform");
    expect(restored).toContain("SuperApp");
  });
});

describe("applyGlossaryHints", () => {
  const terms: GlossaryTermRule[] = [
    { id: "g1", sourceTerm: "invoice", targetTerm: "发票", sourceLang: "en", targetLang: "zh-cn", priority: 10 },
    { id: "g2", sourceTerm: "payment", targetTerm: "付款", sourceLang: "en", targetLang: "zh-cn", priority: 5 }
  ];

  it("6. glossary hints 生效 (contains source term)", () => {
    const result = applyGlossaryHints("Please send the invoice", "en", "zh-cn", terms);
    expect(result).toContain("invoice");
    expect(result).toContain("发票");
  });

  it("7. 不匹配的语言对不应用 hints", () => {
    const result = applyGlossaryHints("Please send the invoice", "en", "ja", terms);
    expect(result).toBe("Please send the invoice");
  });

  it("8. 空 terms 返回原文", () => {
    const result = applyGlossaryHints("hello world", "en", "zh-cn", []);
    expect(result).toBe("hello world");
  });
});

describe("isSensitiveAsTerm", () => {
  it("9. phone number is sensitive", () => {
    expect(isSensitiveAsTerm("+8613900139000", phoneDetector)).toBe(true);
  });

  it("10. email is sensitive", () => {
    expect(isSensitiveAsTerm("user@example.com", phoneDetector)).toBe(true);
  });

  it("11. brand name is not sensitive", () => {
    expect(isSensitiveAsTerm("HX Platform", phoneDetector)).toBe(false);
  });
});
