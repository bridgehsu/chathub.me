import type { PrismaClient } from "@prisma/client";
import { encryptJson, hashForLookup } from "./utils/encryption.js";
import { textLooksLikeBip39Mnemonic } from "../dlp/bip39-english.js";

export const AUDIT_ACTION_TYPES = [
  "AUTH_LOGIN",
  "AUTH_LOGIN_FAILED",
  "AUTH_REFRESH",
  "AUTH_LOGOUT",
  "USER_CREATE",
  "USER_UPDATE",
  "USER_DISABLE",
  "USER_ENABLE",
  "PERMISSION_UPDATE",
  "PERMISSION_DENIED",
  "SENSITIVE_VIEW_ATTEMPT",
  "SENSITIVE_VIEW_ALLOWED",
  "SENSITIVE_VIEW_DENIED",
  "BUBBLE_REPLACEMENT_ENABLED",
  "BUBBLE_REPLACEMENT_DISABLED",
  "BUBBLE_REPLACEMENT_RESTORE",
  "BUBBLE_REPLACEMENT_RESCAN",
  "VISIBLE_REDACTION_ENABLED",
  "VISIBLE_REDACTION_DISABLED",
  "VISIBLE_REDACTION_RESTORE",
  "VISIBLE_REDACTION_AUTO_APPLIED",
  "SEND_GUARD_BLOCKED",
  "SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER",
  "SEND_GUARD_BLOCKED_NO_SEND",
  "SEND_GUARD_POST_SEND_LEAK_DETECTED",
  "SEND_GUARD_COPY_BLOCKED",
  "SEND_GUARD_PASTE_WARNED",
  "RECENT_MESSAGE_DLP_LOCKED",
  "RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED",
  "RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED",
  "RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED",
  "RECENT_MESSAGE_DLP_UNLOCK_REQUESTED",
  "RECENT_MESSAGE_DLP_UNLOCKED",
  "DLP_LEVEL_1_CHAT_LOCKED",
  "DLP_LEVEL_2_REPLACED",
  "DLP_LEVEL_3_ALERT_ONLY",
  "DLP_POLICY_CREATED",
  "DLP_POLICY_UPDATED",
  "DLP_POLICY_ENABLED",
  "DLP_POLICY_DISABLED",
  "DLP_ALERT_ACKED",
  "AI_SUGGESTION_GENERATED_METADATA_ONLY",
  "AI_CONTENT_INSERTED_METADATA_ONLY",
  "AI_CONTENT_SENT_METADATA_ONLY",
  "SYSTEM_SETTING_UPDATED",
  "TRANSLATION_PROVIDER_CONFIG_UPDATED",
  "AI_PROVIDER_CONFIG_UPDATED",
  "MULTI_AGENT_CONFIG_UPDATED",
  "TRANSLATION_RECEIVED_TRANSLATED_METADATA_ONLY",
  "TRANSLATION_INPUT_REJECTED_METADATA_ONLY",
  "TRANSLATION_FAILED_METADATA_ONLY",
  "TRANSLATION_RETRY_REQUESTED",
  "TRANSLATION_RETRY_COMPLETED",
  "TRANSLATION_RETRY_FAILED",
  "TRANSLATION_BATCH_RETRY_REQUESTED",
  "TRANSLATION_QUEUE_CANCELLED",
  "TRANSLATION_PROVIDER_FALLBACK_USED",
  "TRANSLATION_FALLBACK_USED",
  "TRANSLATION_FALLBACK_FAILED",
  "TRANSLATION_PROVIDER_TIMEOUT",
  "TRANSLATION_PROVIDER_QUOTA_EXCEEDED",
  "TRANSLATION_PROVIDER_NETWORK_ERROR",
  "TRANSLATION_ERROR_STATE_RENDERED",
  "TRANSLATION_VISIBLE_RETRANSLATE_REQUESTED",
  "TRANSLATION_VISIBLE_RETRANSLATE_COMPLETED",
  "TRANSLATION_CACHE_INVALIDATED",
  "TRANSLATION_CACHE_CLEARED",
  "TRANSLATION_FAILURE_SHOWN",
  "TRANSLATION_LANGUAGE_LOW_CONFIDENCE",
  "TRANSLATION_PAYLOAD_REJECTED_UNSAFE",
  "TRANSLATION_SETTINGS_UPDATED",
  "TRANSLATION_PROVIDER_ENABLED",
  "TRANSLATION_PROVIDER_DISABLED",
  "TRANSLATION_PROVIDER_CHANGED",
  "TRANSLATION_USAGE_RECORDED",
  "TRANSLATION_QUOTA_THRESHOLD_REACHED",
  "TRANSLATION_QUOTA_EXCEEDED",
  "TRANSLATION_QUOTA_ALERT_ACKED",
  "TRANSLATION_PROVIDER_RATE_LIMITED",
  "TRANSLATION_PROVIDER_FALLBACK_BY_POLICY",
  "TRANSLATION_MEDIA_PREFLIGHT_REQUESTED",
  "TRANSLATION_MEDIA_OCR_CONFIG_UPDATED",
  "TRANSLATION_MEDIA_SPEECH_CONFIG_UPDATED",
  "SECURITY_AUDIT_REJECTED",
  "AUDIT_METADATA_REJECTED",
  // M4.8 Desktop 客户端登录/权限/后端可用性事件（metadata-only）。
  "DESKTOP_LOGIN_SUCCESS",
  "DESKTOP_LOGIN_FAILED",
  "DESKTOP_LOGOUT",
  "DESKTOP_AUTH_REFRESH",
  "DESKTOP_PERMISSION_DENIED",
  "DESKTOP_BACKEND_UNAVAILABLE",
  "DESKTOP_ROLE_LOADED",
  "DLP_CLIENT_POLICY_LOADED",
  "DLP_CLIENT_POLICY_REFRESH_FAILED",
  // Existing internal aliases kept for backward compatibility with M4.5/M3 routes.
  "DLP_POLICY_CREATE",
  "DLP_POLICY_UPDATE",
  "DLP_POLICY_ENABLE",
  "DLP_POLICY_DISABLE",
  "DLP_POLICY_DELETE",
  "DLP_ALERT_ACK",
  "DLP_NOTIFY_SETTINGS_UPDATE",
  "DLP_MODEL_REVIEW_SETTINGS_UPDATE",
  "DLP_MODEL_REVIEW",
  "DLP_MODEL_REVIEW_TEST",
  // MVP5.6 翻译质量 / 术语表 / 保护词 / 黑名单词
  "TRANSLATION_GLOSSARY_CREATED",
  "TRANSLATION_GLOSSARY_UPDATED",
  "TRANSLATION_GLOSSARY_DISABLED",
  "TRANSLATION_GLOSSARY_DELETED",
  "TRANSLATION_PROTECTED_TERM_CREATED",
  "TRANSLATION_PROTECTED_TERM_UPDATED",
  "TRANSLATION_PROTECTED_TERM_DISABLED",
  "TRANSLATION_PROTECTED_TERM_DELETED",
  "TRANSLATION_BLOCKED_TERM_CREATED",
  "TRANSLATION_BLOCKED_TERM_UPDATED",
  "TRANSLATION_BLOCKED_TERM_DISABLED",
  "TRANSLATION_BLOCKED_TERM_DELETED",
  "TRANSLATION_QUALITY_EVALUATED",
  "TRANSLATION_LOW_QUALITY_DETECTED",
  "TRANSLATION_BLOCKED_TERM_DETECTED",
  "TRANSLATION_PROTECTED_TERM_MISSING",
  "TRANSLATION_GLOSSARY_APPLIED",
  // TTS 文字转语音
  "TTS_GENERATE_SUCCESS",
  "TTS_GENERATE_FAILED",
  "TTS_AUDIO_SENT",
  "TTS_AUDIO_ATTACH",
  "TTS_SEND_FAILED",
  "MATERIAL_IMAGE_SENT",
  "MATERIAL_IMAGE_ATTACH",
  "MATERIAL_VIDEO_SENT",
  "MATERIAL_VIDEO_ATTACH",
  "MATERIAL_FILE_SENT",
  "MATERIAL_FILE_ATTACH",
  "MATERIAL_TEXT_SENT",
  "MATERIAL_TEXT_ATTACH",
  "TTS_API_KEY_CREATED",
  // MVP15 内部 IM（会话生命周期，metadata-only，不记消息正文）
  "IM_CONVERSATION_CREATED",
  "IM_CONVERSATION_RENAMED",
  "IM_CONVERSATION_DISSOLVED",
  "IM_OWNERSHIP_TRANSFERRED",
  "IM_MEMBER_ADDED",
  "IM_MEMBER_REMOVED",
  "IM_MEMBER_ROLE_CHANGED",
  // MVP10 客服顺序分配 · 来源追踪
  "ASSIGNMENT_RULE_UPDATED",
  "ASSIGNMENT_ASSIGNED",
  "ASSIGNMENT_REASSIGNED",
  "CUSTOMER_INTAKE_RECEIVED",
  "CUSTOMER_IDENTITY_VIEWED",
  "CUSTOMER_PROFILE_CREATED",
  "CUSTOMER_PROFILE_UPDATED",
  "CUSTOMER_PROFILE_VIEWED",
  // MVP11/18 版本发布 · 强制更新
  "RELEASE_PUBLISHED",
  "RELEASE_ROLLED_BACK",
  "RELEASE_DELETED",
  "RELEASE_ARTIFACT_UPLOADED",
  "RELEASE_ARTIFACT_DELETED",
  // MVP7 客户留痕 · 聊天归档
  "ARCHIVE_MESSAGE_INGESTED",
  "ARCHIVE_MESSAGE_OPERATION",
  "ARCHIVE_MESSAGE_VIEWED",
  "ARCHIVE_EXPORTED",
  "ARCHIVE_RETENTION_UPDATED",
  // MVP9 群聊创建/解散留痕
  "ARCHIVE_GROUP_UPSERTED",
  "ARCHIVE_GROUP_DISSOLVED",
  "ARCHIVE_GROUP_VIEWED",
  // MVP8 管理员接管
  "DEVICE_BOUND",
  "DEVICE_REVOKED",
  "TAKEOVER_STARTED",
  "TAKEOVER_STOPPED"
  ,"MONITOR_COMMAND_CREATED"
  ,"MONITOR_DEVICE_DELETED"
  ,"MONITOR_APP_CONTROL_CREATED"
  ,"MONITOR_APP_CONTROL_UPDATED"
  ,"MONITOR_APP_CONTROL_DELETED"
  ,"SESSION_ENV_FINGERPRINT_CREATED"
  ,"SESSION_ENV_FINGERPRINT_UPDATED"
  ,"SESSION_ENV_FINGERPRINT_APPLIED"
] as const;

