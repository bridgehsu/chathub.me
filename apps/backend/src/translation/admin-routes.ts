import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { hashForLookup } from "../crypto/encryption.js";
import { writeAudit } from "../audit/write.js";
import { containsForbiddenTranslationField } from "./sanitize.js";
import {
  getEffectiveTranslationSetting,
  getTranslationQuotaState,
  saveTranslationSetting,
  summarizeTranslationUsage,
  translationSettingDto,
  TRANSLATION_PROVIDERS
} from "./admin.js";

const providerSchema = z.enum(TRANSLATION_PROVIDERS);
const patchSettingsSchema = z.object({
  provider: providerSchema.optional(),
  enabled: z.boolean().optional(),
  default_source_lang: z.string().min(2).max(16).optional(),
  default_target_lang: z.string().min(2).max(16).optional(),
  fallback_provider: z.enum(["mock", "none"]).optional(),
  fallback_enabled: z.boolean().optional(),
  timeout_ms: z.number().int().min(1000).max(30000).optional(),
  retry_limit: z.number().int().min(0).max(2).optional(),
  rate_limit_per_minute: z.number().int().min(1).max(10000).optional(),
  daily_quota_chars: z.number().int().min(0).max(1_000_000_000).optional(),
  monthly_quota_chars: z.number().int().min(0).max(1_000_000_000).optional(),
  alert_threshold_percent: z.number().int().min(1).max(100).optional(),
  media_ocr_enabled: z.boolean().optional(),
  media_ocr_provider: z.enum(["none", "google_vision", "openai_vision"]).optional(),
  media_speech_enabled: z.boolean().optional(),
  media_speech_provider: z.enum(["none", "google_speech", "openai_audio"]).optional()
}).strict();

const safeHashSchema = z.string().min(8).max(256).regex(/^(?:[A-Za-z0-9_-]*hash[A-Za-z0-9_-]*|[a-f0-9]{16,128})$/i);

const mediaPreflightSchema = z.object({
  kind: z.enum(["image", "audio"]),
  media_fingerprint_hash: safeHashSchema,
  target_lang: z.string().min(2).max(16).default("zh-cn"),
  source_lang: z.string().min(2).max(16).optional(),
  platform: z.string().min(1).max(64).default("whatsapp"),
  account_env_id: z.string().min(1).max(128).optional(),
  conversation_fingerprint_hash: safeHashSchema.optional(),
  message_fingerprint_hash: safeHashSchema.optional()
}).strict();

const usageQuerySchema = z.object({
  provider: z.string().optional(),
  role: z.string().optional(),
  user_id: z.string().optional(),
  status: z.string().optional(),
  direction: z.string().optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50)
});

const statsQuerySchema = z.object({
  provider: z.string().optional(),
  user_id: z.string().optional(),
  role: z.string().optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional()
});

function safeDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

async function writePermissionDenied(req: FastifyRequest, reasonCode: string, resourceType: string, resourceId?: string) {
  const prisma = getPrisma();
  const u = req.user!;
  await writeAudit(prisma, {
    tenantId: u.tenant_id,
    userId: u.sub,
    role: u.role,
    actionType: "PERMISSION_DENIED",
    resourceType,
    resourceId: resourceId ?? resourceType,
    reasonCode,
    metadata: {
      success: false,
      reason_code: reasonCode,
      no_chat_text_logged: true,
      no_sensitive_value_logged: true
    },
    ip: req.ip,
    userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
  });
}

