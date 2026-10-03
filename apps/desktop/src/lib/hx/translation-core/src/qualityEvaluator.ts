// Translation quality evaluator (MVP5.6).
//
// Pure, side-effect-free. Evaluates translation result quality based on local
// rules. NEVER receives or stores raw text, original text, or translated text
// in audit metadata — only scores, flags, and hashes.

export type QualityFlag =
  | "EMPTY_TRANSLATION"
  | "UNSAFE_SENSITIVE_IN_RESULT"
  | "PROTECTED_TERM_MISSING"
  | "BLOCKED_TERM_DETECTED"
  | "LANGUAGE_DIRECTION_MISMATCH"
  | "LENGTH_RATIO_ABNORMAL"
  | "PROVIDER_ERROR";

export interface BlockedTermPattern {
  id: string;
  term: string;
  matchType: "exact" | "contains" | "regex";
  severity: string;
  termHash: string;
}

export interface QualityEvaluationInput {
  translatedText: string;
  sourceLang?: string;
  targetLang?: string;
  originalCharCount?: number;
  blockedTermPatterns: BlockedTermPattern[];
  expectedProtectedTerms: string[];
  providerError?: string;
  sensitiveDetector?: (text: string) => string | null;
}

export interface QualityEvaluationResult {
  score: number;
  flags: QualityFlag[];
  blockedTermsDetected: string[];
  protectedTermsPreserved: boolean;
  languageDirectionOk: boolean;
  unsafeSensitiveDetected: boolean;
  lengthRatioOk: boolean;
  emptyTranslation: boolean;
  reasonCodes: string[];
}

function matchesTerm(text: string, pattern: BlockedTermPattern): boolean {
  const lower = text.toLowerCase();
  const term = pattern.term.toLowerCase();
  try {
    if (pattern.matchType === "exact") return lower === term;
    if (pattern.matchType === "contains") return lower.includes(term);
    if (pattern.matchType === "regex") {
      const re = new RegExp(pattern.term, "i");
      return re.test(text);
    }
  } catch {
    // invalid regex — safe fallback: no match
  }
  return false;
}

const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿ｦ-ﾟ]/;
const ARABIC_RE = /[؀-ۿ]/;
const LATIN_RE = /[a-zA-Z]/;

function detectScript(text: string): "cjk" | "arabic" | "latin" | "other" {
  if (CJK_RE.test(text)) return "cjk";
  if (ARABIC_RE.test(text)) return "arabic";
  if (LATIN_RE.test(text)) return "latin";
  return "other";
}

function langToExpectedScript(lang: string): "cjk" | "arabic" | "latin" | "other" | null {
  const l = lang.toLowerCase();
  if (l.startsWith("zh") || l === "ja" || l === "ko") return "cjk";
  if (l === "ar" || l.startsWith("ar-")) return "arabic";
  if (["en", "fr", "de", "es", "pt", "it", "nl", "pl", "ru", "tr", "id", "ms"].some((p) => l.startsWith(p))) return "latin";
  return null;
}

export function evaluateTranslationQuality(input: QualityEvaluationInput): QualityEvaluationResult {
  const flags: QualityFlag[] = [];
  const reasonCodes: string[] = [];
  let score = 100;

  const text = input.translatedText;

  // 1. Empty translation
  const emptyTranslation = !text || text.trim().length === 0;
  if (emptyTranslation) {
    flags.push("EMPTY_TRANSLATION");
    reasonCodes.push("EMPTY_TRANSLATION");
    return {
      score: 0, flags, blockedTermsDetected: [], protectedTermsPreserved: true,
      languageDirectionOk: true, unsafeSensitiveDetected: false,
      lengthRatioOk: true, emptyTranslation: true, reasonCodes
    };
  }

  // 2. Provider error
  if (input.providerError) {
    flags.push("PROVIDER_ERROR");
    reasonCodes.push("PROVIDER_ERROR:" + input.providerError.slice(0, 32));
    score -= 20;
  }

  // 3. Unsafe sensitive in result
  let unsafeSensitiveDetected = false;
  if (input.sensitiveDetector) {
    const sensitiveType = input.sensitiveDetector(text);
    if (sensitiveType) {
      flags.push("UNSAFE_SENSITIVE_IN_RESULT");
      reasonCodes.push("UNSAFE_SENSITIVE:" + sensitiveType);
      score -= 40;
      unsafeSensitiveDetected = true;
    }
  }

  // 4. Protected terms preserved
  let protectedTermsPreserved = true;
  if (input.expectedProtectedTerms.length > 0) {
    const missing = input.expectedProtectedTerms.filter((term) => !text.includes(term));
    if (missing.length > 0) {
      flags.push("PROTECTED_TERM_MISSING");
      reasonCodes.push("PROTECTED_TERM_MISSING:count=" + missing.length);
      score -= 20;
      protectedTermsPreserved = false;
    }
  }

  // 5. Blocked terms detected
  const blockedTermsDetected: string[] = [];
  for (const pattern of input.blockedTermPatterns) {
    if (matchesTerm(text, pattern)) {
      blockedTermsDetected.push(pattern.termHash);
      flags.push("BLOCKED_TERM_DETECTED");
      reasonCodes.push("BLOCKED_TERM:" + pattern.termHash.slice(0, 16));
      score -= 30;
    }
  }

  // 6. Language direction mismatch
  let languageDirectionOk = true;
  if (input.targetLang) {
    const expectedScript = langToExpectedScript(input.targetLang);
    if (expectedScript !== null && expectedScript !== "other") {
      const actualScript = detectScript(text);
      if (actualScript !== "other" && actualScript !== expectedScript) {
        flags.push("LANGUAGE_DIRECTION_MISMATCH");
        reasonCodes.push("LANGUAGE_DIRECTION_MISMATCH:expected=" + expectedScript + ",got=" + actualScript);
        score -= 10;
        languageDirectionOk = false;
      }
    }
  }

  // 7. Length ratio abnormal
  let lengthRatioOk = true;
  if (input.originalCharCount !== undefined && input.originalCharCount > 0) {
    const ratio = text.length / input.originalCharCount;
    if (ratio < 0.1 || ratio > 10) {
      flags.push("LENGTH_RATIO_ABNORMAL");
      reasonCodes.push("LENGTH_RATIO:" + ratio.toFixed(2));
      score -= 10;
      lengthRatioOk = false;
    }
  }

  score = Math.max(0, Math.min(100, score));

  return {
    score,
    flags: [...new Set(flags)],
    blockedTermsDetected,
    protectedTermsPreserved,
    languageDirectionOk,
    unsafeSensitiveDetected,
    lengthRatioOk,
    emptyTranslation: false,
    reasonCodes
  };
}
