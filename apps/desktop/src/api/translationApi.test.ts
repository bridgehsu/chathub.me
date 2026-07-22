import { describe, expect, it, beforeEach } from "vitest";
import { ApiClient } from "./apiClient.js";
import { memoryStore, TokenStore } from "./tokenStore.js";
import { cancelVisibleRetranslateQueue, clearLocalTranslationCache, getTranslationReliabilityStats, preflightMediaTranslation, probeTranslationLatency, retranslateVisibleTargets, translateReceived } from "./translationApi.js";
import { invalidateRulesCache } from "../translation/glossaryRules.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** 规则/质量接口占位，避免重翻路径预热黑名单时干扰翻译调用计数。 */
function rulesOrQualityStub(url: string): Response | null {
  if (/\/translation\/(?:glossary|protected-terms|blocked-terms)\/rules/.test(url)) {
    return jsonResponse(200, { ok: true, data: [] });
  }
  if (url.includes("/translation/quality-events")) {
    return jsonResponse(201, { ok: true, data: { id: "qe_stub", score: 100, quality_flags: [], no_chat_text_logged: true } });
  }
  return null;
}

beforeEach(() => {
  invalidateRulesCache();
  clearLocalTranslationCache();
});

describe("desktop translation API client", () => {
  it("posts already-redacted received text and never includes raw-message fields", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    let capturedBody = "";
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async (_url, init) => {
        capturedBody = String(init?.body ?? "");
        return jsonResponse(200, {
          ok: true,
          data: {
            translated_text: "你好 [PHONE]",
            target_lang: "zh-cn",
            detected_source_lang: "en",
            no_sensitive_original_restored: true
          }
        });
      }
    });

    const out = await translateReceived({
      redacted_text: "hello [PHONE]",
      target_lang: "zh-cn",
      platform: "whatsapp",
      account_env_id: "env1",
      conversation_fingerprint_hash: "conv_hash_demo",
      message_fingerprint_hash: "msg_hash_demo"
    }, client);

    expect(out.translated_text).toBe("你好 [PHONE]");
    expect(capturedBody).toContain("hello [PHONE]");
    expect(capturedBody).not.toContain("message_text");
    expect(capturedBody).not.toContain("raw_text");
    expect(capturedBody).not.toContain("original_text");
    expect(capturedBody).not.toContain("token");
    expect(capturedBody).not.toContain("password");
  });

  it("measures backend Google translation latency with a redacted probe", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    let capturedBody = "";
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async (_url, init) => {
        capturedBody = String(init?.body ?? "");
        return jsonResponse(200, {
          ok: true,
          data: {
            translated_text: "你好 [PHONE]",
            target_lang: "zh-cn",
            detected_source_lang: "en",
            no_sensitive_original_restored: true
          }
        });
      }
    });

    const times = [100, 247];
    const latency = await probeTranslationLatency({ accountEnvId: "env_latency" }, client, () => times.shift() ?? 247);

    expect(latency).toBe(147);
    expect(capturedBody).toContain("hello [PHONE]");
    expect(capturedBody).toContain("env_latency");
    expect(capturedBody).not.toContain("message_text");
    expect(JSON.stringify({ latency })).not.toContain("你好");
  });

  it("preflights image and voice translation with hashes only and no media bytes", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    let capturedUrl = "";
    let capturedBody = "";
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async (url, init) => {
        capturedUrl = url;
        capturedBody = String(init?.body ?? "");
        return jsonResponse(200, {
          ok: true,
          data: {
            kind: "image",
            configured: true,
            provider: "google_vision",
            next_action: "local_media_extraction_required",
            no_media_payload_uploaded: true,
            no_chat_text_logged: true,
            no_dom_html_logged: true
          }
        });
      }
    });

    const out = await preflightMediaTranslation({
      kind: "image",
      media_fingerprint_hash: "media_hash_desktop_safe",
      target_lang: "zh-cn",
      platform: "whatsapp",
      account_env_id: "env1",
      conversation_fingerprint_hash: "conv_hash_media_desktop",
      message_fingerprint_hash: "msg_hash_media_desktop"
    }, client);

    expect(capturedUrl).toBe("http://api/translation/media/preflight");
    expect(out.no_media_payload_uploaded).toBe(true);
    expect(capturedBody).toContain("media_hash_desktop_safe");
    expect(capturedBody).not.toMatch(/media_base64|image_bytes|audio_bytes|screenshot|raw_text|translated_text|message_text/i);
  });

  it("M5.4 retranslates visible targets with concurrency-safe stats and local hash cache", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    let translateCalls = 0;
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async (url, init) => {
        const stub = rulesOrQualityStub(String(url));
        if (stub) return stub;
        translateCalls += 1;
        const body = JSON.parse(String(init?.body));
        expect(body.redacted_text).toBe("hello [PHONE]");
        expect(body.fallback_provider).toBe("mock");
        return jsonResponse(200, {
          ok: true,
          data: {
            translated_text: "你好 [PHONE]",
            target_lang: "zh-cn",
            detected_source_lang: "en",
            no_sensitive_original_restored: true,
            retry_count: 1,
            fallback_used: false,
            provider_status: "ok",
            trace_id: body.trace_id,
            cache_hit: false,
            safe_payload_confirmed: true
          }
        });
      }
    });

    const target = {
      trace_id: "trace_visible_001",
      redacted_text: "hello [PHONE]",
      target_lang: "zh-cn",
      source_lang: "auto",
      conversation_fingerprint_hash: "conv_hash_visible",
      message_fingerprint_hash: "msg_hash_visible",
      redacted_char_count: 13,
      unsafe: false,
      locked: false
    };
    const first = await retranslateVisibleTargets([target], { accountEnvId: "env1", maxConcurrency: 2 }, client);
    const second = await retranslateVisibleTargets([{ ...target, trace_id: "trace_visible_002" }], { accountEnvId: "env1", maxConcurrency: 2 }, client);

    expect(first.stats.success).toBe(1);
    expect(second.stats.cache_hit).toBe(1);
    expect(translateCalls).toBe(1);
    expect(second.results[0].ok).toBe(true);
    expect(getTranslationReliabilityStats().cache_hit_count).toBe(1);
  });

  it("M5.4 skips unsafe or locked targets before backend translation", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async (url) => {
        const stub = rulesOrQualityStub(String(url));
        if (stub) return stub;
        throw new Error("should not call backend");
      }
    });

    const out = await retranslateVisibleTargets([
      {
        trace_id: "trace_unsafe",
        redacted_text: "blocked",
        target_lang: "zh-cn",
        conversation_fingerprint_hash: "conv_hash_skip",
        message_fingerprint_hash: "msg_hash_skip_1",
        redacted_char_count: 7,
        unsafe: true,
        locked: false
      },
      {
        trace_id: "trace_locked",
        redacted_text: "locked",
        target_lang: "zh-cn",
        conversation_fingerprint_hash: "conv_hash_skip",
        message_fingerprint_hash: "msg_hash_skip_2",
        redacted_char_count: 6,
        unsafe: false,
        locked: true
      }
    ], { accountEnvId: "env1" }, client);

    expect(out.stats.skipped).toBe(2);
    expect(out.stats.failed).toBe(0);
    expect(out.results.map((r) => r.error_code).sort()).toEqual(["CHAT_LOCKED", "UNSAFE_PAYLOAD_REJECTED"]);
  });

  it("M5.4 cancels queued visible retranslations without storing text in queue state", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    let release!: () => void;
    const firstCall = new Promise<void>((resolve) => { release = resolve; });
    let translateCalls = 0;
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async (url, init) => {
        const stub = rulesOrQualityStub(String(url));
        if (stub) return stub;
        translateCalls += 1;
        await firstCall;
        const body = JSON.parse(String(init?.body));
        return jsonResponse(200, {
          ok: true,
          data: {
            translated_text: "安全译文占位",
            target_lang: "zh-cn",
            detected_source_lang: "en",
            no_sensitive_original_restored: true,
            retry_count: 0,
            fallback_used: false,
            provider_status: "ok",
            trace_id: body.trace_id,
            cache_hit: false,
            safe_payload_confirmed: true
          }
        });
      }
    });
    const targets = Array.from({ length: 4 }, (_, i) => ({
      trace_id: `trace_cancel_${i}`,
      redacted_text: "hello [PHONE]",
      target_lang: "zh-cn",
      source_lang: "auto",
      conversation_fingerprint_hash: "conv_hash_cancel",
      message_fingerprint_hash: `msg_hash_cancel_${i}`,
      redacted_char_count: 13,
      unsafe: false,
      locked: false
    }));

    const pending = retranslateVisibleTargets(targets, { accountEnvId: "env1", maxConcurrency: 1 }, client);
    // 等待规则预热完成并进入第一条翻译请求
    for (let i = 0; i < 20 && translateCalls === 0; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    const cancelled = cancelVisibleRetranslateQueue();
    release();
    const out = await pending;

    expect(cancelled.no_raw_text_stored).toBe(true);
    expect(translateCalls).toBe(1);
    expect(out.stats.skipped).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(cancelled)).not.toContain("hello");
  });
});
