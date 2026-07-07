import { apiClient, type ApiClient } from "./apiClient.js";
import type { Role } from "./types.js";

export type TranslationProvider = "google" | "mock";
export type TranslationFallbackProvider = "mock" | "none";

export interface BackendTranslationSettings {
  provider: TranslationProvider;
  enabled: boolean;
  default_source_lang: string;
  default_target_lang: string;
  fallback_provider: TranslationFallbackProvider;
  fallback_enabled: boolean;
  timeout_ms: number;
  retry_limit: number;
  quota: {
    daily_quota_exceeded: boolean;
    monthly_quota_exceeded: boolean;
    rate_limit_exceeded: boolean;
    quota_exceeded: boolean;
  };
  role_scope: "tenant" | "self_policy_limited";
  can_update: boolean;
  updated_at: string | null;
  safety: {
    no_key_plaintext_returned: true;
    provider_key_encrypted_or_env_only: true;
    no_chat_text_logged: true;
    no_sensitive_value_logged: true;
  };
}

export interface DesktopTranslationPolicy {
  provider: TranslationProvider;
  enabled: boolean;
  default_source_lang: string;
  default_target_lang: string;
  fallback_provider: TranslationFallbackProvider;
  fallback_enabled: boolean;
  timeout_ms: number;
  retry_limit: number;
  quota_exceeded: boolean;
  daily_quota_exceeded: boolean;
  monthly_quota_exceeded: boolean;
  rate_limit_exceeded: boolean;
  role_scope: "tenant" | "self_policy_limited";
  can_update: boolean;
  updated_at: string | null;
  cached_at: string;
  safety: {
    no_key_plaintext_returned: true;
    provider_key_encrypted_or_env_only: true;
    no_chat_text_logged: true;
    no_sensitive_value_logged: true;
  };
}

export interface ResolvedDesktopTranslationPolicy {
  provider: TranslationProvider;
  request_provider: TranslationProvider;
  provider_enabled: boolean;
  real_provider_allowed: boolean;
  fallback_provider: TranslationFallbackProvider;
  fallback_enabled: boolean;
  retry_limit: number;
  timeout_ms: number;
  quota_exceeded: boolean;
  translation_allowed: boolean;
  source_lang: string;
  target_lang: string;
  reason_code: "OK" | "PROVIDER_DISABLED" | "QUOTA_EXCEEDED" | "MOCK_PROVIDER_ONLY";
  no_chat_text_logged: true;
}

export type TranslationPolicyLoadSource = "backend" | "cache" | "default_safe";

const CACHE_KEY = "hx_translation_provider_policy";
const LANG_RE = /^[a-z]{2,8}(?:-[a-z0-9]{2,8})?$|^auto$/i;

const DEFAULT_SAFE_POLICY: DesktopTranslationPolicy = {
  provider: "mock",
  enabled: true,
  default_source_lang: "auto",
  default_target_lang: "zh-cn",
  fallback_provider: "none",
  fallback_enabled: false,
  timeout_ms: 8000,
  retry_limit: 0,
  quota_exceeded: false,
  daily_quota_exceeded: false,
  monthly_quota_exceeded: false,
  rate_limit_exceeded: false,
  role_scope: "self_policy_limited",
  can_update: false,
  updated_at: null,
  cached_at: new Date(0).toISOString(),
  safety: {
    no_key_plaintext_returned: true,
    provider_key_encrypted_or_env_only: true,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  }
};

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function cleanProvider(value: unknown): TranslationProvider {
  return value === "google" ? "google" : "mock";
}

function cleanFallback(value: unknown): TranslationFallbackProvider {
  return value === "mock" ? "mock" : "none";
}

function cleanLang(value: unknown, fallback: string, allowAuto = true): string {
  const next = String(value ?? "").trim().toLowerCase();
  if (!LANG_RE.test(next)) return fallback;
  if (!allowAuto && next === "auto") return fallback;
  return next;
}

function cleanInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function cleanPolicy(input: Partial<DesktopTranslationPolicy> | BackendTranslationSettings | null | undefined): DesktopTranslationPolicy {
  const quota = "quota" in (input ?? {}) ? (input as BackendTranslationSettings).quota : undefined;
  const cached = input as Partial<DesktopTranslationPolicy> | null | undefined;
  return {
    provider: cleanProvider(input?.provider),
    enabled: typeof input?.enabled === "boolean" ? input.enabled : DEFAULT_SAFE_POLICY.enabled,
    default_source_lang: cleanLang(input?.default_source_lang, DEFAULT_SAFE_POLICY.default_source_lang),
    default_target_lang: cleanLang(input?.default_target_lang, DEFAULT_SAFE_POLICY.default_target_lang, false),
    fallback_provider: cleanFallback(input?.fallback_provider),
    fallback_enabled: typeof input?.fallback_enabled === "boolean" ? input.fallback_enabled : DEFAULT_SAFE_POLICY.fallback_enabled,
    timeout_ms: cleanInt(input?.timeout_ms, 1000, 30000, DEFAULT_SAFE_POLICY.timeout_ms),
    retry_limit: cleanInt(input?.retry_limit, 0, 2, DEFAULT_SAFE_POLICY.retry_limit),
    quota_exceeded: Boolean(quota?.quota_exceeded ?? cached?.quota_exceeded),
    daily_quota_exceeded: Boolean(quota?.daily_quota_exceeded ?? cached?.daily_quota_exceeded),
    monthly_quota_exceeded: Boolean(quota?.monthly_quota_exceeded ?? cached?.monthly_quota_exceeded),
    rate_limit_exceeded: Boolean(quota?.rate_limit_exceeded ?? cached?.rate_limit_exceeded),
    role_scope: input?.role_scope === "tenant" ? "tenant" : "self_policy_limited",
    can_update: Boolean(input?.can_update),
    updated_at: typeof input?.updated_at === "string" ? input.updated_at : null,
    cached_at: new Date().toISOString(),
    safety: {
      no_key_plaintext_returned: true,
      provider_key_encrypted_or_env_only: true,
      no_chat_text_logged: true,
      no_sensitive_value_logged: true
    }
  };
}

