import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson, hashForLookup } from "../common/utils/encryption.js";
import { normalizeLang } from "./sanitize.js";

export const TRANSLATION_PROVIDERS = ["mock", "google"] as const;
export type TranslationProviderName = (typeof TRANSLATION_PROVIDERS)[number];
export type TranslationDirection = "inbound" | "outbound_preview";
export type TranslationUsageStatus = "success" | "failed" | "quota_exceeded" | "quota_exceeded_fallback" | "rate_limited" | "policy_fallback";

export interface EffectiveTranslationSetting {
  id?: string;
  tenantId: string;
  provider: TranslationProviderName;
  enabled: boolean;
  defaultSourceLang: string;
  defaultTargetLang: string;
  fallbackProvider: "mock" | "none";
  fallbackEnabled: boolean;
  timeoutMs: number;
  retryLimit: number;
  rateLimitPerMinute: number;
  dailyQuotaChars: number;
  monthlyQuotaChars: number;
  alertThresholdPercent: number;
  mediaOcrEnabled: boolean;
  mediaOcrProvider: "none" | "google_vision" | "openai_vision";
  mediaSpeechEnabled: boolean;
  mediaSpeechProvider: "none" | "google_speech" | "openai_audio";
  updatedAt?: Date;
}

export interface TranslationQuotaState {
  dailyUsedChars: number;
  monthlyUsedChars: number;
  minuteRequestCount: number;
  dailyAfterChars: number;
  monthlyAfterChars: number;
  dailyQuotaExceeded: boolean;
  monthlyQuotaExceeded: boolean;
  rateLimitExceeded: boolean;
  dailyThresholdReached: boolean;
  monthlyThresholdReached: boolean;
  quotaExceeded: boolean;
}

export interface RecordTranslationUsageInput {
  tenantId: string;
  userId?: string | null;
  role?: string | null;
  platform?: string | null;
  accountEnvId?: string | null;
  provider: TranslationProviderName;
  direction: TranslationDirection;
  sourceLang?: string | null;
  targetLang: string;
  charCount: number;
  requestCount?: number;
  cacheHit?: boolean;
  safePayloadConfirmed: boolean;
  status: TranslationUsageStatus;
  traceId?: string | null;
  messageFingerprintHash?: string | null;
  conversationFingerprintHash?: string | null;
}

const DEFAULT_SETTING = {
  provider: "google" as TranslationProviderName,
  enabled: true,
  defaultSourceLang: "auto",
  defaultTargetLang: "zh-cn",
  fallbackProvider: "none" as const,
  fallbackEnabled: false,
  timeoutMs: 8000,
  retryLimit: 2,
  rateLimitPerMinute: 60,
  dailyQuotaChars: 100000,
  monthlyQuotaChars: 1000000,
  alertThresholdPercent: 80,
  mediaOcrEnabled: false,
  mediaOcrProvider: "none" as const,
  mediaSpeechEnabled: false,
  mediaSpeechProvider: "none" as const
};

