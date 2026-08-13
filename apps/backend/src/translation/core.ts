import { hashForLookup } from "../common/utils/encryption.js";
import { detectSensitiveTranslationInput, normalizeLang } from "./sanitize.js";

export type TranslationProvider = "google" | "mock";

export type TranslationErrorCode =
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_AUTH_FAILED"
  | "PROVIDER_NETWORK_ERROR"
  | "UNSAFE_PAYLOAD_REJECTED"
  | "CACHE_ERROR"
  | "UNKNOWN_ERROR";

export interface TranslationProviderOutput {
  translatedText: string;
  detectedSourceLanguage?: string;
  providerStatus?: string;
}

export interface TranslationAttemptResult {
  ok: boolean;
  output?: TranslationProviderOutput;
  retryCount: number;
  errorCode?: TranslationErrorCode;
  errorCategory?: string;
}

export interface TranslationRunResult {
  ok: boolean;
  translatedText?: string;
  detectedSourceLanguage?: string;
  provider: TranslationProvider;
  providerStatus: string;
  retryCount: number;
  fallbackUsed: boolean;
  fallbackProvider?: TranslationProvider;
  errorCode?: TranslationErrorCode;
  errorCategory?: string;
  errorSafeMessage?: string;
  traceId: string;
  cacheHit: boolean;
  latencyMs: number;
  safePayloadConfirmed: boolean;
  lowConfidenceLanguage: boolean;
}

export interface TranslationCacheEntry {
  key: string;
  provider: TranslationProvider;
  sourceLang: string;
  targetLang: string;
  conversationFingerprintHash?: string;
  translatedText: string;
  detectedSourceLanguage?: string;
  createdAt: number;
}

export class TranslationProviderError extends Error {
  readonly code: TranslationErrorCode;
  readonly status?: number;

  constructor(code: TranslationErrorCode, status?: number) {
    super(code);
    this.name = "TranslationProviderError";
    this.code = code;
    this.status = status;
  }
}

const translationCache = new Map<string, TranslationCacheEntry>();

