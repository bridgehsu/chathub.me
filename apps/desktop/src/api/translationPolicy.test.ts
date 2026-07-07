import { beforeEach, describe, expect, it } from "vitest";
import { ApiClient } from "./apiClient.js";
import { memoryStore, TokenStore } from "./tokenStore.js";
import {
  buildTranslationPolicyAuditMetadata,
  canOverrideProviderPolicy,
  getCachedDesktopTranslationPolicy,
  getDefaultSafeTranslationPolicy,
  loadDesktopTranslationPolicy,
  resolveDesktopTranslationPolicy,
  translationPolicyStorageSafety,
  type BackendTranslationSettings
} from "./translationPolicy.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function settings(patch: Partial<BackendTranslationSettings> = {}): BackendTranslationSettings {
  return {
    provider: "google",
    enabled: true,
    default_source_lang: "auto",
    default_target_lang: "zh-cn",
    fallback_provider: "mock",
    fallback_enabled: true,
    timeout_ms: 8000,
    retry_limit: 2,
    quota: {
      daily_quota_exceeded: false,
      monthly_quota_exceeded: false,
      rate_limit_exceeded: false,
      quota_exceeded: false
    },
    role_scope: "tenant",
    can_update: false,
    updated_at: "2026-07-02T00:00:00.000Z",
    safety: {
      no_key_plaintext_returned: true,
      provider_key_encrypted_or_env_only: true,
      no_chat_text_logged: true,
      no_sensitive_value_logged: true
    },
    ...patch
  };
}

function clientFor(body: unknown, status = 200): ApiClient {
  const tokens = new TokenStore(memoryStore());
  tokens.set("access-a", "refresh-a");
  return new ApiClient({
    baseUrl: "http://api",
    tokens,
    fetchFn: async (url) => {
      expect(url).toBe("http://api/translation/settings");
      return jsonResponse(status, body);
    }
  });
}

describe("MVP5.5 desktop translation provider policy", () => {
  beforeEach(() => localStorage.clear());

  it("fetches backend translation settings after login and caches only safe fields", async () => {
    const loaded = await loadDesktopTranslationPolicy(clientFor({ ok: true, data: settings() }));
    expect(loaded.source).toBe("backend");
    expect(loaded.policy.provider).toBe("google");
    expect(loaded.policy.default_target_lang).toBe("zh-cn");
    expect(getCachedDesktopTranslationPolicy()?.provider).toBe("google");
    expect(JSON.stringify(localStorage)).not.toMatch(/api_key|secret|token|password|raw_text|translated_text|contact_name/i);
    expect(translationPolicyStorageSafety()).toMatchObject({
      settings_storage_no_secret: true,
      settings_storage_no_chat_text: true,
      provider_secret_not_cached: true
    });
  });

  it("prevents Google selection when backend disables the provider", async () => {
    const loaded = await loadDesktopTranslationPolicy(clientFor({ ok: true, data: settings({ enabled: false, fallback_enabled: false, fallback_provider: "none" }) }));
    const resolved = resolveDesktopTranslationPolicy(loaded.policy);
    expect(resolved.provider).toBe("google");
    expect(resolved.real_provider_allowed).toBe(false);
    expect(resolved.translation_allowed).toBe(false);
    expect(resolved.reason_code).toBe("PROVIDER_DISABLED");
  });

  it("refreshes provider policy when backend provider changes", async () => {
    const first = await loadDesktopTranslationPolicy(clientFor({ ok: true, data: settings({ provider: "google" }) }));
    expect(first.policy.provider).toBe("google");
    const second = await loadDesktopTranslationPolicy(clientFor({ ok: true, data: settings({ provider: "mock", fallback_enabled: false, fallback_provider: "none" }) }));
    const resolved = resolveDesktopTranslationPolicy(second.policy);
    expect(resolved.provider).toBe("mock");
    expect(resolved.request_provider).toBe("mock");
    expect(resolved.real_provider_allowed).toBe(false);
  });

  it("stops real provider use on quota exceeded and applies fallback policy", async () => {
    const loaded = await loadDesktopTranslationPolicy(clientFor({
      ok: true,
      data: settings({
        quota: {
          daily_quota_exceeded: true,
          monthly_quota_exceeded: false,
          rate_limit_exceeded: false,
          quota_exceeded: true
        }
      })
    }));
    const resolved = resolveDesktopTranslationPolicy(loaded.policy);
    expect(resolved.quota_exceeded).toBe(true);
    expect(resolved.real_provider_allowed).toBe(false);
    expect(resolved.request_provider).toBe("mock");
    expect(resolved.fallback_provider).toBe("mock");
  });

  it("falls back to cached safe settings when backend is offline without loosening policy", async () => {
    await loadDesktopTranslationPolicy(clientFor({ ok: true, data: settings({ enabled: false, fallback_enabled: false, fallback_provider: "none" }) }));
    const offline = new ApiClient({
      baseUrl: "http://api",
      tokens: new TokenStore(memoryStore()),
      fetchFn: async () => {
        throw new Error("network down");
      }
    });
    offline.tokens.set("access-a", "refresh-a");
    const loaded = await loadDesktopTranslationPolicy(offline);
    const resolved = resolveDesktopTranslationPolicy(loaded.policy);
    expect(loaded.source).toBe("cache");
    expect(resolved.real_provider_allowed).toBe(false);
    expect(resolved.translation_allowed).toBe(false);
  });

  it("keeps usage/audit metadata free of text fields", () => {
    const resolved = resolveDesktopTranslationPolicy({
      ...getDefaultSafeTranslationPolicy(),
      provider: "google",
      fallback_provider: "mock",
      fallback_enabled: true
    }, { source_lang: "auto", target_lang: "ms" });
    const metadata = buildTranslationPolicyAuditMetadata(resolved);
    const raw = JSON.stringify(metadata);
    expect(raw).toContain("provider");
    expect(raw).not.toMatch(/raw_text|redacted_text|translated_text|input_text|output_text|provider_payload|provider_response/i);
  });

  it("does not let Agent override provider policy", () => {
    const resolvedPolicy = { ...getDefaultSafeTranslationPolicy(), provider: "google" as const, can_update: true };
    const loaded = resolveDesktopTranslationPolicy(resolvedPolicy);
    expect(loaded.translation_allowed).toBe(true);
    expect(canOverrideProviderPolicy("Agent", resolvedPolicy)).toBe(false);
    expect(canOverrideProviderPolicy("Admin", resolvedPolicy)).toBe(true);
  });
});