const LANG_RE = /^[a-z]{2,8}(?:-[a-z0-9]{2,8})?$|^auto$/i;

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function cleanLang(value: string | undefined, fallback: string, allowAuto = true): string {
  const next = String(value ?? "").trim().toLowerCase();
  if (!LANG_RE.test(next)) return fallback;
  if (!allowAuto && next === "auto") return fallback;
  return next;
}

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function startOfUtcMonth(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function oneMinuteAgo(now = new Date()): Date {
  return new Date(now.getTime() - 60_000);
}

function normalizeSetting(row: {
  id?: string;
  tenantId: string;
  provider: string;
  enabled: boolean;
  defaultSourceLang: string;
  defaultTargetLang: string;
  fallbackProvider: string | null;
  fallbackEnabled: boolean;
  timeoutMs: number;
  retryLimit: number;
  rateLimitPerMinute: number;
  dailyQuotaChars: number;
  monthlyQuotaChars: number;
  alertThresholdPercent: number;
  configEncrypted?: string | null;
  updatedAt?: Date;
}): EffectiveTranslationSetting {
  const provider = row.provider === "mock" || row.provider === "google" ? row.provider : DEFAULT_SETTING.provider;
  const fallbackProvider = row.fallbackProvider === "mock" ? "mock" : "none";
  let config: Record<string, unknown> = {};
  if (row.configEncrypted) {
    try {
      config = decryptJson<Record<string, unknown>>(row.configEncrypted);
    } catch {
      config = {};
    }
  }
  const media = config.media && typeof config.media === "object" ? config.media as Record<string, unknown> : {};
  const ocr = media.image_ocr && typeof media.image_ocr === "object" ? media.image_ocr as Record<string, unknown> : {};
  const speech = media.speech_to_text && typeof media.speech_to_text === "object" ? media.speech_to_text as Record<string, unknown> : {};
  const mediaOcrProvider = ocr.provider === "google_vision" || ocr.provider === "openai_vision" ? ocr.provider : DEFAULT_SETTING.mediaOcrProvider;
  const mediaSpeechProvider = speech.provider === "google_speech" || speech.provider === "openai_audio" ? speech.provider : DEFAULT_SETTING.mediaSpeechProvider;
  return {
    id: row.id,
    tenantId: row.tenantId,
    provider,
    enabled: row.enabled,
    defaultSourceLang: cleanLang(row.defaultSourceLang, DEFAULT_SETTING.defaultSourceLang),
    defaultTargetLang: cleanLang(row.defaultTargetLang, DEFAULT_SETTING.defaultTargetLang, false),
    fallbackProvider,
    fallbackEnabled: row.fallbackEnabled,
    timeoutMs: clampInt(row.timeoutMs, 1000, 30000, DEFAULT_SETTING.timeoutMs),
    retryLimit: clampInt(row.retryLimit, 0, 2, DEFAULT_SETTING.retryLimit),
    rateLimitPerMinute: clampInt(row.rateLimitPerMinute, 1, 10000, DEFAULT_SETTING.rateLimitPerMinute),
    dailyQuotaChars: clampInt(row.dailyQuotaChars, 0, 1_000_000_000, DEFAULT_SETTING.dailyQuotaChars),
    monthlyQuotaChars: clampInt(row.monthlyQuotaChars, 0, 1_000_000_000, DEFAULT_SETTING.monthlyQuotaChars),
    alertThresholdPercent: clampInt(row.alertThresholdPercent, 1, 100, DEFAULT_SETTING.alertThresholdPercent),
    mediaOcrEnabled: typeof ocr.enabled === "boolean" ? ocr.enabled : DEFAULT_SETTING.mediaOcrEnabled,
    mediaOcrProvider,
    mediaSpeechEnabled: typeof speech.enabled === "boolean" ? speech.enabled : DEFAULT_SETTING.mediaSpeechEnabled,
    mediaSpeechProvider,
    updatedAt: row.updatedAt
  };
}

export async function getEffectiveTranslationSetting(prisma: PrismaClient, tenantId: string): Promise<EffectiveTranslationSetting> {
  const row = await prisma.translationSetting.findFirst({
    where: { tenantId },
    orderBy: { updatedAt: "desc" }
  });
  if (!row) return { tenantId, ...DEFAULT_SETTING };
  return normalizeSetting(row);
}

export function translationSettingDto(input: {
  setting: EffectiveTranslationSetting;
  quota: TranslationQuotaState;
  role: string;
}): Record<string, unknown> {
  const { setting, quota, role } = input;
  return {
    provider: setting.provider,
    enabled: setting.enabled,
    default_source_lang: setting.defaultSourceLang,
    default_target_lang: setting.defaultTargetLang,
    fallback_provider: setting.fallbackProvider,
    fallback_enabled: setting.fallbackEnabled,
    timeout_ms: setting.timeoutMs,
    retry_limit: setting.retryLimit,
    rate_limit_per_minute: role === "Agent" ? undefined : setting.rateLimitPerMinute,
    daily_quota_chars: role === "Agent" ? undefined : setting.dailyQuotaChars,
    monthly_quota_chars: role === "Agent" ? undefined : setting.monthlyQuotaChars,
    alert_threshold_percent: role === "Agent" ? undefined : setting.alertThresholdPercent,
    quota: {
      daily_used_chars: role === "Agent" ? undefined : quota.dailyUsedChars,
      monthly_used_chars: role === "Agent" ? undefined : quota.monthlyUsedChars,
      daily_quota_exceeded: quota.dailyQuotaExceeded,
      monthly_quota_exceeded: quota.monthlyQuotaExceeded,
      rate_limit_exceeded: quota.rateLimitExceeded,
      quota_exceeded: quota.quotaExceeded
    },
    role_scope: role === "Agent" ? "self_policy_limited" : "tenant",
    can_update: role === "Admin",
    updated_at: setting.updatedAt?.toISOString() ?? null,
    media: role === "Agent" ? undefined : {
      image_ocr: {
        enabled: setting.mediaOcrEnabled,
        provider: setting.mediaOcrProvider
      },
      speech_to_text: {
        enabled: setting.mediaSpeechEnabled,
        provider: setting.mediaSpeechProvider
      },
      no_media_payload_uploaded: true,
      no_screenshot_uploaded: true
    },
    safety: {
      no_key_plaintext_returned: true,
      provider_key_encrypted_or_env_only: true,
      no_chat_text_logged: true,
      no_sensitive_value_logged: true
    }
  };
}

export async function saveTranslationSetting(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  patch: {
    provider?: TranslationProviderName;
    enabled?: boolean;
    default_source_lang?: string;
    default_target_lang?: string;
    fallback_provider?: "mock" | "none";
    fallback_enabled?: boolean;
    timeout_ms?: number;
    retry_limit?: number;
    rate_limit_per_minute?: number;
    daily_quota_chars?: number;
    monthly_quota_chars?: number;
    alert_threshold_percent?: number;
    media_ocr_enabled?: boolean;
    media_ocr_provider?: "none" | "google_vision" | "openai_vision";
    media_speech_enabled?: boolean;
    media_speech_provider?: "none" | "google_speech" | "openai_audio";
  }
): Promise<EffectiveTranslationSetting> {
  const current = await getEffectiveTranslationSetting(prisma, tenantId);
  const provider = patch.provider ?? current.provider;
  const next = {
    provider,
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    defaultSourceLang: cleanLang(patch.default_source_lang, current.defaultSourceLang),
    defaultTargetLang: cleanLang(patch.default_target_lang, current.defaultTargetLang, false),
    fallbackProvider: patch.fallback_provider ?? current.fallbackProvider,
    fallbackEnabled: typeof patch.fallback_enabled === "boolean" ? patch.fallback_enabled : current.fallbackEnabled,
    timeoutMs: clampInt(patch.timeout_ms, 1000, 30000, current.timeoutMs),
    retryLimit: clampInt(patch.retry_limit, 0, 2, current.retryLimit),
    rateLimitPerMinute: clampInt(patch.rate_limit_per_minute, 1, 10000, current.rateLimitPerMinute),
    dailyQuotaChars: clampInt(patch.daily_quota_chars, 0, 1_000_000_000, current.dailyQuotaChars),
    monthlyQuotaChars: clampInt(patch.monthly_quota_chars, 0, 1_000_000_000, current.monthlyQuotaChars),
    alertThresholdPercent: clampInt(patch.alert_threshold_percent, 1, 100, current.alertThresholdPercent),
    mediaOcrEnabled: typeof patch.media_ocr_enabled === "boolean" ? patch.media_ocr_enabled : current.mediaOcrEnabled,
    mediaOcrProvider: patch.media_ocr_provider ?? current.mediaOcrProvider,
    mediaSpeechEnabled: typeof patch.media_speech_enabled === "boolean" ? patch.media_speech_enabled : current.mediaSpeechEnabled,
    mediaSpeechProvider: patch.media_speech_provider ?? current.mediaSpeechProvider
  };
  const encryptedConfig = encryptJson({
    provider_secret_storage: "env_or_integrations_encrypted",
    no_provider_secret_plaintext: true,
    no_chat_text_logged: true,
    media: {
      image_ocr: {
        enabled: next.mediaOcrEnabled,
        provider: next.mediaOcrProvider,
        no_media_payload_logged: true
      },
      speech_to_text: {
        enabled: next.mediaSpeechEnabled,
        provider: next.mediaSpeechProvider,
        no_media_payload_logged: true
      }
    }
  });
  const row = await prisma.translationSetting.upsert({
    where: { tenantId_provider: { tenantId, provider } },
    update: {
      enabled: next.enabled,
      defaultSourceLang: next.defaultSourceLang,
      defaultTargetLang: next.defaultTargetLang,
      fallbackProvider: next.fallbackProvider,
      fallbackEnabled: next.fallbackEnabled,
      timeoutMs: next.timeoutMs,
      retryLimit: next.retryLimit,
      rateLimitPerMinute: next.rateLimitPerMinute,
      dailyQuotaChars: next.dailyQuotaChars,
      monthlyQuotaChars: next.monthlyQuotaChars,
      alertThresholdPercent: next.alertThresholdPercent,
      configEncrypted: encryptedConfig,
      updatedBy: userId
    },
    create: {
      tenantId,
      provider,
      enabled: next.enabled,
      defaultSourceLang: next.defaultSourceLang,
      defaultTargetLang: next.defaultTargetLang,
      fallbackProvider: next.fallbackProvider,
      fallbackEnabled: next.fallbackEnabled,
      timeoutMs: next.timeoutMs,
      retryLimit: next.retryLimit,
      rateLimitPerMinute: next.rateLimitPerMinute,
      dailyQuotaChars: next.dailyQuotaChars,
      monthlyQuotaChars: next.monthlyQuotaChars,
      alertThresholdPercent: next.alertThresholdPercent,
      configEncrypted: encryptedConfig,
      createdBy: userId,
      updatedBy: userId
    }
  });
  return normalizeSetting(row);
}

export async function getTranslationQuotaState(
  prisma: PrismaClient,
  setting: EffectiveTranslationSetting,
  nextCharCount = 0,
  now = new Date()
): Promise<TranslationQuotaState> {
  const [daily, monthly, minute] = await Promise.all([
    prisma.translationUsage.aggregate({
      where: { tenantId: setting.tenantId, provider: setting.provider, createdAt: { gte: startOfUtcDay(now) } },
      _sum: { charCount: true }
    }),
    prisma.translationUsage.aggregate({
      where: { tenantId: setting.tenantId, provider: setting.provider, createdAt: { gte: startOfUtcMonth(now) } },
      _sum: { charCount: true }
    }),
    prisma.translationUsage.count({
      where: { tenantId: setting.tenantId, provider: setting.provider, createdAt: { gte: oneMinuteAgo(now) } }
    })
  ]);
  const dailyUsedChars = daily._sum.charCount ?? 0;
  const monthlyUsedChars = monthly._sum.charCount ?? 0;
  const dailyAfterChars = dailyUsedChars + Math.max(0, nextCharCount);
  const monthlyAfterChars = monthlyUsedChars + Math.max(0, nextCharCount);
  const dailyQuotaExceeded = setting.dailyQuotaChars > 0 && dailyAfterChars > setting.dailyQuotaChars;
  const monthlyQuotaExceeded = setting.monthlyQuotaChars > 0 && monthlyAfterChars > setting.monthlyQuotaChars;
  const rateLimitExceeded = setting.rateLimitPerMinute > 0 && minute >= setting.rateLimitPerMinute;
  const dailyThresholdReached =
    setting.dailyQuotaChars > 0 && dailyAfterChars >= Math.ceil(setting.dailyQuotaChars * setting.alertThresholdPercent / 100);
  const monthlyThresholdReached =
    setting.monthlyQuotaChars > 0 && monthlyAfterChars >= Math.ceil(setting.monthlyQuotaChars * setting.alertThresholdPercent / 100);
  return {
    dailyUsedChars,
    monthlyUsedChars,
    minuteRequestCount: minute,
    dailyAfterChars,
    monthlyAfterChars,
    dailyQuotaExceeded,
    monthlyQuotaExceeded,
    rateLimitExceeded,
    dailyThresholdReached,
    monthlyThresholdReached,
    quotaExceeded: dailyQuotaExceeded || monthlyQuotaExceeded || rateLimitExceeded
  };
}

export async function upsertTranslationQuotaAlert(
  prisma: PrismaClient,
  input: {
    tenantId: string;
    provider: TranslationProviderName;
    quotaType: "daily" | "monthly";
    thresholdPercent: number;
    usedChars: number;
    quotaChars: number;
  }
) {
  const existing = await prisma.translationQuotaAlert.findFirst({
    where: {
      tenantId: input.tenantId,
      provider: input.provider,
      quotaType: input.quotaType,
      status: "open"
    },
    orderBy: { createdAt: "desc" }
  });
  if (existing) {
    return prisma.translationQuotaAlert.update({
      where: { id: existing.id },
      data: {
        thresholdPercent: input.thresholdPercent,
        usedChars: input.usedChars,
        quotaChars: input.quotaChars
      }
    });
  }
  return prisma.translationQuotaAlert.create({
    data: {
      tenantId: input.tenantId,
      provider: input.provider,
      quotaType: input.quotaType,
      thresholdPercent: input.thresholdPercent,
      usedChars: input.usedChars,
      quotaChars: input.quotaChars,
      status: "open"
    }
  });
}

export async function recordTranslationUsage(prisma: PrismaClient, input: RecordTranslationUsageInput) {
  return prisma.translationUsage.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId ?? null,
      role: input.role ?? null,
      platform: input.platform ?? null,
      accountEnvId: input.accountEnvId ?? null,
      provider: input.provider,
      direction: input.direction,
      sourceLang: input.sourceLang ? normalizeLang(input.sourceLang) : null,
      targetLang: normalizeLang(input.targetLang),
      charCount: Math.max(0, Math.trunc(input.charCount)),
      requestCount: input.requestCount ?? 1,
      cacheHit: !!input.cacheHit,
      safePayloadConfirmed: input.safePayloadConfirmed,
      status: input.status,
      traceIdHash: input.traceId ? hashForLookup(input.traceId) : null,
      messageFingerprintHash: input.messageFingerprintHash ?? null,
      conversationFingerprintHash: input.conversationFingerprintHash ?? null
    }
  });
}