export type AuditActionType = (typeof AUDIT_ACTION_TYPES)[number];

const ACTION_TYPE_SET = new Set<string>(AUDIT_ACTION_TYPES);

const ALLOWED_META_KEYS = new Set([
  "success",
  "status",
  "reason_code",
  "user_id",
  "role",
  "tenant_id",
  "username_hash",
  "timestamp",
  "platform",
  "sessions_revoked",
  "single_session",
  "force_logout",
  "account_env_id",
  "conversation_fingerprint_hash",
  "conversation_fingerprint_hash_count",
  "message_fingerprint_hash",
  "message_fingerprint_hash_count",
  "message_fingerprint_hashes",
  "media_kind",
  "media_fingerprint_hash",
  "configured",
  "ocr_provider",
  "speech_provider",
  "processed_count",
  "restored_count",
  "rejected_count",
  "counts",
  "sensitive_counts",
  "sensitive_types",
  "rule_ids",
  "policy_rule_ids",
  "action",
  "action_taken",
  "policy_action",
  "severity",
  "level",
  "risk_hash",
  "dedup_key",
  "locked",
  "digit_unit_count",
  "message_count_involved",
  "recent_window_size",
  "replacement_payload_type",
  "replacement_payload_hash",
  "sent_to_platform",
  "sent_payload_safe",
  "original_sent_to_platform",
  "no_chat_text_logged",
  "no_sensitive_value_logged",
  "no_token_logged",
  "no_password_logged",
  "no_dom_html_logged",
  "no_full_whatsapp_screenshots",
  "no_media_payload_uploaded",
  "no_screenshot_uploaded",
  "no_send_action_confirmed",
  "no_overlay_detected",
  "evidence_scope",
  "backend_synced",
  "backend_online",
  "queued",
  "local_queue_total",
  "drained_now",
  "buffered_event_count",
  "placeholder_payload",
  "policy_levels",
  "policy_counts",
  "audit_failure_does_not_disable_dlp",
  "audit_failure_does_not_allow_sensitive_send",
  "source_lang",
  "target_lang",
  "redacted_char_count",
  "translated_char_count",
  "char_count",
  "request_count",
  "direction",
  "quota_type",
  "quota_used_percent",
  "threshold_percent",
  "trace_id_hash",
  "settings_keys",
  "updated_setting_count",
  "translation_provider",
  "translation_engine",
  "translation_model",
  "model_version",
  "provider",
  "fallback_provider",
  "trace_id",
  "retry_count",
  "retry_count_limit",
  "retry_enabled",
  "fallback_used",
  "cache_hit",
  "cache_miss",
  "cache_enabled",
  "cache_hit_count",
  "cache_miss_count",
  "failure_count",
  "fallback_count",
  "error_code",
  "error_category",
  "success_count",
  "failed_count",
  "skipped_count",
  "low_confidence_bucket",
  "provider_status",
  "latency_ms",
  "safe_payload_confirmed",
  "task_status",
  "active_provider",
  "agent_count",
  "multi_agent_enabled",
  "provider_count",
  "configured_count",
  "encrypted_at_rest",
  // MVP5.6
  "term_hash",
  "term_category",
  "score",
  "quality_flags",
  "blocked_term_id",
  "protected_term_id",
  "glossary_term_id",
  "match_type",
  "severity",
  "no_text_logged",
  "enabled",
  "glossary_count",
  "protected_count",
  "blocked_count",
  "low_quality_count",
  "avg_score",
  "blocked_term_hits",
  // TTS
  "template_id",
  "duration",
  "file_size",
  // Session env fingerprint (摘要，不含完整 UA)
  "os",
  "bluetooth",
  "webrtc",
  "config_digest",
  "ua_len",
  "ua_hash"
]);

