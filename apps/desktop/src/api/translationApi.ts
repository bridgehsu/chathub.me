import { t } from "../i18n/t";
import { apiClient, type ApiClient } from "./apiClient.js";
import { ApiError } from "./errors.js";
import { langsEquivalent, looksLikeTargetLanguage } from "./translationLang.js";
import { gateTranslatedText, prepareForTranslate } from "../translation/qualityGate.js";
import { fetchGlossaryRules, getRulesFingerprint, invalidateRulesCache } from "../translation/glossaryRules.js";
import type { PlaceholderMap } from "@hx/translation-core";

export interface TranslateReceivedInput {
  redacted_text: string;
  target_lang: string;
  source_lang?: string;
  fallback_provider?: "mock" | "none";
  retry_count_limit?: number;
  direction?: "inbound" | "outbound_preview";
  trace_id?: string;
  platform?: "whatsapp" | "telegram" | "desktop";
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
  message_fingerprint_hash?: string;
}

export interface TranslateReceivedResult {
  translated_text: string;
  target_lang: string;
  detected_source_lang: string | null;
  no_sensitive_original_restored: boolean;
  retry_count?: number;
  fallback_used?: boolean;
  fallback_provider?: string | null;
  provider_status?: string;
  trace_id?: string;
  cache_hit?: boolean;
  latency_ms?: number;
  safe_payload_confirmed?: boolean;
  low_confidence_language?: boolean;
}

export function translateReceived(input: TranslateReceivedInput, client: ApiClient = apiClient): Promise<TranslateReceivedResult> {
  return client.post<TranslateReceivedResult>("/translate/received", input);
}

export interface TranslationMediaPreflightInput {
  kind: "image" | "audio";
  media_fingerprint_hash: string;
  target_lang: string;
  source_lang?: string;
  platform?: "whatsapp" | "telegram" | "desktop";
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
  message_fingerprint_hash?: string;
}

export interface TranslationMediaPreflightResult {
  kind: "image" | "audio";
  configured: boolean;
  provider: string;
  next_action: "local_media_extraction_required" | "provider_not_configured";
  no_media_payload_uploaded: boolean;
  no_chat_text_logged: boolean;
  no_dom_html_logged: boolean;
}

export function preflightMediaTranslation(input: TranslationMediaPreflightInput, client: ApiClient = apiClient): Promise<TranslationMediaPreflightResult> {
  return client.post<TranslationMediaPreflightResult>("/translation/media/preflight", input);
}

export interface TranslationMediaRecognizeInput {
  kind: "image" | "audio";
  mime_type: string;
  content_base64: string;
  media_fingerprint_hash: string;
  target_lang: string;
  source_lang?: string;
  platform?: "whatsapp" | "telegram" | "desktop";
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
  message_fingerprint_hash?: string;
  fallback_provider?: "mock" | "none";
}

export interface TranslationMediaRecognizeResult {
  kind: "image" | "audio";
  recognized_text: string;
  translated_text: string;
  detected_source_lang: string | null;
  target_lang: string;
  skipped_same_language: boolean;
  provider: string;
  translate_provider: string;
  media_fingerprint_hash: string;
  no_chat_text_logged: true;
  no_media_payload_retained: true;
}

export function recognizeAndTranslateMedia(
  input: TranslationMediaRecognizeInput,
  client: ApiClient = apiClient
): Promise<TranslationMediaRecognizeResult> {
  return client.post<TranslationMediaRecognizeResult>("/translation/media/recognize", input);
}

export interface TranslationRuntimeTarget {
  trace_id: string;
  redacted_text: string;
  target_lang: string;
  source_lang?: string;
  conversation_fingerprint_hash: string;
  message_fingerprint_hash: string;
  redacted_char_count: number;
  unsafe: boolean;
  locked: boolean;
}

export interface TranslationRuntimeApplyResult {
  trace_id: string;
  ok: boolean;
  translated_text?: string;
  provider?: string;
  fallback_used?: boolean;
  fallback_provider?: string | null;
  retry_count?: number;
  error_code?: string;
  error_safe_message?: string;
  low_confidence_language?: boolean;
  /** 源语已与目标语相同，未调用/未展示译文（省 token） */
  skipped_same_language?: boolean;
  detected_source_lang?: string | null;
  /** 命中的黑名单词明文（仅气泡「查看安全状态」提示，不上报） */
  blocked_terms?: string[];
}

export interface TranslationReliabilityStats {
  provider_status: string;
  fallback_provider: string;
  retry_enabled: boolean;
  retry_count_limit: number;
  cache_enabled: boolean;
  cache_hit_count: number;
  cache_miss_count: number;
  failure_count: number;
  fallback_count: number;
}

