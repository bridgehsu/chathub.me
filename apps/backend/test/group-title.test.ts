import { describe, expect, it } from "vitest";
import { isWeakGroupTitle, resolveIncomingGroupTitle } from "../src/archive/group-title.js";

describe("group-title", () => {
  it("detects phone-like and masked titles as weak", () => {
    expect(isWeakGroupTitle("+86 ***0943")).toBe(true);
    expect(isWeakGroupTitle("8613800138000")).toBe(true);
    expect(isWeakGroupTitle("LDiud、jxz")).toBe(true);
    expect(isWeakGroupTitle("导出测试")).toBe(false);
  });

  it("does not accept weak overwrite of a strong title", () => {
    expect(resolveIncomingGroupTitle("+86 ***0943", "导出测试")).toEqual({
      accept: null,
      changed: false
    });
    expect(resolveIncomingGroupTitle("导出测试", "导出测试")).toEqual({
      accept: null,
      changed: false
    });
    expect(resolveIncomingGroupTitle("新群名", "导出测试")).toEqual({
      accept: "新群名",
      changed: true
    });
  });
});