const SUMMARY_KEYS = new Set([
  "success",
  "status",
  "reason_code",
  "user_id",
  "role",
  "tenant_id",
  "platform",
  "account_env_id",
  "conversation_fingerprint_hash",
  "message_fingerprint_hash",
  "message_fingerprint_hash_count",
  "media_kind",
  "media_fingerprint_hash",
  "configured",
  "ocr_provider",
  "speech_provider",
  "processed_count",
  "restored_count",
  "rejected_count",
  "counts",
  "sensitive_counts",
  "sensitive_types",
  "rule_ids",
  "policy_rule_ids",
  "action",
  "action_taken",
  "policy_action",
  "severity",
  "level",
  "locked",
  "digit_unit_count",
  "message_count_involved",
  "recent_window_size",
  "no_chat_text_logged",
  "no_sensitive_value_logged",
  "no_token_logged",
  "no_password_logged",
  "no_dom_html_logged",
  "no_full_whatsapp_screenshots",
  "no_media_payload_uploaded",
  "no_screenshot_uploaded",
  "backend_online",
  "local_queue_total",
  "drained_now",
  "buffered_event_count",
  "audit_failure_does_not_disable_dlp",
  "audit_failure_does_not_allow_sensitive_send",
  "source_lang",
  "target_lang",
  "redacted_char_count",
  "translated_char_count",
  "char_count",
  "request_count",
  "direction",
  "quota_type",
  "quota_used_percent",
  "threshold_percent",
  "trace_id_hash",
  "settings_keys",
  "updated_setting_count",
  "translation_provider",
  "translation_engine",
  "translation_model",
  "model_version",
  "provider",
  "fallback_provider",
  "trace_id",
  "retry_count",
  "retry_count_limit",
  "retry_enabled",
  "fallback_used",
  "cache_hit",
  "cache_miss",
  "cache_enabled",
  "cache_hit_count",
  "cache_miss_count",
  "failure_count",
  "fallback_count",
  "error_code",
  "error_category",
  "success_count",
  "failed_count",
  "skipped_count",
  "low_confidence_bucket",
  "provider_status",
  "latency_ms",
  "safe_payload_confirmed",
  "task_status",
  "active_provider",
  "agent_count",
  "multi_agent_enabled",
  "provider_count",
  "configured_count",
  "encrypted_at_rest",
  // MVP5.6
  "term_hash",
  "term_category",
  "score",
  "quality_flags",
  "match_type",
  "severity",
  "no_text_logged",
  "enabled",
  "glossary_count",
  "protected_count",
  "blocked_count",
  "low_quality_count",
  "avg_score",
  "blocked_term_hits"
]);

