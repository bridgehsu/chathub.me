import { describe, expect, it, beforeEach } from "vitest";
import {
  languageSettingsStorageSafety,
  readConversationLanguageSettings,
  readGlobalLanguageSettings,
  readTranslationToggles,
  saveConversationLanguageSettings,
  saveGlobalLanguageSettings,
  saveTranslationToggles
} from "./translationSettings.js";

describe("MVP5.3 safe local translation language settings", () => {
  beforeEach(() => localStorage.clear());

  it("stores global and conversation language settings without secrets or chat text", () => {
    const global = saveGlobalLanguageSettings({ source_lang: "auto", target_lang: "ms", send_target_lang: "en" });
    const conversation = saveConversationLanguageSettings("conv_hash_safe_language", { source_lang: "en", target_lang: "zh-cn", send_target_lang: "ms" });
    expect(global).toEqual({ source_lang: "auto", target_lang: "ms", send_target_lang: "en" });
    expect(conversation).toEqual({ source_lang: "en", target_lang: "zh-cn", send_target_lang: "ms" });
    expect(readGlobalLanguageSettings().target_lang).toBe("ms");
    expect(readGlobalLanguageSettings().send_target_lang).toBe("en");
    expect(readConversationLanguageSettings("conv_hash_safe_language").source_lang).toBe("en");
    expect(readConversationLanguageSettings("conv_hash_safe_language").send_target_lang).toBe("ms");
    const stored = JSON.stringify(localStorage);
    expect(stored).not.toMatch(/api_key|token|secret|password|message_text|raw_text|contact_name/i);
    expect(languageSettingsStorageSafety()).toMatchObject({
      settings_storage_no_secret: true,
      settings_storage_no_chat_text: true,
      stores_language_codes_only: true
    });
  });

  it("rejects unsafe language values and falls back to defaults", () => {
    const saved = saveGlobalLanguageSettings({ source_lang: "hello world", target_lang: "key=secret", send_target_lang: "auto" });
    expect(saved).toEqual({ source_lang: "auto", target_lang: "zh-cn", send_target_lang: "en" });
  });

  it("stores translation toggles as booleans only", () => {
    expect(readTranslationToggles()).toEqual({ recv_on: true, send_on: true });
    saveTranslationToggles({ recv_on: false });
    expect(readTranslationToggles()).toEqual({ recv_on: false, send_on: true });
    const stored = JSON.stringify(localStorage);
    expect(stored).toContain("recv_on");
    expect(stored).not.toMatch(/api_key|token|secret|password|message_text|raw_text|contact_name/i);
  });
});
