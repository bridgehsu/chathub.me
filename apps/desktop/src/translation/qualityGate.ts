/*
 * 翻译质量闸门：保护词占位保留 + 黑名单命中拦截 + 质量事件上报。
 * 仅处理已脱敏文本，绝不记录聊天原文。
 */
import {
  prepareTextForTranslation,
  processTranslationResult,
  type QualityDisplayResult
} from "./qualityDisplay.js";
import { fetchGlossaryRules } from "./glossaryRules.js";
import { reportTranslationQualityEvent } from "../api/qualityEventsApi.js";
import type { ApiClient } from "../api/apiClient.js";
import { apiClient } from "../api/apiClient.js";
import type { PlaceholderMap } from "@hx/translation-core";

export interface PrepareForTranslateInput {
  redactedText: string;
  targetLang: string;
  sourceLang?: string;
}

export interface PrepareForTranslateOutput {
  textToTranslate: string;
  placeholders: PlaceholderMap;
  expectedProtectedTerms: string[];
}

export interface GateTranslationInput {
  translatedText: string;
  targetLang: string;
  sourceLang?: string;
  originalCharCount: number;
  direction: "inbound" | "outbound_preview";
  provider?: string;
  messageFingerprintHash?: string;
  conversationFingerprintHash?: string;
  placeholders?: PlaceholderMap;
  expectedProtectedTerms?: string[];
  /** 入站消息指纹等，仅用于统计关联 */
  report?: boolean;
}

export interface GateTranslationOutput {
  restoredText: string;
  displayResult: QualityDisplayResult;
  blocked: boolean;
  canAutoInsert: boolean;
  /** 命中的黑名单明文（仅桌面端 UI 提示用，不上报审计） */
  matchedBlockedTerms: string[];
}

/** 翻译前：保护词占位 + 术语表提示，保证品牌/产品/专有词原样保留。 */
export async function prepareForTranslate(
  input: PrepareForTranslateInput,
  client: ApiClient = apiClient
): Promise<PrepareForTranslateOutput> {
  let protectedTerms: Awaited<ReturnType<typeof fetchGlossaryRules>>["protectedTerms"] = [];
  let glossary: Awaited<ReturnType<typeof fetchGlossaryRules>>["glossary"] = [];
  try {
    const rules = await fetchGlossaryRules(client);
    protectedTerms = rules.protectedTerms;
    glossary = rules.glossary;
  } catch {
    // 规则不可用时降级为原文直译
  }

  const prepared = prepareTextForTranslation({
    redactedText: input.redactedText,
    targetLang: input.targetLang,
    sourceLang: input.sourceLang,
    protectedTermRules: protectedTerms,
    glossaryTermRules: glossary
  });

  return {
    textToTranslate: prepared.textToTranslate,
    placeholders: prepared.placeholders,
    expectedProtectedTerms: prepared.expectedProtectedTerms
  };
}

export async function gateTranslatedText(
  input: GateTranslationInput,
  client: ApiClient = apiClient
): Promise<GateTranslationOutput> {
  let blockedTerms: Awaited<ReturnType<typeof fetchGlossaryRules>>["blockedTerms"] = [];
  try {
    const rules = await fetchGlossaryRules(client);
    blockedTerms = rules.blockedTerms;
  } catch {
    // 规则拉取失败时不阻断翻译展示，但不做黑名单判定（避免假阴性误拦全部译文）
    blockedTerms = [];
  }

  const { restoredText, displayResult } = processTranslationResult(
    input.translatedText,
    input.placeholders ?? {},
    input.expectedProtectedTerms ?? [],
    blockedTerms,
    input.targetLang,
    input.originalCharCount
  );

  const blocked = displayResult.status === "blocked_term_detected";
  const matchedBlockedTerms = blockedTerms
    .filter((p) => displayResult.qualityResult.blockedTermsDetected.includes(p.termHash))
    .map((p) => p.term)
    .filter(Boolean);
  // 仅上报有质量问题的结果，避免把全量译文刷进统计。
  const shouldReport =
    input.report !== false &&
    (blocked ||
      displayResult.score < 70 ||
      displayResult.flags.includes("BLOCKED_TERM_DETECTED") ||
      displayResult.flags.includes("PROTECTED_TERM_MISSING") ||
      displayResult.flags.includes("UNSAFE_SENSITIVE_IN_RESULT") ||
      displayResult.flags.includes("EMPTY_TRANSLATION"));
  if (shouldReport) {
    const payload = {
      provider: input.provider || "google",
      direction: input.direction,
      source_lang: input.sourceLang,
      target_lang: input.targetLang,
      message_fingerprint_hash: input.messageFingerprintHash,
      conversation_fingerprint_hash: input.conversationFingerprintHash,
      // 黑名单命中按低质量计入统计（score < 70），同时保留 BLOCKED_TERM_DETECTED 旗帜。
      score: blocked ? Math.min(displayResult.score, 69) : displayResult.score,
      quality_flags: displayResult.flags,
      blocked_term_ids: displayResult.qualityResult.blockedTermsDetected,
      protected_term_missing_ids: [] as string[]
    };
    try {
      await reportTranslationQualityEvent(payload, client);
    } catch {
      // 指纹格式被后端拒收时降级为无指纹上报，避免黑名单命中丢统计
      try {
        await reportTranslationQualityEvent(
          {
            ...payload,
            message_fingerprint_hash: undefined,
            conversation_fingerprint_hash: undefined
          },
          client
        );
      } catch {
        // 质量事件失败不影响主流程
      }
    }
  }

  return {
    restoredText,
    displayResult,
    blocked,
    canAutoInsert: displayResult.canAutoInsert,
    matchedBlockedTerms
  };
}
