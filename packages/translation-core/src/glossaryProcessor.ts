// Glossary processor (MVP5.6).
//
// Handles protected term placeholder substitution and glossary hint injection.
// DLP/sensitive detection ALWAYS takes priority — sensitive values are never
// allowed as protected terms that could be "restored" after translation.
// This module is pure and has no side effects.
//
// Placeholder design: 绝不用 \x00 等控制字符。翻译引擎（Google 等）会剥掉
// null 字节，导致还原失败并在 UI 泄露 "HXPT0"。使用 Unicode 包装标记。

export interface ProtectedTermRule {
  id: string;
  term: string;
  matchType: "exact" | "contains" | "regex";
  category: string;
}

export interface GlossaryTermRule {
  id: string;
  sourceTerm: string;
  targetTerm: string;
  sourceLang: string;
  targetLang: string;
  priority: number;
}

export interface PlaceholderMap {
  [placeholder: string]: string;
}

/** 翻译引擎不易改写的包装；勿再使用 \x00。 */
const PLACEHOLDER_OPEN = "⟦";
const PLACEHOLDER_CLOSE = "⟧";
const PLACEHOLDER_BODY = "HXPT";

export function isSensitiveAsTerm(
  term: string,
  sensitiveDetector: (text: string) => string | null
): boolean {
  return sensitiveDetector(term) !== null;
}

function makePlaceholder(index: number): string {
  return `${PLACEHOLDER_OPEN}${PLACEHOLDER_BODY}${index}${PLACEHOLDER_CLOSE}`;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAsciiWordTerm(term: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(term);
}

function buildMatchPattern(rule: ProtectedTermRule): RegExp {
  if (rule.matchType === "regex") {
    // 运营自定义正则：保留原语义，不强制忽略大小写
    return new RegExp(rule.term, "g");
  }
  const escaped = escapeRegex(rule.term);
  if (rule.matchType === "exact" && isAsciiWordTerm(rule.term)) {
    // 短品牌词（如 MI）用词界，避免误伤；忽略大小写以覆盖 XiaoMi/Xiaomi
    return new RegExp(`\\b${escaped}\\b`, "gi");
  }
  // contains / 非 ASCII exact：子串匹配，忽略大小写
  return new RegExp(escaped, "gi");
}

export function applyProtectedTerms(
  text: string,
  rules: ProtectedTermRule[],
  sensitiveDetector: (text: string) => string | null
): { text: string; placeholders: PlaceholderMap } {
  const placeholders: PlaceholderMap = {};
  let result = text;
  let index = 0;

  // 长词优先，避免短词先吃掉长品牌名的一部分
  const ordered = [...rules].sort((a, b) => b.term.length - a.term.length);

  for (const rule of ordered) {
    // 🔴 DLP 优先：sensitive 值不允许作为 protected term 使用
    if (isSensitiveAsTerm(rule.term, sensitiveDetector)) continue;

    const placeholder = makePlaceholder(index);
    let matched = false;

    try {
      const pattern = buildMatchPattern(rule);
      const replaced = result.replace(pattern, () => {
        matched = true;
        return placeholder;
      });
      if (matched) {
        placeholders[placeholder] = rule.term;
        result = replaced;
        index++;
      }
    } catch {
      // invalid regex — skip, do not crash
    }
  }

  return { text: result, placeholders };
}

/**
 * 还原保护词。兼容翻译引擎剥掉/改写包装符后只剩 HXPTn 的情况。
 */
export function restoreProtectedTerms(
  text: string,
  placeholders: PlaceholderMap,
  sensitiveDetector: (text: string) => string | null
): string {
  let result = text;
  const entries = Object.entries(placeholders);

  for (const [placeholder, original] of entries) {
    if (isSensitiveAsTerm(original, sensitiveDetector)) continue;
    if (result.includes(placeholder)) {
      result = result.split(placeholder).join(original);
    }
  }

  // 兜底：引擎剥掉 ⟦⟧ 后只剩 HXPT0 / HXPT 0 等
  for (const [placeholder, original] of entries) {
    if (isSensitiveAsTerm(original, sensitiveDetector)) continue;
    const m = placeholder.match(new RegExp(`${PLACEHOLDER_BODY}(\\d+)`));
    if (!m) continue;
    const idx = m[1];
    const loose = new RegExp(
      `(?:${escapeRegex(PLACEHOLDER_OPEN)}\\s*)?${PLACEHOLDER_BODY}\\s*${idx}(?:\\s*${escapeRegex(PLACEHOLDER_CLOSE)})?`,
      "g"
    );
    result = result.replace(loose, original);
  }

  return result;
}

export function applyGlossaryHints(
  text: string,
  sourceLang: string,
  targetLang: string,
  terms: GlossaryTermRule[]
): string {
  const matchingTerms = terms
    .filter((t) => t.sourceLang === sourceLang && t.targetLang === targetLang)
    .sort((a, b) => b.priority - a.priority);

  if (matchingTerms.length === 0) return text;

  let result = text;
  for (const term of matchingTerms) {
    try {
      const pattern = new RegExp(escapeRegex(term.sourceTerm), "gi");
      if (pattern.test(result)) {
        // reset lastIndex after test()
        pattern.lastIndex = 0;
        result = result.replace(
          new RegExp(escapeRegex(term.sourceTerm), "gi"),
          `${term.sourceTerm}[→${term.targetTerm}]`
        );
      }
    } catch {
      // invalid pattern — skip
    }
  }
  return result;
}
