import { describe, expect, it } from "vitest";
import { buildTextBatchRemark, parseTextSegments, textMaterialName } from "../src/media/text-utils.js";

describe("media text utils", () => {
  it("parseTextSegments splits by newline and skips empty lines", () => {
    expect(parseTextSegments("hello\n\nworld\r\n  \nfoo")).toEqual(["hello", "world", "foo"]);
  });

  it("textMaterialName truncates long content", () => {
    const long = "a".repeat(300);
    expect(textMaterialName(long).length).toBeLessThanOrEqual(255);
    expect(textMaterialName("  hi  there  ").length).toBeGreaterThan(0);
  });

  it("buildTextBatchRemark includes source label and index", () => {
    expect(buildTextBatchRemark("批次A", "phrases.txt", 0, 3)).toBe("批次A | phrases.txt #1/3");
    expect(buildTextBatchRemark(null, "phrases.txt", 2, 3)).toBe("phrases.txt #3/3");
  });
});
