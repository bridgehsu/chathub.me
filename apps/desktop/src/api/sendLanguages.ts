import { t } from "../i18n/t";
/** 译发可选目标语（与后端 users/allowed-send-languages 对齐）。 */
export const SEND_LANG_OPTIONS = [
  { value: "en", label: "英语" },
  { value: "zh-cn", label: "简体中文" },
  { value: "ms", label: "马来语" },
  { value: "id", label: "印尼语" },
  { value: "ja", label: "日语" }
] as const;

export type SendLangCode = (typeof SEND_LANG_OPTIONS)[number]["value"];

export const DEFAULT_ALLOWED_SEND_LANGUAGES: SendLangCode[] = ["en"];

export function normalizeAllowedSendLanguages(input: unknown): SendLangCode[] {
  const known = new Set<string>(SEND_LANG_OPTIONS.map((o) => o.value));
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const out: SendLangCode[] = [];
  for (const item of raw) {
    const code = String(item ?? "")
      .trim()
      .toLowerCase();
    const normalized = code === "zh" || code.startsWith("zh-") ? "zh-cn" : code;
    if (!known.has(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized as SendLangCode);
  }
  if (!seen.has("en")) out.unshift("en");
  return out.length > 0 ? out : [...DEFAULT_ALLOWED_SEND_LANGUAGES];
}

export function clampSendTargetLang(
  current: string | null | undefined,
  allowed: readonly string[] | null | undefined
): SendLangCode {
  const list = normalizeAllowedSendLanguages(allowed ?? DEFAULT_ALLOWED_SEND_LANGUAGES);
  const code = String(current || "")
    .trim()
    .toLowerCase();
  const normalized = code === "zh" || code.startsWith("zh-") ? "zh-cn" : code;
  if (list.includes(normalized as SendLangCode)) return normalized as SendLangCode;
  return list[0] ?? "en";
}

const CJK_RE = /[\u4e00-\u9fff]/;
const KANA_RE = /[\u3040-\u30ff]/;
const HANGUL_RE = /[\uac00-\ud7af]/;
const ARABIC_RE = /[\u0600-\u06ff]/;
const CYRILLIC_RE = /[\u0400-\u04ff]/;

function allowedLabels(allowed: readonly SendLangCode[]): string {
  const map = new Map(SEND_LANG_OPTIONS.map((o) => [o.value, o.label] as const));
  return allowed.map((code) => t(map.get(code) || code)).join(t("、"));
}

/**
 * 发送前扫描正文脚本：仅限制「真正发出」的内容是否落在账号允许发送语言对应的文字体系内。
 * 例如仅允许英语时，出现中文 / 日文假名等则拦截。
 */
export function assertSendTextMatchesAllowedLanguages(
  text: string,
  allowedInput: readonly string[] | null | undefined
): { ok: true } | { ok: false; message: string } {
  const allowed = normalizeAllowedSendLanguages(allowedInput ?? DEFAULT_ALLOWED_SEND_LANGUAGES);
  const sample = String(text || "");
  if (!sample.trim()) return { ok: true };

  const allowCjk = allowed.some((c) => c === "zh-cn" || c === "ja");
  const allowKana = allowed.includes("ja");
  // en / ms / id 均以拉丁字母为主，不因拉丁文拦截

  const hits: string[] = [];
  if (CJK_RE.test(sample) && !allowCjk) hits.push(t("中文"));
  if (KANA_RE.test(sample) && !allowKana) hits.push(t("日文"));
  if (HANGUL_RE.test(sample)) hits.push(t("韩文"));
  if (ARABIC_RE.test(sample)) hits.push(t("阿拉伯文"));
  if (CYRILLIC_RE.test(sample)) hits.push(t("西里尔文"));

  if (hits.length === 0) return { ok: true };

  const unique = [...new Set(hits)];
  return {
    ok: false,
    message: t("检测到非允许语言字符（{hits}），当前账号仅允许发送：{allowed}。请改为对应语言后再发送。", {
      hits: unique.join(t("、")),
      allowed: allowedLabels(allowed)
    })
  };
}