export interface VisibleRetranslateResult {
  results: TranslationRuntimeApplyResult[];
  stats: {
    requested: number;
    success: number;
    failed: number;
    skipped: number;
    cache_hit: number;
  };
}

const localTranslationCache = new Map<string, TranslateReceivedResult>();
const reliabilityStats: TranslationReliabilityStats = {
  provider_status: "idle",
  fallback_provider: "mock",
  retry_enabled: true,
  retry_count_limit: 2,
  cache_enabled: true,
  cache_hit_count: 0,
  cache_miss_count: 0,
  failure_count: 0,
  fallback_count: 0
};
let visibleRetranslateGeneration = 0;

function stableHash(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}

function cacheKey(target: TranslationRuntimeTarget, provider = "google", rulesFp = "norules"): string {
  return [
    "translation-cache",
    provider,
    target.target_lang,
    target.source_lang ?? "auto",
    rulesFp,
    stableHash(target.redacted_text)
  ].join(":");
}

export function getTranslationReliabilityStats(): TranslationReliabilityStats {
  return { ...reliabilityStats };
}

export function clearLocalTranslationCache(): { cleared: number; no_raw_text_stored: true } {
  const cleared = localTranslationCache.size;
  localTranslationCache.clear();
  reliabilityStats.cache_hit_count = 0;
  reliabilityStats.cache_miss_count = 0;
  return { cleared, no_raw_text_stored: true };
}

export function cancelVisibleRetranslateQueue(): { cancelled: number; no_raw_text_stored: true } {
  visibleRetranslateGeneration += 1;
  return { cancelled: 1, no_raw_text_stored: true };
}

async function applyQualityGate(
  translatedText: string,
  target: TranslationRuntimeTarget,
  opts: { provider: "google" | "mock"; direction: "inbound" | "outbound_preview" },
  client: ApiClient,
  prep?: { placeholders: PlaceholderMap; expectedProtectedTerms: string[] },
  report = true
): Promise<{ text: string; blocked: boolean; warning: string | null; matchedBlockedTerms: string[] }> {
  try {
    const gated = await gateTranslatedText(
      {
        translatedText,
        targetLang: target.target_lang,
        sourceLang: target.source_lang,
        originalCharCount: target.redacted_char_count || translatedText.length,
        direction: opts.direction,
        provider: opts.provider,
        messageFingerprintHash: target.message_fingerprint_hash,
        conversationFingerprintHash: target.conversation_fingerprint_hash,
        placeholders: prep?.placeholders,
        expectedProtectedTerms: prep?.expectedProtectedTerms,
        report
      },
      client
    );
    // 黑名单命中：译文不允许出现在结果中（入站不展示、出站不插入输入框）
    if (gated.blocked) {
      return {
        text: "",
        blocked: true,
        warning: gated.displayResult.warningMessage || t("翻译结果含有黑名单词，已拦截"),
        matchedBlockedTerms: gated.matchedBlockedTerms
      };
    }
    return {
      text: gated.restoredText || translatedText,
      blocked: false,
      warning: gated.displayResult.warningMessage,
      matchedBlockedTerms: gated.matchedBlockedTerms
    };
  } catch {
    return { text: translatedText, blocked: false, warning: null, matchedBlockedTerms: [] };
  }
}

