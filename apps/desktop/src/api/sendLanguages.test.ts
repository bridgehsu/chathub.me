import { describe, expect, it } from "vitest";
import { assertSendTextMatchesAllowedLanguages } from "./sendLanguages.js";

describe("assertSendTextMatchesAllowedLanguages", () => {
  it("allows English-only text when only en is permitted", () => {
    expect(assertSendTextMatchesAllowedLanguages("Hello world 123!", ["en"])).toEqual({ ok: true });
  });

  it("blocks Chinese when only en is permitted", () => {
    const r = assertSendTextMatchesAllowedLanguages("Hello 你好", ["en"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("中文");
  });

  it("blocks Japanese kana when only en is permitted", () => {
    const r = assertSendTextMatchesAllowedLanguages("こんにちは", ["en"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("日文");
  });

  it("allows Chinese when zh-cn is permitted", () => {
    expect(assertSendTextMatchesAllowedLanguages("你好世界", ["en", "zh-cn"])).toEqual({ ok: true });
  });

  it("allows Japanese when ja is permitted", () => {
    expect(assertSendTextMatchesAllowedLanguages("こんにちは世界", ["en", "ja"])).toEqual({ ok: true });
  });
});