function delay(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

function safeTraceId(value?: string): string {
  if (value && /^[A-Za-z0-9:_-]{6,128}$/.test(value)) return value;
  return "trace_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

function retryable(code: TranslationErrorCode): boolean {
  return code === "PROVIDER_TIMEOUT" || code === "PROVIDER_RATE_LIMITED" || code === "PROVIDER_NETWORK_ERROR" || code === "UNKNOWN_ERROR";
}

export function classifyTranslationError(error: unknown): { code: TranslationErrorCode; category: string } {
  if (error instanceof TranslationProviderError) {
    return { code: error.code, category: error.code.replace(/^PROVIDER_/, "").toLowerCase() };
  }
  const status = typeof error === "object" && error && "status" in error ? Number((error as { status?: unknown }).status) : 0;
  if (status === 401 || status === 403) return { code: "PROVIDER_AUTH_FAILED", category: "auth" };
  if (status === 408 || status === 504) return { code: "PROVIDER_TIMEOUT", category: "timeout" };
  if (status === 429) return { code: "PROVIDER_RATE_LIMITED", category: "rate_limit" };
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("not_configured") || message.includes("key_not_configured")) return { code: "PROVIDER_NOT_CONFIGURED", category: "configuration" };
  if (message.includes("timeout") || message.includes("abort")) return { code: "PROVIDER_TIMEOUT", category: "timeout" };
  if (message.includes("rate")) return { code: "PROVIDER_RATE_LIMITED", category: "rate_limit" };
  if (message.includes("auth") || message.includes("permission") || message.includes("unauthorized")) return { code: "PROVIDER_AUTH_FAILED", category: "auth" };
  if (message.includes("network") || message.includes("fetch") || message.includes("failed")) return { code: "PROVIDER_NETWORK_ERROR", category: "network" };
  return { code: "UNKNOWN_ERROR", category: "unknown" };
}

export function getTranslationFailureReason(code: TranslationErrorCode): string {
  switch (code) {
    case "PROVIDER_NOT_CONFIGURED": return "TRANSLATION_KEY_NOT_CONFIGURED";
    case "PROVIDER_TIMEOUT": return "TRANSLATION_PROVIDER_TIMEOUT";
    case "PROVIDER_RATE_LIMITED": return "TRANSLATION_PROVIDER_RATE_LIMITED";
    case "PROVIDER_AUTH_FAILED": return "TRANSLATION_PROVIDER_AUTH_FAILED";
    case "PROVIDER_NETWORK_ERROR": return "TRANSLATION_PROVIDER_NETWORK_ERROR";
    case "UNSAFE_PAYLOAD_REJECTED": return "SENSITIVE_TRANSLATION_INPUT";
    case "CACHE_ERROR": return "TRANSLATION_CACHE_ERROR";
    default: return "TRANSLATION_UNKNOWN_ERROR";
  }
}

export function safeTranslationErrorMessage(code: TranslationErrorCode): string {
  if (code === "UNSAFE_PAYLOAD_REJECTED") return "翻译输入被安全策略拒绝";
  if (code === "PROVIDER_NOT_CONFIGURED") return "翻译服务未配置";
  return "翻译失败，可重试";
}

export function assertSafeTranslationPayload(redactedText: string): { ok: true } | { ok: false; sensitiveType: string } {
  const sensitive = detectSensitiveTranslationInput(redactedText);
  return sensitive ? { ok: false, sensitiveType: sensitive } : { ok: true };
}

export function detectLowConfidenceLanguage(redactedText: string, sourceLang?: string): boolean {
  const lang = sourceLang ? normalizeLang(sourceLang) : "auto";
  if (lang !== "auto") return false;
  const compact = redactedText.replace(/\[[A-Z_]+\]/g, "").replace(/\s+/g, "");
  if (compact.length < 6) return true;
  const ascii = /[A-Za-z]/.test(compact);
  const cjk = /[\u4e00-\u9fff]/.test(compact);
  const digit = /\d/.test(compact);
  return [ascii, cjk, digit].filter(Boolean).length >= 2;
}

export function translationCacheKey(input: {
  provider: TranslationProvider;
  sourceLang?: string;
  targetLang: string;
  redactedText: string;
}): string {
  return hashForLookup([
    "translation-cache",
    input.provider,
    normalizeLang(input.sourceLang || "auto"),
    normalizeLang(input.targetLang),
    input.redactedText
  ].join("|"));
}

export function getTranslationCache(key: string): TranslationCacheEntry | null {
  return translationCache.get(key) ?? null;
}

export function setTranslationCache(entry: TranslationCacheEntry): void {
  translationCache.set(entry.key, entry);
}

export function invalidateTranslationCache(conversationFingerprintHash?: string): { cleared: number; remaining: number } {
  let cleared = 0;
  for (const [key, entry] of translationCache.entries()) {
    if (!conversationFingerprintHash || entry.conversationFingerprintHash === conversationFingerprintHash) {
      translationCache.delete(key);
      cleared += 1;
    }
  }
  return { cleared, remaining: translationCache.size };
}

export function translationCacheStats(): { size: number; noRawTextStored: true } {
  return { size: translationCache.size, noRawTextStored: true };
}

export async function translateWithRetry(input: {
  provider: TranslationProvider;
  operation: () => Promise<TranslationProviderOutput>;
  maxRetries?: number;
  retryDelayMs?: number;
}): Promise<TranslationAttemptResult> {
  const maxRetries = Math.max(0, Math.min(2, input.maxRetries ?? 2));
  const retryDelayMs = Math.max(0, input.retryDelayMs ?? 10);
  let lastError: { code: TranslationErrorCode; category: string } = { code: "UNKNOWN_ERROR", category: "unknown" };
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const output = await input.operation();
      return { ok: true, output, retryCount: attempt };
    } catch (error) {
      lastError = classifyTranslationError(error);
      if (attempt >= maxRetries || !retryable(lastError.code)) break;
      await delay(retryDelayMs * Math.pow(2, attempt));
    }
  }
  return { ok: false, retryCount: maxRetries, errorCode: lastError.code, errorCategory: lastError.category };
}

