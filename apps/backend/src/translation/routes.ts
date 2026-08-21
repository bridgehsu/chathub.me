import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { getEffectiveGoogleTranslateApiKey } from "../settings/integrations.js";
import { containsForbiddenTranslationField, detectSensitiveTranslationInput, normalizeLang } from "./sanitize.js";
import { translateWithGoogle } from "./google.js";
import { getOutboundProxyDispatcher } from "../http/proxy.js";
import {
  getEffectiveTranslationSetting,
  getTranslationQuotaState,
  recordTranslationUsage,
  upsertTranslationQuotaAlert,
  type TranslationProviderName,
  type TranslationUsageStatus
} from "./admin.js";
import {
  getTranslationFailureReason,
  invalidateTranslationCache,
  mockFallbackTranslate,
  translateWithFallback,
  translationCacheStats,
  type TranslationProvider
} from "./core.js";

const requestSchema = z.object({
  redacted_text: z.string().min(1).max(5000),
  target_lang: z.string().min(2).max(16).default("zh-cn"),
  source_lang: z.string().min(2).max(16).optional(),
  fallback_provider: z.enum(["mock", "none"]).optional().default("none"),
  retry_count_limit: z.number().int().min(0).max(2).optional().default(2),
  trace_id: z.string().min(6).max(128).optional(),
  platform: z.string().min(1).max(64).default("whatsapp"),
  direction: z.enum(["inbound", "outbound_preview"]).default("inbound"),
  account_env_id: z.string().min(1).max(128).optional(),
  conversation_fingerprint_hash: z.string().min(8).max(256).optional(),
  message_fingerprint_hash: z.string().min(8).max(256).optional()
}).strict();

const invalidateCacheSchema = z.object({
  conversation_fingerprint_hash: z.string().min(8).max(256)
}).strict();

function quotaUsedPercent(used: number, quota: number): number {
  if (quota <= 0) return 0;
  return Math.round((used / quota) * 100);
}

function effectiveFallback(input: { requestFallback: "mock" | "none"; policyFallback: "mock" | "none"; policyEnabled: boolean }): TranslationProvider | null {
  if (input.requestFallback === "mock") return "mock";
  if (input.policyEnabled && input.policyFallback === "mock") return "mock";
  return null;
}

