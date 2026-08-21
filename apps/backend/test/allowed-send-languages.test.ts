import { describe, expect, it } from "vitest";
import {
  DEFAULT_ALLOWED_SEND_LANGUAGES,
  isSendLangAllowed,
  normalizeAllowedSendLanguages,
  parseAllowedSendLanguages,
  serializeAllowedSendLanguages
} from "../src/users/allowed-send-languages.js";

describe("allowed-send-languages", () => {
  it("defaults to English only", () => {
    expect(parseAllowedSendLanguages(undefined)).toEqual(DEFAULT_ALLOWED_SEND_LANGUAGES);
    expect(parseAllowedSendLanguages("[]")).toEqual(["en"]);
    expect(normalizeAllowedSendLanguages([])).toEqual(["en"]);
  });

  it("keeps English even when omitted and drops unknown codes", () => {
    expect(normalizeAllowedSendLanguages(["zh-cn", "xx", "ms"])).toEqual(["en", "zh-cn", "ms"]);
    expect(serializeAllowedSendLanguages(["ja"])).toBe(JSON.stringify(["en", "ja"]));
  });

  it("normalizes zh variants for allow checks", () => {
    const allowed = parseAllowedSendLanguages('["en","zh-cn"]');
    expect(isSendLangAllowed(allowed, "zh")).toBe(true);
    expect(isSendLangAllowed(allowed, "zh-CN")).toBe(true);
    expect(isSendLangAllowed(allowed, "ja")).toBe(false);
  });
});
