// Retry policy for the safe translation pipeline (MVP5.4).
//
// Pure, side-effect-free helpers shared by the desktop translation runtime and
// the safe translation queue. This module NEVER touches chat text: it only
// reasons about error codes, attempt counts and backoff timing. No raw,
// redacted or translated text ever enters here.

export type TranslationErrorCode =
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_QUOTA_EXCEEDED"
  | "PROVIDER_NETWORK_ERROR"
  | "UNSAFE_PAYLOAD_REJECTED"
  | "CACHE_ERROR"
  | "UNKNOWN_ERROR";

export const TRANSLATION_ERROR_CODES: readonly TranslationErrorCode[] = [
  "PROVIDER_TIMEOUT",
  "PROVIDER_NOT_CONFIGURED",
  "PROVIDER_QUOTA_EXCEEDED",
  "PROVIDER_NETWORK_ERROR",
  "UNSAFE_PAYLOAD_REJECTED",
  "CACHE_ERROR",
  "UNKNOWN_ERROR"
];

// Hard ceiling. Retries are always bounded; the queue can never spin forever.
export const MAX_RETRY_LIMIT = 3;
export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_BASE_DELAY_MS = 200;
export const MAX_BACKOFF_DELAY_MS = 8_000;

export interface RetryPolicyConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxBackoffDelayMs: number;
}

export interface ProviderFallbackConfig {
  fallbackEnabled: boolean;
  fallbackOnTimeout: boolean;
  fallbackOnQuota: boolean;
  fallbackOnNetworkError: boolean;
  // Unsafe payloads must never fall back. Kept explicit and forced to false.
  fallbackOnUnsafePayload: false;
}

export const DEFAULT_FALLBACK_CONFIG: ProviderFallbackConfig = {
  fallbackEnabled: true,
  fallbackOnTimeout: true,
  fallbackOnQuota: true,
  fallbackOnNetworkError: true,
  fallbackOnUnsafePayload: false
};

export function clampMaxRetries(value: number | undefined): number {
  const n = Number.isFinite(value) ? Math.trunc(value as number) : DEFAULT_MAX_RETRIES;
  if (n < 0) return 0;
  if (n > MAX_RETRY_LIMIT) return MAX_RETRY_LIMIT;
  return n;
}

export function resolveRetryPolicy(partial?: Partial<RetryPolicyConfig>): RetryPolicyConfig {
  return {
    maxRetries: clampMaxRetries(partial?.maxRetries),
    baseDelayMs: Math.max(0, partial?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS),
    maxBackoffDelayMs: Math.max(0, partial?.maxBackoffDelayMs ?? MAX_BACKOFF_DELAY_MS)
  };
}

// Only transient provider failures are retryable. Configuration errors and
// unsafe payloads are terminal and must never be retried.
export function isRetryableError(code: TranslationErrorCode): boolean {
  return (
    code === "PROVIDER_TIMEOUT" ||
    code === "PROVIDER_NETWORK_ERROR" ||
    code === "PROVIDER_QUOTA_EXCEEDED" ||
    code === "UNKNOWN_ERROR"
  );
}

export function shouldRetry(input: {
  attempt: number;
  code: TranslationErrorCode;
  policy: RetryPolicyConfig;
}): boolean {
  if (input.code === "UNSAFE_PAYLOAD_REJECTED") return false;
  if (input.code === "PROVIDER_NOT_CONFIGURED") return false;
  if (!isRetryableError(input.code)) return false;
  return input.attempt < input.policy.maxRetries;
}

// Exponential backoff with a hard cap, computed from the *upcoming* attempt
// index (0-based). Deterministic — no jitter — so tests stay stable.
export function computeBackoffDelayMs(attempt: number, policy: RetryPolicyConfig): number {
  if (attempt <= 0) return 0;
  const raw = policy.baseDelayMs * Math.pow(2, attempt - 1);
  return Math.min(policy.maxBackoffDelayMs, Math.max(0, Math.round(raw)));
}

// Fallback is allowed only when enabled, the error is a covered transient
// failure, and the payload is NOT unsafe. Unsafe payloads are always rejected.
export function isFallbackAllowed(input: {
  code: TranslationErrorCode;
  config: ProviderFallbackConfig;
}): boolean {
  const { code, config } = input;
  if (code === "UNSAFE_PAYLOAD_REJECTED") return false;
  if (!config.fallbackEnabled) return false;
  switch (code) {
    case "PROVIDER_TIMEOUT":
      return config.fallbackOnTimeout;
    case "PROVIDER_QUOTA_EXCEEDED":
      return config.fallbackOnQuota;
    case "PROVIDER_NETWORK_ERROR":
      return config.fallbackOnNetworkError;
    case "UNKNOWN_ERROR":
      return config.fallbackOnTimeout || config.fallbackOnNetworkError;
    default:
      // PROVIDER_NOT_CONFIGURED / CACHE_ERROR: no fallback.
      return false;
  }
}

// Normalizes an arbitrary backend reason_code / error string into one of the
// safe client error codes. Accepts only short tokens; never inspects text.
export function classifyTranslationErrorCode(raw: unknown): TranslationErrorCode {
  const token = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (!token) return "UNKNOWN_ERROR";
  if (TRANSLATION_ERROR_CODES.includes(token as TranslationErrorCode)) {
    return token as TranslationErrorCode;
  }
  if (token.includes("UNSAFE") || token.includes("SENSITIVE")) return "UNSAFE_PAYLOAD_REJECTED";
  if (token.includes("NOT_CONFIGURED") || token.includes("KEY_NOT_CONFIGURED")) return "PROVIDER_NOT_CONFIGURED";
  if (token.includes("TIMEOUT")) return "PROVIDER_TIMEOUT";
  if (token.includes("QUOTA") || token.includes("RATE")) return "PROVIDER_QUOTA_EXCEEDED";
  if (token.includes("NETWORK") || token.includes("FETCH")) return "PROVIDER_NETWORK_ERROR";
  if (token.includes("CACHE")) return "CACHE_ERROR";
  return "UNKNOWN_ERROR";
}

// The audit action_type that best describes a given provider error code.
export function providerErrorAuditActionType(code: TranslationErrorCode): string | null {
  switch (code) {
    case "PROVIDER_TIMEOUT":
      return "TRANSLATION_PROVIDER_TIMEOUT";
    case "PROVIDER_QUOTA_EXCEEDED":
      return "TRANSLATION_PROVIDER_QUOTA_EXCEEDED";
    case "PROVIDER_NETWORK_ERROR":
      return "TRANSLATION_PROVIDER_NETWORK_ERROR";
    default:
      return null;
  }
}

// A short, non-sensitive message safe to render inside a bubble. Never contains
// original text, provider payload, API keys or Google error details.
export function safeErrorMessage(code: TranslationErrorCode): string {
  switch (code) {
    case "UNSAFE_PAYLOAD_REJECTED":
      return "翻译输入被安全策略拒绝";
    case "PROVIDER_NOT_CONFIGURED":
      return "翻译服务未配置";
    case "PROVIDER_TIMEOUT":
      return "翻译超时，可重试";
    case "PROVIDER_QUOTA_EXCEEDED":
      return "翻译额度已用尽，可稍后重试";
    case "PROVIDER_NETWORK_ERROR":
      return "翻译网络错误，可重试";
    case "CACHE_ERROR":
      return "翻译缓存异常，可重试";
    default:
      return "翻译失败，可重试";
  }
}