export async function translationRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.post("/translate/received", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    if (containsForbiddenTranslationField(req.body)) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_INPUT_REJECTED_METADATA_ONLY",
        resourceType: "translation",
        reasonCode: "FORBIDDEN_TRANSLATION_FIELD",
        metadata: { success: false, reason_code: "FORBIDDEN_TRANSLATION_FIELD", no_chat_text_logged: true, no_sensitive_value_logged: true },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(400).send({ ok: false, error: "translation_input_rejected", reason_code: "FORBIDDEN_TRANSLATION_FIELD", reqId: req.id });
    }
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const body = parsed.data;
    const targetLang = normalizeLang(body.target_lang);
    const normalizedSourceLang = body.source_lang ? normalizeLang(body.source_lang) : undefined;
    const sourceLang = normalizedSourceLang && normalizedSourceLang !== "auto" ? normalizedSourceLang : undefined;
    if (body.direction === "outbound_preview") {
      const account = await prisma.user.findUnique({
        where: { id: u.sub },
        select: { translationEnabled: true }
      });
      if (!account || account.translationEnabled === false) {
        await writeAudit(prisma, {
          tenantId: u.tenant_id,
          userId: u.sub,
          role: u.role,
          actionType: "TRANSLATION_INPUT_REJECTED_METADATA_ONLY",
          resourceType: "translation",
          reasonCode: "TRANSLATION_DISABLED",
          metadata: {
            success: false,
            reason_code: "TRANSLATION_DISABLED",
            direction: body.direction,
            no_chat_text_logged: true
          },
          ip: req.ip,
          userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });
        return reply.status(403).send({
          ok: false,
          error: "forbidden",
          reason_code: "TRANSLATION_DISABLED",
          message: "当前账号未开启翻译预览功能。",
          reqId: req.id
        });
      }
      // 允许发送语言只限制「真正发出」的正文，不限制译发预览互译的 target_lang
    }
    const sensitive = detectSensitiveTranslationInput(body.redacted_text);
    if (sensitive) {
      const rejectMetadata = {
        success: false,
        reason_code: "SENSITIVE_TRANSLATION_INPUT",
        sensitive_types: [sensitive],
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      };
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_INPUT_REJECTED_METADATA_ONLY",
        resourceType: "translation",
        reasonCode: "SENSITIVE_TRANSLATION_INPUT",
        metadata: rejectMetadata,
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_PAYLOAD_REJECTED_UNSAFE",
        resourceType: "translation",
        reasonCode: "SENSITIVE_TRANSLATION_INPUT",
        metadata: rejectMetadata,
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(400).send({ ok: false, error: "translation_input_rejected", reason_code: "SENSITIVE_TRANSLATION_INPUT", reqId: req.id });
    }
    const setting = await getEffectiveTranslationSetting(prisma, u.tenant_id);
    const provider: TranslationProviderName = setting.provider;
    const charCount = body.redacted_text.length;
    const quota = await getTranslationQuotaState(prisma, setting, charCount);
    const fallbackProvider = effectiveFallback({
      requestFallback: body.fallback_provider === "mock" ? "mock" : "none",
      policyFallback: setting.fallbackProvider,
      policyEnabled: setting.fallbackEnabled
    });
    const retryLimit = Math.min(body.retry_count_limit, setting.retryLimit);

    const recordUsageAndAudit = async (input: {
      provider: TranslationProviderName;
      status: TranslationUsageStatus;
      traceId?: string | null;
      cacheHit?: boolean;
      safePayloadConfirmed: boolean;
    }) => {
      await recordTranslationUsage(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        platform: body.platform,
        accountEnvId: body.account_env_id ?? null,
        provider: input.provider,
        direction: body.direction,
        sourceLang: sourceLang ?? "auto",
        targetLang,
        charCount,
        requestCount: 1,
        cacheHit: !!input.cacheHit,
        safePayloadConfirmed: input.safePayloadConfirmed,
        status: input.status,
        traceId: input.traceId,
        messageFingerprintHash: body.message_fingerprint_hash ?? null,
        conversationFingerprintHash: body.conversation_fingerprint_hash ?? null
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_USAGE_RECORDED",
        resourceType: "translation_usage",
        resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-usage:" + charCount),
        reasonCode: "TRANSLATION_USAGE_RECORDED",
        metadata: {
          success: input.status === "success" || input.status === "quota_exceeded_fallback" || input.status === "policy_fallback",
          provider: input.provider,
          source_lang: sourceLang ?? "auto",
          target_lang: targetLang,
          direction: body.direction,
          char_count: charCount,
          request_count: 1,
          cache_hit: !!input.cacheHit,
          safe_payload_confirmed: input.safePayloadConfirmed,
          status: input.status,
          trace_id_hash: input.traceId ? hashForLookup(input.traceId) : null,
          message_fingerprint_hash: body.message_fingerprint_hash ?? null,
          conversation_fingerprint_hash: body.conversation_fingerprint_hash ?? null,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    };

    const auditQuotaThreshold = async (quotaType: "daily" | "monthly", usedChars: number, quotaChars: number) => {
      await upsertTranslationQuotaAlert(prisma, {
        tenantId: u.tenant_id,
        provider,
        quotaType,
        thresholdPercent: setting.alertThresholdPercent,
        usedChars,
        quotaChars
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_QUOTA_THRESHOLD_REACHED",
        resourceType: "translation_quota",
        resourceIdHash: hashForLookup(`${provider}:${quotaType}`),
        reasonCode: "TRANSLATION_QUOTA_THRESHOLD_REACHED",
        metadata: {
          success: true,
          provider,
          quota_type: quotaType,
          quota_used_percent: quotaUsedPercent(usedChars, quotaChars),
          threshold_percent: setting.alertThresholdPercent,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    };

    if (quota.dailyThresholdReached) await auditQuotaThreshold("daily", quota.dailyAfterChars, setting.dailyQuotaChars);
    if (quota.monthlyThresholdReached) await auditQuotaThreshold("monthly", quota.monthlyAfterChars, setting.monthlyQuotaChars);

    if (!setting.enabled || quota.quotaExceeded) {
      const reasonCode = !setting.enabled
        ? "TRANSLATION_PROVIDER_DISABLED_BY_POLICY"
        : quota.rateLimitExceeded
          ? "TRANSLATION_PROVIDER_RATE_LIMITED"
          : "TRANSLATION_QUOTA_EXCEEDED";
      const quotaType = quota.rateLimitExceeded ? "rate_limit" : quota.dailyQuotaExceeded ? "daily" : "monthly";
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: quota.rateLimitExceeded ? "TRANSLATION_PROVIDER_RATE_LIMITED" : "TRANSLATION_QUOTA_EXCEEDED",
        resourceType: "translation",
        resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-policy-block:" + charCount),
        reasonCode,
        metadata: {
          success: false,
          provider,
          fallback_provider: fallbackProvider,
          source_lang: sourceLang ?? "auto",
          target_lang: targetLang,
          char_count: charCount,
          request_count: 1,
          quota_type: quotaType,
          quota_used_percent: quotaType === "daily"
            ? quotaUsedPercent(quota.dailyAfterChars, setting.dailyQuotaChars)
            : quotaType === "monthly"
              ? quotaUsedPercent(quota.monthlyAfterChars, setting.monthlyQuotaChars)
              : 100,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });

      if (fallbackProvider === "mock") {
        const policyResult = await translateWithFallback({
          redactedText: body.redacted_text,
          targetLang,
          sourceLang,
          provider,
          fallbackProvider: "mock",
          traceId: body.trace_id,
          conversationFingerprintHash: body.conversation_fingerprint_hash,
          maxRetries: 0,
          primary: async () => { throw new Error(reasonCode.toLowerCase()); },
          fallback: mockFallbackTranslate
        });
        await writeAudit(prisma, {
          tenantId: u.tenant_id,
          userId: u.sub,
          role: u.role,
          actionType: "TRANSLATION_PROVIDER_FALLBACK_BY_POLICY",
          resourceType: "translation",
          resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-policy-fallback:" + charCount),
          reasonCode,
          metadata: {
            success: policyResult.ok,
            provider,
            fallback_provider: "mock",
            source_lang: sourceLang ?? "auto",
            target_lang: targetLang,
            trace_id_hash: hashForLookup(policyResult.traceId),
            fallback_used: true,
            char_count: charCount,
            request_count: 1,
            no_chat_text_logged: true,
            no_sensitive_value_logged: true
          },
          ip: req.ip,
          userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });
        await recordUsageAndAudit({
          provider: "mock",
          status: quota.quotaExceeded ? "quota_exceeded_fallback" : "policy_fallback",
          traceId: policyResult.traceId,
          cacheHit: policyResult.cacheHit,
          safePayloadConfirmed: policyResult.safePayloadConfirmed
        });
        return reply.send({
          ok: true,
          data: {
            translated_text: policyResult.translatedText,
            target_lang: targetLang,
            detected_source_lang: policyResult.detectedSourceLanguage ?? null,
            no_sensitive_original_restored: true,
            retry_count: 0,
            fallback_used: true,
            fallback_provider: "mock",
            provider_status: "policy_fallback",
            trace_id: policyResult.traceId,
            cache_hit: policyResult.cacheHit,
            latency_ms: policyResult.latencyMs,
            safe_payload_confirmed: policyResult.safePayloadConfirmed,
            low_confidence_language: policyResult.lowConfidenceLanguage
          }
        });
      }

      await recordUsageAndAudit({
        provider,
        status: quota.rateLimitExceeded ? "rate_limited" : "quota_exceeded",
        traceId: body.trace_id ?? null,
        cacheHit: false,
        safePayloadConfirmed: true
      });
      return reply.status(429).send({ ok: false, error: "translation_policy_blocked", reason_code: reasonCode, reqId: req.id });
    }

    const apiKey = provider === "google" ? await getEffectiveGoogleTranslateApiKey(prisma, u.tenant_id) : null;
    if (provider === "google" && !apiKey && fallbackProvider !== "mock") {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_FAILED_METADATA_ONLY",
        resourceType: "translation",
        reasonCode: "TRANSLATION_KEY_NOT_CONFIGURED",
        metadata: { success: false, reason_code: "TRANSLATION_KEY_NOT_CONFIGURED", no_chat_text_logged: true, no_sensitive_value_logged: true, no_token_logged: true },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      await recordUsageAndAudit({
        provider,
        status: "failed",
        traceId: body.trace_id ?? null,
        cacheHit: false,
        safePayloadConfirmed: true
      });
      return reply.status(503).send({ ok: false, error: "translation_unavailable", reason_code: "TRANSLATION_KEY_NOT_CONFIGURED", reqId: req.id });
    }

    const result = await translateWithFallback({
      redactedText: body.redacted_text,
      targetLang,
      sourceLang,
      provider,
      fallbackProvider,
      traceId: body.trace_id,
      conversationFingerprintHash: body.conversation_fingerprint_hash,
      maxRetries: retryLimit,
      primary: async () => {
        if (provider === "mock") return mockFallbackTranslate();
        if (!apiKey) throw new Error("provider_not_configured");
        return translateWithGoogle({
          apiKey,
          redactedText: body.redacted_text,
          targetLang,
          sourceLang,
          timeoutMs: setting.timeoutMs,
          dispatcher: getOutboundProxyDispatcher()
        });
      },
      fallback: fallbackProvider ? mockFallbackTranslate : undefined
    });

    if (result.lowConfidenceLanguage) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_LANGUAGE_LOW_CONFIDENCE",
        resourceType: "translation",
        resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-low-confidence:" + body.redacted_text.length),
        reasonCode: "LANGUAGE_LOW_CONFIDENCE",
        metadata: {
          success: true,
          provider,
          source_lang: "auto",
          target_lang: targetLang,
          trace_id: result.traceId,
          message_fingerprint_hash: body.message_fingerprint_hash ?? null,
          conversation_fingerprint_hash: body.conversation_fingerprint_hash ?? null,
          low_confidence_bucket: "auto_or_mixed",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    }

    if (result.ok) {
      if (result.retryCount > 0) {
        await writeAudit(prisma, {
          tenantId: u.tenant_id,
          userId: u.sub,
          role: u.role,
          actionType: "TRANSLATION_RETRY_COMPLETED",
          resourceType: "translation",
          resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-retry:" + body.redacted_text.length),
          reasonCode: "TRANSLATION_RETRY_COMPLETED",
          metadata: {
            success: true,
            provider,
            source_lang: sourceLang ?? "auto",
            target_lang: targetLang,
            trace_id: result.traceId,
            retry_count: result.retryCount,
            fallback_used: result.fallbackUsed,
            cache_hit: result.cacheHit,
            no_chat_text_logged: true,
            no_sensitive_value_logged: true
          },
          ip: req.ip,
          userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });
      }
      if (result.fallbackUsed) {
        await writeAudit(prisma, {
          tenantId: u.tenant_id,
          userId: u.sub,
          role: u.role,
          actionType: "TRANSLATION_FALLBACK_USED",
          resourceType: "translation",
          resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-fallback-canonical:" + body.redacted_text.length),
          reasonCode: "TRANSLATION_FALLBACK_USED",
          metadata: {
            success: true,
            provider,
            fallback_provider: result.fallbackProvider ?? "mock",
            source_lang: sourceLang ?? "auto",
            target_lang: targetLang,
            trace_id: result.traceId,
            fallback_used: true,
            task_status: "fallback_succeeded",
            no_chat_text_logged: true,
            no_sensitive_value_logged: true
          },
          ip: req.ip,
          userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });
        await writeAudit(prisma, {
          tenantId: u.tenant_id,
          userId: u.sub,
          role: u.role,
          actionType: "TRANSLATION_PROVIDER_FALLBACK_USED",
          resourceType: "translation",
          resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-fallback:" + body.redacted_text.length),
          reasonCode: "TRANSLATION_PROVIDER_FALLBACK_USED",
          metadata: {
            success: true,
            provider,
            fallback_provider: result.fallbackProvider ?? "mock",
            source_lang: sourceLang ?? "auto",
            target_lang: targetLang,
            trace_id: result.traceId,
            retry_count: result.retryCount,
            fallback_used: true,
            no_chat_text_logged: true,
            no_sensitive_value_logged: true
          },
          ip: req.ip,
          userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });
      }
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_RECEIVED_TRANSLATED_METADATA_ONLY",
        resourceType: "translation",
        resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation:" + body.redacted_text.length),
        reasonCode: "RECEIVED_MESSAGE_TRANSLATED",
        metadata: {
          success: true,
          platform: body.platform,
          account_env_id: body.account_env_id ?? null,
          conversation_fingerprint_hash: body.conversation_fingerprint_hash ?? null,
          message_fingerprint_hash: body.message_fingerprint_hash ?? null,
          provider,
          fallback_provider: result.fallbackProvider ?? null,
          source_lang: result.detectedSourceLanguage ?? sourceLang ?? null,
          target_lang: targetLang,
          redacted_char_count: body.redacted_text.length,
          translated_char_count: result.translatedText?.length ?? 0,
          trace_id: result.traceId,
          retry_count: result.retryCount,
          retry_count_limit: retryLimit,
          retry_enabled: retryLimit > 0,
          fallback_used: result.fallbackUsed,
          cache_hit: result.cacheHit,
          cache_miss: !result.cacheHit,
          provider_status: result.providerStatus,
          latency_ms: result.latencyMs,
          safe_payload_confirmed: result.safePayloadConfirmed,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true,
          no_token_logged: true,
          no_password_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      await recordUsageAndAudit({
        provider: result.fallbackUsed ? (result.fallbackProvider ?? "mock") : provider,
        status: "success",
        traceId: result.traceId,
        cacheHit: result.cacheHit,
        safePayloadConfirmed: result.safePayloadConfirmed
      });
      return reply.send({
        ok: true,
        data: {
          translated_text: result.translatedText,
          target_lang: targetLang,
          detected_source_lang: result.detectedSourceLanguage ?? null,
          no_sensitive_original_restored: true,
          retry_count: result.retryCount,
          fallback_used: result.fallbackUsed,
          fallback_provider: result.fallbackProvider ?? null,
          provider_status: result.providerStatus,
          trace_id: result.traceId,
          cache_hit: result.cacheHit,
          latency_ms: result.latencyMs,
          safe_payload_confirmed: result.safePayloadConfirmed,
          low_confidence_language: result.lowConfidenceLanguage
        }
      });
    }

    const errorCode = result.errorCode ?? "UNKNOWN_ERROR";
    const reasonCode = getTranslationFailureReason(errorCode);
    const providerErrorActionType =
      errorCode === "PROVIDER_TIMEOUT"
        ? "TRANSLATION_PROVIDER_TIMEOUT"
        : errorCode === "PROVIDER_RATE_LIMITED"
          ? "TRANSLATION_PROVIDER_RATE_LIMITED"
          : errorCode === "PROVIDER_NETWORK_ERROR"
            ? "TRANSLATION_PROVIDER_NETWORK_ERROR"
            : null;
    if (providerErrorActionType) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: providerErrorActionType,
        resourceType: "translation",
        resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-provider-error:" + body.redacted_text.length),
        reasonCode,
        metadata: {
          success: false,
          provider,
          fallback_provider: result.fallbackProvider ?? null,
          target_lang: targetLang,
          trace_id: result.traceId,
          retry_count: result.retryCount,
          error_code: errorCode,
          error_category: result.errorCategory ?? "unknown",
          task_status: result.fallbackUsed ? "fallback_failed" : "failed",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TRANSLATION_RETRY_FAILED",
      resourceType: "translation",
      resourceIdHash: body.message_fingerprint_hash ?? hashForLookup("translation-failed:" + body.redacted_text.length),
      reasonCode,
      metadata: {
        success: false,
        provider,
        fallback_provider: result.fallbackProvider ?? null,
        source_lang: sourceLang ?? "auto",
        target_lang: targetLang,
        trace_id: result.traceId,
        retry_count: result.retryCount,
        fallback_used: result.fallbackUsed,
        error_code: errorCode,
        error_category: result.errorCategory ?? "unknown",
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_FAILED_METADATA_ONLY",
        resourceType: "translation",
        reasonCode,
        metadata: {
          success: false,
          reason_code: reasonCode,
          platform: body.platform,
          target_lang: targetLang,
          provider,
          trace_id: result.traceId,
          retry_count: result.retryCount,
          error_code: errorCode,
          error_category: result.errorCategory ?? "unknown",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    await recordUsageAndAudit({
      provider,
      status: "failed",
      traceId: result.traceId,
      cacheHit: result.cacheHit,
      safePayloadConfirmed: result.safePayloadConfirmed
    });
    return reply.status(502).send({
      ok: false,
      error: "translation_failed",
      reason_code: reasonCode,
      reqId: req.id,
      data: {
        error_code: errorCode,
        error_safe_message: result.errorSafeMessage,
        retry_count: result.retryCount,
        provider_status: result.providerStatus,
        trace_id: result.traceId,
        fallback_used: result.fallbackUsed,
        safe_payload_confirmed: result.safePayloadConfirmed,
        low_confidence_language: result.lowConfidenceLanguage
      }
    });
  });

  app.post("/translate/cache/invalidate", { preHandler: requireAuth }, async (req, reply) => {
    const parsed = invalidateCacheSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const result = invalidateTranslationCache(parsed.data.conversation_fingerprint_hash);
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TRANSLATION_CACHE_INVALIDATED",
      resourceType: "translation_cache",
      reasonCode: "CURRENT_CONVERSATION_CACHE_INVALIDATED",
      metadata: {
        success: true,
        conversation_fingerprint_hash: parsed.data.conversation_fingerprint_hash,
        processed_count: result.cleared,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: { cleared: result.cleared, remaining: result.remaining, no_raw_text_stored: true } });
  });

  app.post("/translate/cache/clear", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    if (u.role !== "Admin") {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "PERMISSION_DENIED",
        resourceType: "translation_cache",
        reasonCode: "TRANSLATION_CACHE_CLEAR_ALL_DENIED",
        metadata: { success: false, reason_code: "TRANSLATION_CACHE_CLEAR_ALL_DENIED", no_chat_text_logged: true, no_sensitive_value_logged: true },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
    const result = invalidateTranslationCache();
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TRANSLATION_CACHE_CLEARED",
      resourceType: "translation_cache",
      reasonCode: "ALL_TRANSLATION_CACHE_CLEARED",
      metadata: {
        success: true,
        processed_count: result.cleared,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: { cleared: result.cleared, remaining: result.remaining, no_raw_text_stored: true } });
  });

  app.get("/translate/cache/status", { preHandler: requireAuth }, async (_req, reply) => {
    return reply.send({ ok: true, data: translationCacheStats() });
  });
}