export function getCachedDesktopTranslationPolicy(): DesktopTranslationPolicy | null {
  const s = storage();
  if (!s) return null;
  try {
    const parsed = JSON.parse(s.getItem(CACHE_KEY) ?? "null") as Partial<DesktopTranslationPolicy> | null;
    return parsed ? cleanPolicy(parsed) : null;
  } catch {
    return null;
  }
}

export function saveCachedDesktopTranslationPolicy(policy: DesktopTranslationPolicy): DesktopTranslationPolicy {
  const clean = cleanPolicy(policy);
  storage()?.setItem(CACHE_KEY, JSON.stringify(clean));
  return clean;
}

export function getDefaultSafeTranslationPolicy(): DesktopTranslationPolicy {
  return cleanPolicy(DEFAULT_SAFE_POLICY);
}

export async function loadDesktopTranslationPolicy(client: ApiClient = apiClient): Promise<{
  policy: DesktopTranslationPolicy;
  source: TranslationPolicyLoadSource;
  backend_online: boolean;
}> {
  try {
    const backend = await client.get<BackendTranslationSettings>("/translation/settings");
    const policy = saveCachedDesktopTranslationPolicy(cleanPolicy(backend));
    return { policy, source: "backend", backend_online: true };
  } catch {
    const cached = getCachedDesktopTranslationPolicy();
    if (cached) return { policy: cached, source: "cache", backend_online: false };
    return { policy: getDefaultSafeTranslationPolicy(), source: "default_safe", backend_online: false };
  }
}

export function resolveDesktopTranslationPolicy(
  policy: DesktopTranslationPolicy,
  languageOverride: { source_lang?: string; target_lang?: string } = {}
): ResolvedDesktopTranslationPolicy {
  const fallbackProvider = policy.fallback_enabled ? policy.fallback_provider : "none";
  const realProviderAllowed = policy.enabled && policy.provider === "google" && !policy.quota_exceeded;
  const requestProvider: TranslationProvider = realProviderAllowed ? policy.provider : fallbackProvider === "mock" ? "mock" : policy.provider;
  const translationAllowed = policy.enabled && (realProviderAllowed || fallbackProvider === "mock" || policy.provider === "mock");
  const reasonCode =
    !policy.enabled
      ? "PROVIDER_DISABLED"
      : policy.quota_exceeded
        ? "QUOTA_EXCEEDED"
        : policy.provider === "mock"
          ? "MOCK_PROVIDER_ONLY"
          : "OK";
  return {
    provider: policy.provider,
    request_provider: requestProvider,
    provider_enabled: policy.enabled,
    real_provider_allowed: realProviderAllowed,
    fallback_provider: fallbackProvider,
    fallback_enabled: fallbackProvider === "mock",
    retry_limit: policy.retry_limit,
    timeout_ms: policy.timeout_ms,
    quota_exceeded: policy.quota_exceeded,
    translation_allowed: translationAllowed,
    source_lang: cleanLang(languageOverride.source_lang, policy.default_source_lang),
    target_lang: cleanLang(languageOverride.target_lang, policy.default_target_lang, false),
    reason_code: reasonCode,
    no_chat_text_logged: true
  };
}

export function canOverrideProviderPolicy(role: Role | null | undefined, policy: DesktopTranslationPolicy): boolean {
  return role === "Admin" && policy.can_update;
}

export function buildTranslationPolicyAuditMetadata(policy: ResolvedDesktopTranslationPolicy): Record<string, unknown> {
  return {
    provider: policy.provider,
    fallback_provider: policy.fallback_provider,
    source_lang: policy.source_lang,
    target_lang: policy.target_lang,
    retry_count_limit: policy.retry_limit,
    provider_status: policy.reason_code,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
}

export function translationPolicyStorageSafety(): {
  settings_storage_no_secret: true;
  settings_storage_no_chat_text: true;
  provider_secret_not_cached: true;
} {
  return {
    settings_storage_no_secret: true,
    settings_storage_no_chat_text: true,
    provider_secret_not_cached: true
  };
}