export async function translateWithFallback(input: {
  redactedText: string;
  targetLang: string;
  sourceLang?: string;
  provider: TranslationProvider;
  fallbackProvider?: TranslationProvider | null;
  traceId?: string;
  conversationFingerprintHash?: string;
  maxRetries?: number;
  primary: () => Promise<TranslationProviderOutput>;
  fallback?: () => Promise<TranslationProviderOutput>;
  now?: () => number;
}): Promise<TranslationRunResult> {
  const started = input.now?.() ?? Date.now();
  const traceId = safeTraceId(input.traceId);
  const safe = assertSafeTranslationPayload(input.redactedText);
  const lowConfidenceLanguage = detectLowConfidenceLanguage(input.redactedText, input.sourceLang);
  if (!safe.ok) {
    return {
      ok: false,
      provider: input.provider,
      providerStatus: "rejected",
      retryCount: 0,
      fallbackUsed: false,
      errorCode: "UNSAFE_PAYLOAD_REJECTED",
      errorCategory: safe.sensitiveType,
      errorSafeMessage: safeTranslationErrorMessage("UNSAFE_PAYLOAD_REJECTED"),
      traceId,
      cacheHit: false,
      latencyMs: Math.max(0, (input.now?.() ?? Date.now()) - started),
      safePayloadConfirmed: false,
      lowConfidenceLanguage
    };
  }

  // 显式源语与目标语相同：直接回原文，不调 provider
  const src = normalizeLang(input.sourceLang || "auto");
  const tgt = normalizeLang(input.targetLang);
  if (src !== "auto" && src === tgt) {
    return {
      ok: true,
      translatedText: input.redactedText,
      detectedSourceLanguage: src,
      provider: input.provider,
      providerStatus: "same_language_skipped",
      retryCount: 0,
      fallbackUsed: false,
      traceId,
      cacheHit: false,
      latencyMs: Math.max(0, (input.now?.() ?? Date.now()) - started),
      safePayloadConfirmed: true,
      lowConfidenceLanguage: false
    };
  }

  const cacheKey = translationCacheKey({
    provider: input.provider,
    sourceLang: input.sourceLang,
    targetLang: input.targetLang,
    redactedText: input.redactedText
  });
  const cached = getTranslationCache(cacheKey);
  if (cached) {
    return {
      ok: true,
      translatedText: cached.translatedText,
      detectedSourceLanguage: cached.detectedSourceLanguage,
      provider: cached.provider,
      providerStatus: "cache_hit",
      retryCount: 0,
      fallbackUsed: false,
      traceId,
      cacheHit: true,
      latencyMs: Math.max(0, (input.now?.() ?? Date.now()) - started),
      safePayloadConfirmed: true,
      lowConfidenceLanguage
    };
  }

  const primary = await translateWithRetry({
    provider: input.provider,
    operation: input.primary,
    maxRetries: input.maxRetries
  });
  if (primary.ok && primary.output) {
    setTranslationCache({
      key: cacheKey,
      provider: input.provider,
      sourceLang: normalizeLang(input.sourceLang || "auto"),
      targetLang: normalizeLang(input.targetLang),
      conversationFingerprintHash: input.conversationFingerprintHash,
      translatedText: primary.output.translatedText,
      detectedSourceLanguage: primary.output.detectedSourceLanguage,
      createdAt: Date.now()
    });
    return {
      ok: true,
      translatedText: primary.output.translatedText,
      detectedSourceLanguage: primary.output.detectedSourceLanguage,
      provider: input.provider,
      providerStatus: primary.output.providerStatus ?? "ok",
      retryCount: primary.retryCount,
      fallbackUsed: false,
      traceId,
      cacheHit: false,
      latencyMs: Math.max(0, (input.now?.() ?? Date.now()) - started),
      safePayloadConfirmed: true,
      lowConfidenceLanguage
    };
  }

  const fallbackProvider = input.fallbackProvider ?? null;
  if (fallbackProvider && input.fallback) {
    const fallback = await translateWithRetry({
      provider: fallbackProvider,
      operation: input.fallback,
      maxRetries: 0
    });
    if (fallback.ok && fallback.output) {
      return {
        ok: true,
        translatedText: fallback.output.translatedText,
        detectedSourceLanguage: fallback.output.detectedSourceLanguage,
        provider: input.provider,
        providerStatus: "fallback",
        retryCount: primary.retryCount,
        fallbackUsed: true,
        fallbackProvider,
        traceId,
        cacheHit: false,
        latencyMs: Math.max(0, (input.now?.() ?? Date.now()) - started),
        safePayloadConfirmed: true,
        lowConfidenceLanguage
      };
    }
  }

  const errorCode = primary.errorCode ?? "UNKNOWN_ERROR";
  return {
    ok: false,
    provider: input.provider,
    providerStatus: "failed",
    retryCount: primary.retryCount,
    fallbackUsed: false,
    errorCode,
    errorCategory: primary.errorCategory ?? "unknown",
    errorSafeMessage: safeTranslationErrorMessage(errorCode),
    traceId,
    cacheHit: false,
    latencyMs: Math.max(0, (input.now?.() ?? Date.now()) - started),
    safePayloadConfirmed: true,
    lowConfidenceLanguage
  };
}

export async function mockFallbackTranslate(): Promise<TranslationProviderOutput> {
  return {
    translatedText: "翻译暂不可用，请稍后重试",
    providerStatus: "mock_fallback"
  };
}