export async function translationAdminRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/translation/settings", { preHandler: [requireAuth, requirePermission("SETTINGS_READ")] }, async (req, reply) => {
    const u = req.user!;
    const setting = await getEffectiveTranslationSetting(prisma, u.tenant_id);
    const quota = await getTranslationQuotaState(prisma, setting, 0);
    return reply.send({ ok: true, data: translationSettingDto({ setting, quota, role: u.role }) });
  });

  app.patch("/translation/settings", { preHandler: [requireAuth, requirePermission("SETTINGS_UPDATE")] }, async (req, reply) => {
    if (containsForbiddenTranslationField(req.body)) {
      const u = req.user!;
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "AUDIT_METADATA_REJECTED",
        resourceType: "translation_setting",
        reasonCode: "PROVIDER_SECRET_REJECTED",
        metadata: { success: false, reason_code: "PROVIDER_SECRET_REJECTED", rejected_count: 1, no_chat_text_logged: true, no_sensitive_value_logged: true, no_token_logged: true },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(400).send({ ok: false, error: "provider_secret_rejected", reqId: req.id });
    }
    const parsed = patchSettingsSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const before = await getEffectiveTranslationSetting(prisma, u.tenant_id);
    const setting = await saveTranslationSetting(prisma, u.tenant_id, u.sub, parsed.data);
    const quota = await getTranslationQuotaState(prisma, setting, 0);
    const providerChanged = before.provider !== setting.provider;
    const actionType = providerChanged
      ? "TRANSLATION_PROVIDER_CHANGED"
      : setting.enabled
        ? "TRANSLATION_PROVIDER_ENABLED"
        : "TRANSLATION_PROVIDER_DISABLED";
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TRANSLATION_SETTINGS_UPDATED",
      resourceType: "translation_setting",
      resourceIdHash: hashForLookup(setting.provider),
      reasonCode: "TRANSLATION_SETTINGS_UPDATED",
      metadata: {
        success: true,
        provider: setting.provider,
        fallback_provider: setting.fallbackProvider,
        source_lang: setting.defaultSourceLang,
        target_lang: setting.defaultTargetLang,
        threshold_percent: setting.alertThresholdPercent,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_token_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType,
      resourceType: "translation_setting",
      resourceIdHash: hashForLookup(setting.provider),
      reasonCode: actionType,
      metadata: {
        success: true,
        provider: setting.provider,
        fallback_provider: setting.fallbackProvider,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_token_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    if (parsed.data.media_ocr_enabled !== undefined || parsed.data.media_ocr_provider !== undefined) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_MEDIA_OCR_CONFIG_UPDATED",
        resourceType: "translation_setting",
        resourceIdHash: hashForLookup(setting.provider),
        reasonCode: "TRANSLATION_MEDIA_OCR_CONFIG_UPDATED",
        metadata: {
          success: true,
          provider: setting.provider,
          ocr_provider: setting.mediaOcrProvider,
          configured: setting.mediaOcrEnabled && setting.mediaOcrProvider !== "none",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true,
          no_media_payload_uploaded: true,
          no_screenshot_uploaded: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    }
    if (parsed.data.media_speech_enabled !== undefined || parsed.data.media_speech_provider !== undefined) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_MEDIA_SPEECH_CONFIG_UPDATED",
        resourceType: "translation_setting",
        resourceIdHash: hashForLookup(setting.provider),
        reasonCode: "TRANSLATION_MEDIA_SPEECH_CONFIG_UPDATED",
        metadata: {
          success: true,
          provider: setting.provider,
          speech_provider: setting.mediaSpeechProvider,
          configured: setting.mediaSpeechEnabled && setting.mediaSpeechProvider !== "none",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true,
          no_media_payload_uploaded: true,
          no_screenshot_uploaded: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    }
    return reply.send({ ok: true, data: translationSettingDto({ setting, quota, role: u.role }) });
  });

  app.post("/translation/media/preflight", { preHandler: requireAuth }, async (req, reply) => {
    if (containsForbiddenTranslationField(req.body)) {
      const u = req.user!;
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "TRANSLATION_PAYLOAD_REJECTED_UNSAFE",
        resourceType: "translation_media",
        reasonCode: "MEDIA_PAYLOAD_REJECTED",
        metadata: {
          success: false,
          reason_code: "MEDIA_PAYLOAD_REJECTED",
          rejected_count: 1,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true,
          no_media_payload_uploaded: true,
          no_screenshot_uploaded: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(400).send({ ok: false, error: "media_payload_rejected", reqId: req.id });
    }
    const parsed = mediaPreflightSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    const setting = await getEffectiveTranslationSetting(prisma, u.tenant_id);
    const provider = q.kind === "image" ? setting.mediaOcrProvider : setting.mediaSpeechProvider;
    const configured = q.kind === "image"
      ? setting.mediaOcrEnabled && setting.mediaOcrProvider !== "none"
      : setting.mediaSpeechEnabled && setting.mediaSpeechProvider !== "none";
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TRANSLATION_MEDIA_PREFLIGHT_REQUESTED",
      resourceType: "translation_media",
      resourceIdHash: hashForLookup(q.media_fingerprint_hash),
      reasonCode: configured ? "MEDIA_PROVIDER_CONFIGURED" : "MEDIA_PROVIDER_NOT_CONFIGURED",
      metadata: {
        success: true,
        media_kind: q.kind,
        media_fingerprint_hash: q.media_fingerprint_hash,
        message_fingerprint_hash: q.message_fingerprint_hash,
        conversation_fingerprint_hash: q.conversation_fingerprint_hash,
        provider: setting.provider,
        ocr_provider: q.kind === "image" ? provider : undefined,
        speech_provider: q.kind === "audio" ? provider : undefined,
        source_lang: q.source_lang,
        target_lang: q.target_lang,
        platform: q.platform,
        account_env_id: q.account_env_id,
        configured,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_media_payload_uploaded: true,
        no_screenshot_uploaded: true,
        no_dom_html_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({
      ok: true,
      data: {
        kind: q.kind,
        configured,
        provider,
        next_action: configured ? "local_media_extraction_required" : "provider_not_configured",
        no_media_payload_uploaded: true,
        no_chat_text_logged: true,
        no_dom_html_logged: true
      }
    });
  });

  app.get("/translation/usage", { preHandler: requireAuth }, async (req, reply) => {
    const parsed = usageQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    if (u.role === "Agent" && q.user_id && q.user_id !== u.sub) {
      await writePermissionDenied(req, "TRANSLATION_USAGE_OTHER_USER_DENIED", "translation_usage", q.user_id);
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
    const createdAt: { gte?: Date; lte?: Date } = {};
    const from = safeDate(q.date_from);
    const to = safeDate(q.date_to);
    if (from) createdAt.gte = from;
    if (to) createdAt.lte = to;
    const where = {
      tenantId: u.tenant_id,
      ...(u.role === "Agent" ? { userId: u.sub } : {}),
      ...(q.user_id && u.role !== "Agent" ? { userId: q.user_id } : {}),
      ...(q.role && u.role !== "Agent" ? { role: q.role } : {}),
      ...(q.provider ? { provider: q.provider } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.direction ? { direction: q.direction } : {}),
      ...(Object.keys(createdAt).length ? { createdAt } : {})
    };
    const [rows, total] = await Promise.all([
      prisma.translationUsage.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size
      }),
      prisma.translationUsage.count({ where })
    ]);
    return reply.send({
      ok: true,
      data: rows.map((row) => ({
        id: row.id,
        created_at: row.createdAt,
        user_id: row.userId,
        role: row.role,
        platform: row.platform,
        account_env_id: row.accountEnvId,
        provider: row.provider,
        direction: row.direction,
        source_lang: row.sourceLang,
        target_lang: row.targetLang,
        char_count: row.charCount,
        request_count: row.requestCount,
        cache_hit: row.cacheHit,
        safe_payload_confirmed: row.safePayloadConfirmed,
        status: row.status,
        trace_id_hash: row.traceIdHash,
        message_fingerprint_hash: row.messageFingerprintHash,
        conversation_fingerprint_hash: row.conversationFingerprintHash
      })),
      pagination: { page: q.page, page_size: q.page_size, returned: rows.length, filtered_total: total }
    });
  });

  app.get("/translation/stats", { preHandler: requireAuth }, async (req, reply) => {
    const parsed = statsQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    if (u.role === "Agent" && q.user_id && q.user_id !== u.sub) {
      await writePermissionDenied(req, "TRANSLATION_STATS_OTHER_USER_DENIED", "translation_usage", q.user_id);
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
    const summary = await summarizeTranslationUsage(prisma, {
      tenantId: u.tenant_id,
      userId: u.role === "Agent" ? u.sub : q.user_id,
      role: u.role === "Agent" ? undefined : q.role,
      provider: q.provider,
      dateFrom: safeDate(q.date_from),
      dateTo: safeDate(q.date_to)
    });
    return reply.send({
      ok: true,
      data: {
        ...summary,
        scope: u.role === "Agent" ? "self" : "tenant",
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      }
    });
  });

  app.get("/translation/quota-alerts", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    if (u.role === "Agent") {
      await writePermissionDenied(req, "TRANSLATION_QUOTA_ALERTS_DENIED", "translation_quota_alert");
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
    const rows = await prisma.translationQuotaAlert.findMany({
      where: { tenantId: u.tenant_id },
      orderBy: { createdAt: "desc" },
      take: 100
    });
    return reply.send({
      ok: true,
      data: rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        quota_type: row.quotaType,
        threshold_percent: row.thresholdPercent,
        used_chars: row.usedChars,
        quota_chars: row.quotaChars,
        status: row.status,
        created_at: row.createdAt,
        acknowledged_by: row.acknowledgedBy,
        acknowledged_at: row.acknowledgedAt
      }))
    });
  });

  app.post("/translation/quota-alerts/:id/ack", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const id = (req.params as { id?: string }).id ?? "";
    if (u.role !== "Admin") {
      await writePermissionDenied(req, "TRANSLATION_QUOTA_ALERT_ACK_DENIED", "translation_quota_alert", id);
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }
    const row = await prisma.translationQuotaAlert.findFirst({ where: { id, tenantId: u.tenant_id } });
    if (!row) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const updated = await prisma.translationQuotaAlert.update({
      where: { id },
      data: { status: "acked", acknowledgedBy: u.sub, acknowledgedAt: new Date() }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "TRANSLATION_QUOTA_ALERT_ACKED",
      resourceType: "translation_quota_alert",
      resourceIdHash: hashForLookup(id),
      reasonCode: "TRANSLATION_QUOTA_ALERT_ACKED",
      metadata: {
        success: true,
        provider: updated.provider,
        quota_type: updated.quotaType,
        threshold_percent: updated.thresholdPercent,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: { id: updated.id, status: updated.status, acknowledged_at: updated.acknowledgedAt } });
  });
}
