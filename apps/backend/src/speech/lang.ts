/** 语言代码归一（与桌面端 translationLang 对齐，用于同源跳过）。 */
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

/** 廉价启发式：正文已像目标语时跳过翻译。 */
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