export async function summarizeTranslationUsage(prisma: PrismaClient, input: {
  tenantId: string;
  userId?: string;
  role?: string;
  provider?: string;
  dateFrom?: Date;
  dateTo?: Date;
}) {
  const createdAt: { gte?: Date; lte?: Date } = {};
  if (input.dateFrom) createdAt.gte = input.dateFrom;
  if (input.dateTo) createdAt.lte = input.dateTo;
  const where = {
    tenantId: input.tenantId,
    ...(input.userId ? { userId: input.userId } : {}),
    ...(input.role ? { role: input.role } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    ...(Object.keys(createdAt).length ? { createdAt } : {})
  };
  const [total, success, failed, cacheHit] = await Promise.all([
    prisma.translationUsage.aggregate({ where, _sum: { charCount: true, requestCount: true } }),
    prisma.translationUsage.count({ where: { ...where, status: { in: ["success", "quota_exceeded_fallback", "policy_fallback"] } } }),
    prisma.translationUsage.count({ where: { ...where, status: { in: ["failed", "quota_exceeded", "rate_limited"] } } }),
    prisma.translationUsage.count({ where: { ...where, cacheHit: true } })
  ]);
  return {
    total_chars: total._sum.charCount ?? 0,
    request_count: total._sum.requestCount ?? 0,
    success_count: success,
    failed_count: failed,
    cache_hit_count: cacheHit,
    no_chat_text_logged: true
  };
}
