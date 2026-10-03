import { describe, it, expect } from "vitest";
import {
  classifyTranslationErrorCode,
  clampMaxRetries,
  computeBackoffDelayMs,
  DEFAULT_FALLBACK_CONFIG,
  isFallbackAllowed,
  isRetryableError,
  MAX_RETRY_LIMIT,
  providerErrorAuditActionType,
  resolveRetryPolicy,
  safeErrorMessage,
  shouldRetry
} from "./retryPolicy.js";

describe("retryPolicy", () => {
  it("clamps retries to a bounded range (never infinite)", () => {
    expect(clampMaxRetries(-5)).toBe(0);
    expect(clampMaxRetries(100)).toBe(MAX_RETRY_LIMIT);
    expect(clampMaxRetries(undefined)).toBe(2);
    expect(clampMaxRetries(1)).toBe(1);
  });

  it("marks only transient provider errors as retryable", () => {
    expect(isRetryableError("PROVIDER_TIMEOUT")).toBe(true);
    expect(isRetryableError("PROVIDER_NETWORK_ERROR")).toBe(true);
    expect(isRetryableError("PROVIDER_QUOTA_EXCEEDED")).toBe(true);
    expect(isRetryableError("UNKNOWN_ERROR")).toBe(true);
    expect(isRetryableError("PROVIDER_NOT_CONFIGURED")).toBe(false);
    expect(isRetryableError("UNSAFE_PAYLOAD_REJECTED")).toBe(false);
    expect(isRetryableError("CACHE_ERROR")).toBe(false);
  });

  it("stops retrying at the configured limit and never retries unsafe payloads", () => {
    const policy = resolveRetryPolicy({ maxRetries: 2 });
    expect(shouldRetry({ attempt: 0, code: "PROVIDER_TIMEOUT", policy })).toBe(true);
    expect(shouldRetry({ attempt: 1, code: "PROVIDER_TIMEOUT", policy })).toBe(true);
    expect(shouldRetry({ attempt: 2, code: "PROVIDER_TIMEOUT", policy })).toBe(false);
    expect(shouldRetry({ attempt: 0, code: "UNSAFE_PAYLOAD_REJECTED", policy })).toBe(false);
    expect(shouldRetry({ attempt: 0, code: "PROVIDER_NOT_CONFIGURED", policy })).toBe(false);
  });

  it("computes bounded exponential backoff", () => {
    const policy = resolveRetryPolicy({ maxRetries: 3, baseDelayMs: 100, maxBackoffDelayMs: 1000 });
    expect(computeBackoffDelayMs(0, policy)).toBe(0);
    expect(computeBackoffDelayMs(1, policy)).toBe(100);
    expect(computeBackoffDelayMs(2, policy)).toBe(200);
    expect(computeBackoffDelayMs(3, policy)).toBe(400);
    expect(computeBackoffDelayMs(20, policy)).toBe(1000); // capped
  });

  it("never allows fallback for unsafe payloads regardless of config", () => {
    const permissive = { ...DEFAULT_FALLBACK_CONFIG, fallbackEnabled: true };
    expect(isFallbackAllowed({ code: "UNSAFE_PAYLOAD_REJECTED", config: permissive })).toBe(false);
  });

  it("gates fallback per error code and config flags", () => {
    const cfg = { ...DEFAULT_FALLBACK_CONFIG };
    expect(isFallbackAllowed({ code: "PROVIDER_TIMEOUT", config: cfg })).toBe(true);
    expect(isFallbackAllowed({ code: "PROVIDER_QUOTA_EXCEEDED", config: cfg })).toBe(true);
    expect(isFallbackAllowed({ code: "PROVIDER_NETWORK_ERROR", config: cfg })).toBe(true);
    expect(isFallbackAllowed({ code: "PROVIDER_NOT_CONFIGURED", config: cfg })).toBe(false);
    expect(isFallbackAllowed({ code: "PROVIDER_TIMEOUT", config: { ...cfg, fallbackEnabled: false } })).toBe(false);
    expect(isFallbackAllowed({ code: "PROVIDER_TIMEOUT", config: { ...cfg, fallbackOnTimeout: false } })).toBe(false);
  });

  it("classifies arbitrary reason codes into safe error codes without reading text", () => {
    expect(classifyTranslationErrorCode("TRANSLATION_PROVIDER_TIMEOUT")).toBe("PROVIDER_TIMEOUT");
    expect(classifyTranslationErrorCode("SENSITIVE_TRANSLATION_INPUT")).toBe("UNSAFE_PAYLOAD_REJECTED");
    expect(classifyTranslationErrorCode("TRANSLATION_KEY_NOT_CONFIGURED")).toBe("PROVIDER_NOT_CONFIGURED");
    expect(classifyTranslationErrorCode("PROVIDER_RATE_LIMITED")).toBe("PROVIDER_QUOTA_EXCEEDED");
    expect(classifyTranslationErrorCode("some network fetch failure")).toBe("PROVIDER_NETWORK_ERROR");
    expect(classifyTranslationErrorCode("")).toBe("UNKNOWN_ERROR");
    expect(classifyTranslationErrorCode(42)).toBe("UNKNOWN_ERROR");
  });

  it("maps provider errors to the right audit action types", () => {
    expect(providerErrorAuditActionType("PROVIDER_TIMEOUT")).toBe("TRANSLATION_PROVIDER_TIMEOUT");
    expect(providerErrorAuditActionType("PROVIDER_QUOTA_EXCEEDED")).toBe("TRANSLATION_PROVIDER_QUOTA_EXCEEDED");
    expect(providerErrorAuditActionType("PROVIDER_NETWORK_ERROR")).toBe("TRANSLATION_PROVIDER_NETWORK_ERROR");
    expect(providerErrorAuditActionType("PROVIDER_NOT_CONFIGURED")).toBeNull();
  });

  it("produces safe error messages that never contain payload or keys", () => {
    for (const code of ["PROVIDER_TIMEOUT", "UNSAFE_PAYLOAD_REJECTED", "PROVIDER_NOT_CONFIGURED", "UNKNOWN_ERROR"] as const) {
      const msg = safeErrorMessage(code);
      expect(msg.length).toBeGreaterThan(0);
      expect(msg).not.toMatch(/AIza|Bearer|http|redacted_text/i);
    }
  });
});
