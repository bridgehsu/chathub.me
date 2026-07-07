// Glossary processor (MVP5.6).
//
// Handles protected term placeholder substitution and glossary hint injection.
// DLP/sensitive detection ALWAYS takes priority — sensitive values are never
// allowed as protected terms that could be "restored" after translation.
// This module is pure and has no side effects.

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

const PLACEHOLDER_PREFIX = "\x00HXPT";
const PLACEHOLDER_SUFFIX = "\x00";

export function isSensitiveAsTerm(
  term: string,
  sensitiveDetector: (text: string) => string | null
): boolean {
  return sensitiveDetector(term) !== null;
}

function makePlaceholder(index: number): string {
  return `${PLACEHOLDER_PREFIX}${index}${PLACEHOLDER_SUFFIX}`;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function applyProtectedTerms(
  text: string,
  rules: ProtectedTermRule[],
  sensitiveDetector: (text: string) => string | null
): { text: string; placeholders: PlaceholderMap } {
  const placeholders: PlaceholderMap = {};
  let result = text;
  let index = 0;

  for (const rule of rules) {
    // 🔴 DLP 优先：sensitive 值不允许作为 protected term 使用
    if (isSensitiveAsTerm(rule.term, sensitiveDetector)) continue;

    const placeholder = makePlaceholder(index);
    let matched = false;

    try {
      let pattern: RegExp;
      if (rule.matchType === "exact") {
        pattern = new RegExp(escapeRegex(rule.term), "g");
      } else if (rule.matchType === "contains") {
        pattern = new RegExp(escapeRegex(rule.term), "g");
      } else {
        // regex — may be any length, but backend already validated it
        pattern = new RegExp(rule.term, "g");
      }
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

export function restoreProtectedTerms(
  text: string,
  placeholders: PlaceholderMap,
  sensitiveDetector: (text: string) => string | null
): string {
  let result = text;
  for (const [placeholder, original] of Object.entries(placeholders)) {
    // 🔴 Double-check: never restore a value that is now detected as sensitive
    if (isSensitiveAsTerm(original, sensitiveDetector)) continue;
    result = result.split(placeholder).join(original);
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
      const pattern = new RegExp(escapeRegex(term.sourceTerm), "g");
      if (pattern.test(result)) {
        result = result.replace(
          new RegExp(escapeRegex(term.sourceTerm), "g"),
          `${term.sourceTerm}[→${term.targetTerm}]`
        );
      }
    } catch {
      // invalid pattern — skip
    }
  }
  return result;
}
