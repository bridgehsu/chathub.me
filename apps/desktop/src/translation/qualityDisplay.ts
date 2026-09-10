// Translation quality display (MVP5.6).
//
// Evaluates translation quality using local rules and decides what to show
// to the user. NEVER auto-inserts into the input box if blocked term is
// detected. Never auto-sends. Send Guard remains on.
//
// DLP / sensitive detection always runs BEFORE protected term processing.

import { t } from "../i18n/t";
import {
  evaluateTranslationQuality,
  applyProtectedTerms,
  restoreProtectedTerms,
  applyGlossaryHints,
  isSensitiveAsTerm,
  textLooksLikeBip39Mnemonic,
  type QualityEvaluationResult,
  type PlaceholderMap,
  type ProtectedTermRule,
  type GlossaryTermRule,
  type BlockedTermPattern
} from "@hx/translation-core";

// Inline sensitive detector — mirrors the backend sanitize logic.
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const ETH_RE = /0x[a-fA-F0-9]{40}/;
const BTC_RE = /\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}\b/;
const TRON_RE = /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/;
const BANK_CARD_RE = /(?:\d[ -]?){13,19}/;
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/;

export type QualityStatus =
  | "ok"
  | "low_quality"
  | "blocked_term_detected"
  | "protected_term_missing"
  | "unsafe_sensitive_in_result"
  | "empty_translation";

export interface QualityDisplayResult {
  status: QualityStatus;
  score: number;
  flags: string[];
  canAutoInsert: boolean;
  requiresUserConfirmation: boolean;
  warningMessage: string | null;
  qualityResult: QualityEvaluationResult;
}

export interface PrepareTranslationInput {
  redactedText: string;
  targetLang: string;
  sourceLang?: string;
  protectedTermRules: ProtectedTermRule[];
  glossaryTermRules: GlossaryTermRule[];
}

export interface PrepareTranslationOutput {
  textToTranslate: string;
  placeholders: PlaceholderMap;
  expectedProtectedTerms: string[];
}

function sensitiveDetector(text: string): string | null {
  if (ETH_RE.test(text)) return "eth_address";
  if (BTC_RE.test(text)) return "btc_address";
  if (TRON_RE.test(text)) return "tron_address";
  if (EMAIL_RE.test(text)) return "email";
  if (textLooksLikeBip39Mnemonic(text)) return "mnemonic";
  if (BANK_CARD_RE.test(text)) return "bank_card";
  if (PHONE_RE.test(text)) return "phone";
  return null;
}

export function prepareTextForTranslation(input: PrepareTranslationInput): PrepareTranslationOutput {
  const { text: textAfterProtected, placeholders } = applyProtectedTerms(
    input.redactedText,
    input.protectedTermRules,
    sensitiveDetector
  );

  const textWithGlossaryHints = applyGlossaryHints(
    textAfterProtected,
    input.sourceLang ?? "auto",
    input.targetLang,
    input.glossaryTermRules
  );

  const expectedProtectedTerms = Object.values(placeholders).filter(
    (term) => !isSensitiveAsTerm(term, sensitiveDetector)
  );

  return {
    textToTranslate: textWithGlossaryHints,
    placeholders,
    expectedProtectedTerms
  };
}

export function processTranslationResult(
  translatedText: string,
  placeholders: PlaceholderMap,
  expectedProtectedTerms: string[],
  blockedTermPatterns: BlockedTermPattern[],
  targetLang: string,
  originalCharCount: number
): { restoredText: string; displayResult: QualityDisplayResult } {
  // 1. Restore protected terms (with sensitive double-check)
  const restoredText = restoreProtectedTerms(translatedText, placeholders, sensitiveDetector);

  // 2. Evaluate quality on restored text
  const qualityResult = evaluateTranslationQuality({
    translatedText: restoredText,
    targetLang,
    originalCharCount,
    blockedTermPatterns,
    expectedProtectedTerms,
    sensitiveDetector
  });

  // 3. Determine display status
  let status: QualityStatus = "ok";
  let warningMessage: string | null = null;
  let canAutoInsert = true;
  let requiresUserConfirmation = false;

  if (qualityResult.emptyTranslation) {
    status = "empty_translation";
    warningMessage = t("翻译结果为空，请重试");
    canAutoInsert = false;
    requiresUserConfirmation = false;
  } else if (qualityResult.blockedTermsDetected.length > 0) {
    // 🔴 Blocked term detected: NEVER auto-insert
    status = "blocked_term_detected";
    warningMessage = t("翻译结果含有黑名单词，不可自动插入，请手动确认");
    canAutoInsert = false;
    requiresUserConfirmation = true;
  } else if (qualityResult.unsafeSensitiveDetected) {
    status = "unsafe_sensitive_in_result";
    warningMessage = t("翻译结果含有疑似敏感信息，请人工确认后再使用");
    canAutoInsert = false;
    requiresUserConfirmation = true;
  } else if (!qualityResult.protectedTermsPreserved) {
    status = "protected_term_missing";
    warningMessage = t("保护词未能保留在翻译结果中，请检查后使用");
    canAutoInsert = true;
    requiresUserConfirmation = true;
  } else if (qualityResult.score < 70) {
    status = "low_quality";
    warningMessage = `翻译质量偏低（评分 ${qualityResult.score}），建议重翻或人工确认`;
    canAutoInsert = true;
    requiresUserConfirmation = false;
  }

  return {
    restoredText,
    displayResult: {
      status,
      score: qualityResult.score,
      flags: qualityResult.flags,
      canAutoInsert,
      requiresUserConfirmation,
      warningMessage,
      qualityResult
    }
  };
}
