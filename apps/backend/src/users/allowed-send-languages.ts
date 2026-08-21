/** 桌面端译发可选目标语（与 TranslationPanel 选项对齐）。 */
export const SEND_LANG_OPTIONS = [
  { value: "en", label: "英语" },
  { value: "zh-cn", label: "简体中文" },
  { value: "ms", label: "马来语" },
  { value: "id", label: "印尼语" },
  { value: "ja", label: "日语" }
] as const;

export type SendLangCode = (typeof SEND_LANG_OPTIONS)[number]["value"];

export const SEND_LANG_CODES: readonly SendLangCode[] = SEND_LANG_OPTIONS.map((o) => o.value);

export const DEFAULT_ALLOWED_SEND_LANGUAGES: SendLangCode[] = ["en"];

const SEND_LANG_SET = new Set<string>(SEND_LANG_CODES);

export function isKnownSendLang(code: string): code is SendLangCode {
  return SEND_LANG_SET.has(code);
}

/** 归一化目标语以便与 allowlist 比对（zh → zh-cn）。 */
export function normalizeSendLangCode(lang: string | null | undefined): string {
  const raw = String(lang || "")
    .trim()
    .toLowerCase();
  if (!raw) return "";
  if (raw === "zh" || raw === "zh-hans" || raw.startsWith("zh-")) return "zh-cn";
  if (raw === "en" || raw.startsWith("en-")) return "en";
  if (raw === "ms" || raw.startsWith("ms-") || raw === "msa") return "ms";
  if (raw === "id" || raw.startsWith("id-") || raw === "in") return "id";
  if (raw === "ja" || raw.startsWith("ja-")) return "ja";
  return raw;
}

/**
 * 解析并清洗允许发送语言列表。
 * 始终至少包含 en；未知代码丢弃；去重保序。
 */
export function normalizeAllowedSendLanguages(input: unknown): SendLangCode[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? (() => {
          try {
            const parsed = JSON.parse(input) as unknown;
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [];

  const seen = new Set<string>();
  const out: SendLangCode[] = [];
  for (const item of raw) {
    const code = normalizeSendLangCode(String(item ?? ""));
    if (!isKnownSendLang(code) || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  if (!seen.has("en")) {
    out.unshift("en");
  }
  return out.length > 0 ? out : [...DEFAULT_ALLOWED_SEND_LANGUAGES];
}

export function serializeAllowedSendLanguages(langs: readonly string[]): string {
  return JSON.stringify(normalizeAllowedSendLanguages(langs));
}

export function parseAllowedSendLanguages(raw: string | null | undefined): SendLangCode[] {
  return normalizeAllowedSendLanguages(raw ?? '["en"]');
}

export function isSendLangAllowed(allowed: readonly string[], targetLang: string): boolean {
  const target = normalizeSendLangCode(targetLang);
  if (!target) return false;
  const list = normalizeAllowedSendLanguages(allowed);
  return list.includes(target as SendLangCode);
}