const FORBIDDEN_META_KEYS = [
  "message_text",
  "raw_text",
  "original_text",
  "phone",
  "email",
  "bank_card",
  "crypto_address",
  "mnemonic",
  "dom_html",
  "screenshot",
  "contact_name",
  "media_payload",
  "media_base64",
  "audio_bytes",
  "image_bytes",
  "file_bytes",
  "password",
  "token",
  "secret",
  "master_key"
];

const HASH_KEY_RE = /(^|_)(hash|hashes)$/;
const SAFE_ID_KEY_RE = /(^|_)(id|ids)$/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const ETH_RE = /0x[a-fA-F0-9]{40}/;
const BTC_RE = /\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}\b/;
const TRON_RE = /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/;
const BANK_CARD_RE = /(?:\d[ -]?){13,19}/;
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/;
const COUNT_OBJECT_KEYS = new Set(["counts", "sensitive_counts", "policy_counts"]);
const SAFE_PROOF_KEYS = new Set([
  "no_chat_text_logged",
  "no_sensitive_value_logged",
  "no_token_logged",
  "no_password_logged",
  "no_dom_html_logged",
  "no_full_whatsapp_screenshots",
  "no_media_payload_uploaded",
  "no_screenshot_uploaded"
]);

export interface SanitizedAuditMetadata {
  ok: true;
  clean: Record<string, unknown>;
  summary: Record<string, unknown>;
}

