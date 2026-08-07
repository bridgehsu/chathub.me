import { describe, expect, it } from "vitest";
import { crashErrorNameFromReason, firstStackLocation, sanitizeStack } from "../crash-report";

describe("crash-report sanitizers", () => {
  it("keeps stack frames and drops the Error.message first line", () => {
    const raw = "TypeError: boom with user text\n    at foo (D:/app/dist-electron/main.js:10:2)\n    at bar (D:/app/dist-electron/main.js:20:4)";
    const cleaned = sanitizeStack(raw);
    expect(cleaned).toContain("at foo");
    expect(cleaned).toContain("at bar");
    expect(cleaned).not.toContain("boom with user text");
  });

  it("extracts a short file:line location from the first frame", () => {
    const stack = "    at Object.<anonymous> (D:/jxz-next/hx-translator/apps/desktop/dist-electron/main.js:5616:5)";
    expect(firstStackLocation(stack)).toBe("dist-electron/main.js:5616:5");
  });

  it("names non-Error rejection reasons by typeof only", () => {
    expect(crashErrorNameFromReason(new TypeError("x"))).toBe("TypeError");
    expect(crashErrorNameFromReason("secret")).toBe("string");
    expect(crashErrorNameFromReason(null)).toBe("UnhandledRejection");
  });
});
