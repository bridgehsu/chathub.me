import { t } from "../i18n/t";
/** 翻译语言归一 / 同源判断（桌面端，节约无效翻译调用）。 */

export function normalizeLangCode(lang: string | null | undefined): string {
  const raw = String(lang || "")
    .trim()
    .toLowerCase();
  if (!raw || raw === "auto") return raw === "auto" ? "auto" : "";
  if (raw === "zh" || raw === "zh-cn" || raw === "zh-hans" || raw.startsWith("zh-")) return "zh";
  if (raw === "en" || raw.startsWith("en-")) return "en";
  if (raw === "ms" || raw.startsWith("ms-") || raw === "msa") return "ms";
  if (raw === "id" || raw.startsWith("id-") || raw === "in") return "id";
  if (raw === "ja" || raw.startsWith("ja-")) return "ja";
  return raw.split("-")[0] || raw;
}

export function langsEquivalent(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = normalizeLangCode(a);
  const right = normalizeLangCode(b);
  if (!left || !right || left === "auto" || right === "auto") return false;
  return left === right;
}

/**
 * 廉价启发式：正文已像目标语时跳过 API（省 token）。
 * 仅覆盖常见目标语；不确定时返回 false，仍走后端检测。
 */
export function looksLikeTargetLanguage(text: string, targetLang: string): boolean {
  const target = normalizeLangCode(targetLang);
  const sample = String(text || "").replace(/\s+/g, "");
  if (!sample || !target || target === "auto") return false;
  if (target === "zh") {
    const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
    return cjk / sample.length >= 0.45;
  }
  if (target === "ja") {
    const jp = (sample.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
    return jp / sample.length >= 0.45;
  }
  if (target === "en") {
    const latin = (sample.match(/[A-Za-z]/g) || []).length;
    const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
    return latin / sample.length >= 0.55 && cjk / sample.length < 0.12;
  }
  return false;
}

export const LANG_DISPLAY: Record<string, string> = {
  auto: t("自动"),
  zh: t("中文"),
  "zh-cn": t("中文"),
  en: t("英语"),
  ms: t("马来语"),
  id: t("印尼语"),
  ja: t("日语")
};

export function displayLang(lang: string | null | undefined): string {
  const raw = String(lang || "").trim().toLowerCase();
  if (!raw) return "—";
  return LANG_DISPLAY[raw] || LANG_DISPLAY[normalizeLangCode(raw)] || raw;
}

/** TTS 模板语言（zh|en）→ 翻译 API 目标语代码 */
export function ttsLanguageToTranslateTarget(lang: "zh" | "en" | string): string {
  return normalizeLangCode(lang) === "zh" ? "zh-cn" : "en";
}