export interface RejectedAuditMetadata {
  ok: false;
  reasonCode: string;
  rejectedKey?: string;
  sensitiveType?: string;
  clean: Record<string, unknown>;
  summary: Record<string, unknown>;
}

export type AuditMetadataResult = SanitizedAuditMetadata | RejectedAuditMetadata;

export interface SanitizeAuditMetadataOptions {
  rejectUnknownKeys?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isForbiddenKey(key: string): boolean {
  const normalized = key.toLowerCase();
  if (SAFE_PROOF_KEYS.has(normalized)) return false;
  return FORBIDDEN_META_KEYS.some((forbidden) => normalized === forbidden || normalized.includes(forbidden));
}

function isSafeHashStringKey(key: string): boolean {
  return HASH_KEY_RE.test(key) || key.endsWith("_fingerprint_hash") || key === "dedup_key" || key === "risk_hash";
}

function isSafeIdentifierKey(key: string): boolean {
  return SAFE_ID_KEY_RE.test(key) || key === "account_env_id";
}

function detectSensitiveString(value: string, key: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isSafeHashStringKey(key)) return null;
  if (isSafeIdentifierKey(key) && /^[A-Za-z0-9:_-]{1,128}$/.test(trimmed)) return null;
  if (key === "timestamp" && /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) return null;
  if (EMAIL_RE.test(trimmed)) return "EMAIL";
  if (ETH_RE.test(trimmed) || BTC_RE.test(trimmed) || TRON_RE.test(trimmed)) return "CRYPTO_ADDRESS";
  if (textLooksLikeBip39Mnemonic(trimmed)) return "MNEMONIC";
  const cardish = trimmed.match(BANK_CARD_RE)?.[0] ?? "";
  const cardDigits = cardish.replace(/\D/g, "");
  if (cardDigits.length >= 13 && cardDigits.length <= 19) return "BANK_CARD";
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 10 && PHONE_RE.test(trimmed)) return "PHONE";
  return null;
}