async function worker(
  queue: TranslationRuntimeTarget[],
  out: TranslationRuntimeApplyResult[],
  stats: VisibleRetranslateResult["stats"],
  opts: {
    accountEnvId: string;
    provider: "google" | "mock";
    fallbackProvider: "mock" | "none";
    retryCountLimit: number;
    direction: "inbound" | "outbound_preview";
    platform?: "whatsapp" | "telegram" | "desktop";
  },
  client: ApiClient,
  generation: number
): Promise<void> {
  while (queue.length) {
    if (visibleRetranslateGeneration !== generation) {
      stats.skipped += queue.length;
      queue.length = 0;
      return;
    }
    const target = queue.shift();
    if (!target) return;
    if (target.unsafe || target.locked) {
      stats.skipped += 1;
      out.push({ trace_id: target.trace_id, ok: false, error_code: target.locked ? "CHAT_LOCKED" : "UNSAFE_PAYLOAD_REJECTED", error_safe_message: t("翻译失败，可重试"), retry_count: 0 });
      continue;
    }
    // 同源语言：不调 provider，省 token；仍做黑名单检测供「查看安全状态」
    if (
      langsEquivalent(target.source_lang, target.target_lang) ||
      looksLikeTargetLanguage(target.redacted_text, target.target_lang)
    ) {
      const sameGate = await applyQualityGate(target.redacted_text, target, opts, client, undefined, false);
      stats.skipped += 1;
      out.push({
        trace_id: target.trace_id,
        ok: true,
        translated_text: target.redacted_text,
        provider: opts.provider,
        retry_count: 0,
        skipped_same_language: true,
        detected_source_lang: target.source_lang && target.source_lang !== "auto" ? target.source_lang : target.target_lang,
        blocked_terms: sameGate.matchedBlockedTerms
      });
      continue;
    }
    let prep: { placeholders: PlaceholderMap; expectedProtectedTerms: string[]; textToTranslate: string };
    try {
      prep = await prepareForTranslate(
        {
          redactedText: target.redacted_text,
          targetLang: target.target_lang,
          sourceLang: target.source_lang
        },
        client
      );
    } catch {
      prep = { placeholders: {}, expectedProtectedTerms: [], textToTranslate: target.redacted_text };
    }
    const key = cacheKey(target, opts.provider, getRulesFingerprint());
    const cached = localTranslationCache.get(key);
    if (cached) {
      reliabilityStats.cache_hit_count += 1;
      stats.cache_hit += 1;
      if (langsEquivalent(cached.detected_source_lang, target.target_lang)) {
        const sameGate = await applyQualityGate(target.redacted_text, target, opts, client, prep, false);
        stats.skipped += 1;
        out.push({
          trace_id: target.trace_id,
          ok: true,
          translated_text: target.redacted_text,
          provider: opts.provider,
          retry_count: cached.retry_count ?? 0,
          skipped_same_language: true,
          detected_source_lang: cached.detected_source_lang,
          blocked_terms: sameGate.matchedBlockedTerms
        });
        continue;
      }
      const gated = await applyQualityGate(cached.translated_text, target, opts, client, prep);
      if (gated.blocked) {
        stats.failed += 1;
        out.push({
          trace_id: target.trace_id,
          ok: false,
          error_code: "BLOCKED_TERM_DETECTED",
          error_safe_message: gated.warning || t("翻译结果含有黑名单词，已拦截展示"),
          retry_count: cached.retry_count ?? 0,
          blocked_terms: gated.matchedBlockedTerms
        });
        continue;
      }
      stats.success += 1;
      out.push({
        trace_id: target.trace_id,
        ok: true,
        translated_text: gated.text,
        provider: opts.provider,
        retry_count: cached.retry_count ?? 0,
        fallback_used: cached.fallback_used,
        fallback_provider: cached.fallback_provider,
        low_confidence_language: cached.low_confidence_language,
        detected_source_lang: cached.detected_source_lang,
        blocked_terms: gated.matchedBlockedTerms
      });
      continue;
    }
    reliabilityStats.cache_miss_count += 1;
    try {
      const translated = await translateReceived({
        redacted_text: prep.textToTranslate,
        target_lang: target.target_lang,
        source_lang: target.source_lang,
        fallback_provider: opts.fallbackProvider,
        retry_count_limit: opts.retryCountLimit,
        direction: opts.direction,
        trace_id: target.trace_id,
        platform: opts.platform ?? "whatsapp",
        account_env_id: opts.accountEnvId,
        conversation_fingerprint_hash: target.conversation_fingerprint_hash,
        message_fingerprint_hash: target.message_fingerprint_hash
      }, client);
      if (visibleRetranslateGeneration !== generation) {
        stats.skipped += queue.length;
        queue.length = 0;
        return;
      }
      localTranslationCache.set(key, translated);
      reliabilityStats.provider_status = translated.provider_status ?? "ok";
      if (translated.fallback_used) reliabilityStats.fallback_count += 1;
      if (langsEquivalent(translated.detected_source_lang, target.target_lang)) {
        const sameGate = await applyQualityGate(target.redacted_text, target, opts, client, prep, false);
        stats.skipped += 1;
        out.push({
          trace_id: target.trace_id,
          ok: true,
          translated_text: target.redacted_text,
          provider: opts.provider,
          retry_count: translated.retry_count ?? 0,
          skipped_same_language: true,
          detected_source_lang: translated.detected_source_lang,
          blocked_terms: sameGate.matchedBlockedTerms
        });
        continue;
      }
      const gatedMiss = await applyQualityGate(translated.translated_text, target, opts, client, prep);
      if (gatedMiss.blocked) {
        stats.failed += 1;
        out.push({
          trace_id: target.trace_id,
          ok: false,
          error_code: "BLOCKED_TERM_DETECTED",
          error_safe_message: gatedMiss.warning || t("翻译结果含有黑名单词，已拦截展示"),
          retry_count: translated.retry_count ?? 0,
          blocked_terms: gatedMiss.matchedBlockedTerms
        });
        continue;
      }
      stats.success += 1;
      out.push({
        trace_id: target.trace_id,
        ok: true,
        translated_text: gatedMiss.text,
        provider: opts.provider,
        retry_count: translated.retry_count ?? 0,
        fallback_used: translated.fallback_used,
        fallback_provider: translated.fallback_provider,
        low_confidence_language: translated.low_confidence_language,
        detected_source_lang: translated.detected_source_lang,
        blocked_terms: gatedMiss.matchedBlockedTerms
      });
    } catch (error) {
      reliabilityStats.failure_count += 1;
      reliabilityStats.provider_status = "failed";
      stats.failed += 1;
      out.push({
        trace_id: target.trace_id,
        ok: false,
        error_code: error instanceof ApiError ? (error.reasonCode ?? error.code) : "UNKNOWN_ERROR",
        error_safe_message: t("翻译失败，可重试"),
        retry_count: opts.retryCountLimit
      });
    }
  }
}

