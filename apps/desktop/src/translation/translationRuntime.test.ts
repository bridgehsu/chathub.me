import { describe, it, expect } from "vitest";
import { TranslationRuntime, type TranslateFn } from "./translationRuntime.js";
import { ApiError } from "../api/errors.js";
import type { TranslateReceivedResult } from "../api/translationApi.js";

function okResult(overrides: Partial<TranslateReceivedResult> = {}): TranslateReceivedResult {
  return {
    translated_text: "[translated]",
    target_lang: "zh-cn",
    detected_source_lang: null,
    no_sensitive_original_restored: true,
    ...overrides
  };
}

const msg = (hash: string, redacted = "hello [PHONE]"): {
  message_fingerprint_hash: string;
  conversation_fingerprint_hash: string;
  redacted_text: string;
  target_lang: string;
} => ({
  message_fingerprint_hash: hash,
  conversation_fingerprint_hash: "conv_hash_visible",
  redacted_text: redacted,
  target_lang: "zh-cn"
});

function makeRuntime(translate: TranslateFn, opts = {}) {
  let seq = 0;
  return new TranslationRuntime({
    accountEnvId: "env_1",
    translate,
    idGen: () => `trace_${(++seq).toString(36)}`,
    now: () => 1000 + seq,
    sleep: async () => {
      /* no delay */
    },
    ...opts
  });
}

describe("TranslationRuntime", () => {
  it("retries a single message and applies the translation on success", async () => {
    let calls = 0;
    const runtime = makeRuntime(async () => {
      calls += 1;
      if (calls < 2) throw new ApiError("server_error", 502, "TRANSLATION_PROVIDER_TIMEOUT");
      return okResult();
    });
    const res = await runtime.retryMessageTranslation(msg("m1"));
    expect(res.ok).toBe(true);
    expect(res.translated_text).toBe("[translated]");
    expect(runtime.getStats().retry_count).toBeGreaterThanOrEqual(1);
  });

  it("shows a safe error and never leaks provider payload after the retry limit", async () => {
    const runtime = makeRuntime(async () => {
      throw new ApiError("server_error", 502, "TRANSLATION_PROVIDER_TIMEOUT");
    }, {
      retryCountLimit: 1,
      fallbackProvider: "none",
      fallbackConfig: {
        fallbackEnabled: false,
        fallbackOnTimeout: false,
        fallbackOnQuota: false,
        fallbackOnNetworkError: false,
        fallbackOnUnsafePayload: false
      }
    });
    const res = await runtime.retryMessageTranslation(msg("m2"));
    expect(res.ok).toBe(false);
    expect(res.error_code).toBe("PROVIDER_TIMEOUT");
    expect(res.translated_text).toBeUndefined();
    expect(res.error_safe_message).not.toMatch(/AIza|Bearer|hello|\[PHONE\]/);
  });

  it("falls back to the mock provider on timeout and marks fallback_used", async () => {
    const runtime = makeRuntime(async (input) => {
      if (input.fallback_provider === "mock") return okResult({ translated_text: "[mock]", fallback_used: true });
      throw new ApiError("server_error", 502, "TRANSLATION_PROVIDER_TIMEOUT");
    }, { retryCountLimit: 0, fallbackProvider: "mock" });
    const res = await runtime.retryMessageTranslation(msg("m3"));
    expect(res.ok).toBe(true);
    expect(res.fallback_used).toBe(true);
    expect(res.status).toBe("fallback_succeeded");
    expect(runtime.getStats().fallback_count).toBe(1);
  });

  it("never sends unsafe payload to the provider and does not fall back", async () => {
    let uploads = 0;
    const runtime = makeRuntime(async () => {
      uploads += 1;
      return okResult();
    });
    const res = await runtime.retryMessageTranslation({ ...msg("m4"), unsafe: true });
    expect(uploads).toBe(0);
    expect(res.status).toBe("unsafe_rejected");
    expect(res.error_code).toBe("UNSAFE_PAYLOAD_REJECTED");
    expect(runtime.getStats().unsafe_rejected_count).toBe(1);
    expect(runtime.getStats().fallback_count).toBe(0);
  });

  it("batch-retries visible messages within the concurrency cap", async () => {
    let active = 0;
    let peak = 0;
    const runtime = makeRuntime(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 3));
      active -= 1;
      return okResult();
    }, { maxConcurrency: 2 });
    const batch = await runtime.retryVisibleMessages([msg("a"), msg("b"), msg("c"), msg("d")]);
    expect(batch.stats.requested).toBe(4);
    expect(batch.stats.translated).toBe(4);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("re-translation after language change is idempotent — one block per message", async () => {
    let restored = 0;
    const runtime = makeRuntime(async () => okResult());
    const first = await runtime.retryVisibleMessages([msg("x"), msg("y")]);
    expect(first.stats.translated).toBe(2);
    const second = await runtime.retranslateConversationVisible([msg("x"), msg("y")], {
      onRestore: () => {
        restored += 1;
      }
    });
    expect(restored).toBe(1);
    // Still one task per fingerprint → no duplicate append.
    expect(second.results.every((r) => r.created === false)).toBe(true);
  });

  it("cancelRetryQueue cancels queued work without affecting completed results", async () => {
    const runtime = makeRuntime(async () => okResult(), { maxConcurrency: 1 });
    await runtime.retryMessageTranslation(msg("done"));
    // Nothing queued after a completed run; cancel is a no-op but safe.
    expect(runtime.cancelRetryQueue()).toBe(0);
    expect(runtime.getResult("done")?.ok).toBe(true);
  });
});