function makeReject(reasonCode: string, rejectedKey?: string, sensitiveType?: string): RejectedAuditMetadata {
  const clean = {
    success: false,
    reason_code: reasonCode,
    rejected_count: 1,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
  return { ok: false, reasonCode, rejectedKey, sensitiveType, clean, summary: clean };
}

function sanitizeValue(key: string, value: unknown, options: Required<SanitizeAuditMetadataOptions>): AuditMetadataResult {
  if (isForbiddenKey(key)) return makeReject("FORBIDDEN_METADATA_KEY", key);
  if (!ALLOWED_META_KEYS.has(key)) {
    return options.rejectUnknownKeys ? makeReject("UNAPPROVED_METADATA_KEY", key) : { ok: true, clean: {}, summary: {} };
  }
  if (typeof value === "string") {
    const sensitive = detectSensitiveString(value, key);
    if (sensitive) return makeReject("SENSITIVE_METADATA_VALUE", key, sensitive);
    return { ok: true, clean: { [key]: value }, summary: SUMMARY_KEYS.has(key) ? { [key]: value } : {} };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return makeReject("INVALID_METADATA_VALUE", key);
    return { ok: true, clean: { [key]: value }, summary: SUMMARY_KEYS.has(key) ? { [key]: value } : {} };
  }
  if (typeof value === "boolean" || value === null) {
    return { ok: true, clean: { [key]: value }, summary: SUMMARY_KEYS.has(key) ? { [key]: value } : {} };
  }
  if (Array.isArray(value)) {
    const cleanArray: unknown[] = [];
    for (const item of value) {
      if (["string", "number", "boolean"].includes(typeof item) || item === null) {
        if (typeof item === "string") {
          const sensitive = detectSensitiveString(item, key);
          if (sensitive) return makeReject("SENSITIVE_METADATA_VALUE", key, sensitive);
        }
        cleanArray.push(item);
        continue;
      }
      return makeReject("INVALID_METADATA_VALUE", key);
    }
    return { ok: true, clean: { [key]: cleanArray }, summary: SUMMARY_KEYS.has(key) ? { [key]: cleanArray } : {} };
  }
  if (isPlainObject(value)) {
    const cleanObject: Record<string, unknown> = {};
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
      if (!COUNT_OBJECT_KEYS.has(key) && isForbiddenKey(nestedKey)) return makeReject("FORBIDDEN_METADATA_KEY", `${key}.${nestedKey}`);
      if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(nestedKey)) return makeReject("INVALID_METADATA_KEY", `${key}.${nestedKey}`);
      if (!["string", "number", "boolean"].includes(typeof nestedValue) && nestedValue !== null) return makeReject("INVALID_METADATA_VALUE", `${key}.${nestedKey}`);
      if (typeof nestedValue === "string") {
        const sensitive = detectSensitiveString(nestedValue, nestedKey);
        if (sensitive) return makeReject("SENSITIVE_METADATA_VALUE", `${key}.${nestedKey}`, sensitive);
      }
      cleanObject[nestedKey] = nestedValue;
    }
    return { ok: true, clean: { [key]: cleanObject }, summary: SUMMARY_KEYS.has(key) ? { [key]: cleanObject } : {} };
  }
  return makeReject("INVALID_METADATA_VALUE", key);
}

export function sanitizeAuditMetadata(metadata: unknown, options: SanitizeAuditMetadataOptions = {}): AuditMetadataResult {
  const fullOptions: Required<SanitizeAuditMetadataOptions> = { rejectUnknownKeys: options.rejectUnknownKeys ?? true };
  if (metadata === undefined || metadata === null) return { ok: true, clean: {}, summary: {} };
  if (!isPlainObject(metadata)) return makeReject("INVALID_METADATA");

  const clean: Record<string, unknown> = {};
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) continue;
    const result = sanitizeValue(key, value, fullOptions);
    if (!result.ok) return result;
    Object.assign(clean, result.clean);
    Object.assign(summary, result.summary);
  }
  return { ok: true, clean, summary };
}

export function auditMetadataSummary(metadata: Record<string, unknown>): Record<string, unknown> {
  const result = sanitizeAuditMetadata(metadata, { rejectUnknownKeys: false });
  return result.ok ? result.summary : result.summary;
}

export function isSupportedAuditActionType(actionType: string): boolean {
  return ACTION_TYPE_SET.has(actionType);
}

export interface AuditInput {
  tenantId?: string | null;
  userId?: string | null;
  role?: string | null;
  actionType: string;
  resourceType?: string | null;
  resourceId?: string | null;
  resourceIdHash?: string | null;
  reasonCode?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
}

export async function writeAudit(prisma: PrismaClient, a: AuditInput): Promise<{ id: string }> {
  const sanitized = sanitizeAuditMetadata(a.metadata ?? {}, { rejectUnknownKeys: false });
  const clean = sanitized.ok ? sanitized.clean : sanitized.clean;
  const created = await prisma.auditLog.create({
    data: {
      tenantId: a.tenantId ?? null,
      userId: a.userId ?? null,
      role: a.role ?? null,
      actionType: a.actionType,
      resourceType: a.resourceType ?? null,
      resourceIdHash: a.resourceIdHash ?? (a.resourceId ? hashForLookup(a.resourceId) : null),
      reasonCode: a.reasonCode ?? null,
      metadataEncrypted: encryptJson(clean),
      ipHash: a.ip ? hashForLookup(a.ip) : null,
      userAgentHash: a.userAgent ? hashForLookup(a.userAgent) : null
    },
    select: { id: true }
  });
  return created;
}
