export interface SafeLanguageSettings {
  source_lang: string;
  target_lang: string;
  send_target_lang: string;
}

export interface SafeTranslationToggles {
  recv_on: boolean;
  send_on: boolean;
}

const GLOBAL_KEY = "hx_translation_language_settings";
const CONVERSATION_KEY = "hx_translation_conversation_language_settings";
const TOGGLES_KEY = "hx_translation_toggles";
const DEFAULT_SETTINGS: SafeLanguageSettings = { source_lang: "auto", target_lang: "zh-cn", send_target_lang: "en" };
const DEFAULT_TOGGLES: SafeTranslationToggles = { recv_on: true, send_on: true };
const LANG_RE = /^[a-z]{2,8}(?:-[a-z0-9]{2,8})?$|^auto$/i;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function clean(settings: Partial<SafeLanguageSettings> | null | undefined): SafeLanguageSettings {
  return {
    source_lang: LANG_RE.test(settings?.source_lang ?? "") ? String(settings?.source_lang).toLowerCase() : DEFAULT_SETTINGS.source_lang,
    target_lang: LANG_RE.test(settings?.target_lang ?? "") ? String(settings?.target_lang).toLowerCase() : DEFAULT_SETTINGS.target_lang,
    send_target_lang: LANG_RE.test(settings?.send_target_lang ?? "") && String(settings?.send_target_lang).toLowerCase() !== "auto"
      ? String(settings?.send_target_lang).toLowerCase()
      : DEFAULT_SETTINGS.send_target_lang
  };
}

function readJson(key: string): unknown {
  const s = storage();
  if (!s) return null;
  try {
    return JSON.parse(s.getItem(key) ?? "null") as unknown;
  } catch {
    return null;
  }
}

export function readGlobalLanguageSettings(): SafeLanguageSettings {
  return clean(readJson(GLOBAL_KEY) as Partial<SafeLanguageSettings> | null);
}

export function saveGlobalLanguageSettings(settings: Partial<SafeLanguageSettings>): SafeLanguageSettings {
  const next = clean(settings);
  storage()?.setItem(GLOBAL_KEY, JSON.stringify(next));
  return next;
}

function cleanToggles(toggles: Partial<SafeTranslationToggles> | null | undefined): SafeTranslationToggles {
  return {
    recv_on: typeof toggles?.recv_on === "boolean" ? toggles.recv_on : DEFAULT_TOGGLES.recv_on,
    send_on: typeof toggles?.send_on === "boolean" ? toggles.send_on : DEFAULT_TOGGLES.send_on
  };
}

export function readTranslationToggles(): SafeTranslationToggles {
  return cleanToggles(readJson(TOGGLES_KEY) as Partial<SafeTranslationToggles> | null);
}

export function saveTranslationToggles(toggles: Partial<SafeTranslationToggles>): SafeTranslationToggles {
  const current = readTranslationToggles();
  const next = cleanToggles({ ...current, ...toggles });
  storage()?.setItem(TOGGLES_KEY, JSON.stringify(next));
  return next;
}

export function readConversationLanguageSettings(conversationFingerprintHash: string): SafeLanguageSettings {
  const all = readJson(CONVERSATION_KEY);
  if (!all || typeof all !== "object") return readGlobalLanguageSettings();
  const row = (all as Record<string, unknown>)[conversationFingerprintHash];
  return clean(row as Partial<SafeLanguageSettings> | null);
}

export function saveConversationLanguageSettings(conversationFingerprintHash: string, settings: Partial<SafeLanguageSettings>): SafeLanguageSettings {
  const s = storage();
  const next = clean(settings);
  if (!s) return next;
  const all = readJson(CONVERSATION_KEY);
  const safe = all && typeof all === "object" ? all as Record<string, unknown> : {};
  if (/^[A-Za-z0-9:_-]{8,256}$/.test(conversationFingerprintHash)) {
    safe[conversationFingerprintHash] = next;
    s.setItem(CONVERSATION_KEY, JSON.stringify(safe));
  }
  return next;
}

export function languageSettingsStorageSafety(): {
  settings_storage_no_secret: true;
  settings_storage_no_chat_text: true;
  stores_language_codes_only: true;
} {
  return {
    settings_storage_no_secret: true,
    settings_storage_no_chat_text: true,
    stores_language_codes_only: true
  };
}