export async function retranslateVisibleTargets(
  targets: TranslationRuntimeTarget[],
  opts: {
    accountEnvId: string;
    provider?: "google" | "mock";
    fallbackProvider?: "mock" | "none";
    retryCountLimit?: number;
    maxConcurrency?: number;
    direction?: "inbound" | "outbound_preview";
    platform?: "whatsapp" | "telegram" | "desktop";
  },
  client: ApiClient = apiClient
): Promise<VisibleRetranslateResult> {
  const queue = [...targets];
  const results: TranslationRuntimeApplyResult[] = [];
  const stats = { requested: targets.length, success: 0, failed: 0, skipped: 0, cache_hit: 0 };
  const generation = visibleRetranslateGeneration;
  const maxConcurrency = Math.max(1, Math.min(3, opts.maxConcurrency ?? 2));
  reliabilityStats.retry_count_limit = Math.max(0, Math.min(2, opts.retryCountLimit ?? 2));
  reliabilityStats.retry_enabled = reliabilityStats.retry_count_limit > 0;
  reliabilityStats.fallback_provider = opts.fallbackProvider ?? "mock";
  // 每次重翻强制刷新黑名单/保护词，避免管理端刚加的词因 5 分钟缓存未生效。
  invalidateRulesCache();
  try {
    const rules = await fetchGlossaryRules(client);
    // 同步黑名单到 WA/TG 页，供即时匹配与状态诊断
    const payload = {
      terms: rules.blockedTerms.map((t) => ({
        term: t.term,
        match_type: t.matchType,
        term_hash: t.termHash
      }))
    };
    if (typeof window !== "undefined") {
      const bridges = [window.hx?.wa?.translation, window.hx?.tg?.translation].filter(Boolean);
      await Promise.all(
        bridges.map(async (bridge) => {
          try {
            await bridge?.configureBlockedTerms?.(payload);
          } catch {
            /* */
          }
        })
      );
    }
  } catch {
    /* 规则不可用时仍继续翻译，闸门内会降级为空规则 */
  }
  await Promise.all(Array.from({ length: Math.min(maxConcurrency, queue.length || 1) }, () => worker(queue, results, stats, {
    accountEnvId: opts.accountEnvId,
    provider: opts.provider ?? "google",
    fallbackProvider: opts.fallbackProvider ?? "mock",
    retryCountLimit: reliabilityStats.retry_count_limit,
    direction: opts.direction ?? "inbound",
    platform: opts.platform ?? "whatsapp"
  }, client, generation)));
  return { results, stats };
}

export function invalidateCurrentConversationTranslationCache(
  conversation_fingerprint_hash: string,
  client: ApiClient = apiClient
): Promise<{ cleared: number; remaining: number; no_raw_text_stored: boolean }> {
  return client.post<{ cleared: number; remaining: number; no_raw_text_stored: boolean }>("/translate/cache/invalidate", { conversation_fingerprint_hash });
}

export function clearAllTranslationCache(client: ApiClient = apiClient): Promise<{ cleared: number; remaining: number; no_raw_text_stored: boolean }> {
  return client.post<{ cleared: number; remaining: number; no_raw_text_stored: boolean }>("/translate/cache/clear", {});
}

export async function probeTranslationLatency(
  input: { accountEnvId: string; targetLang?: string },
  client: ApiClient = apiClient,
  now: () => number = () => performance.now()
): Promise<number> {
  const startedAt = now();
  await translateReceived({
    redacted_text: "hello [PHONE]",
    target_lang: input.targetLang ?? "zh-cn",
    platform: "whatsapp",
    account_env_id: input.accountEnvId,
    conversation_fingerprint_hash: "conv_hash_translation_latency",
    message_fingerprint_hash: "msg_hash_translation_latency"
  }, client);
  return Math.max(0, Math.round(now() - startedAt));
}
