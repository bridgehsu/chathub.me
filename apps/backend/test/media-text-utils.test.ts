import { describe, expect, it } from "vitest";
import {
  buildTextBatchRemark,
  decodeTextBytes,
  parseTextSegments,
  textMaterialName
} from "../src/media/text-utils.js";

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

  it("decodeTextBytes keeps utf-8 and strips bom", () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from("你好", "utf8")]);
    expect(decodeTextBytes(bom)).toBe("你好");
    expect(decodeTextBytes(Buffer.from("hello", "utf8"))).toBe("hello");
  });

  it("decodeTextBytes falls back to gb18030 for ansi chinese txt", () => {
    // “你好” 的 GBK/GB18030 编码
    const gbk = Buffer.from([0xc4, 0xe3, 0xba, 0xc3]);
    expect(decodeTextBytes(gbk)).toBe("你好");
  });
});
