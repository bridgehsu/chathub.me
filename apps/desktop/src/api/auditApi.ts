import { apiClient, type ApiClient } from "./apiClient.js";
import type { Role } from "./types.js";
import { textLooksLikeBip39Mnemonic } from "@hx/translation-core";

export type DesktopAuditAction =
  | "DESKTOP_LOGIN_SUCCESS"
  | "DESKTOP_LOGIN_FAILED"
  | "DESKTOP_LOGOUT"
  | "DESKTOP_AUTH_REFRESH"
  | "DESKTOP_PERMISSION_DENIED"
  | "DESKTOP_BACKEND_UNAVAILABLE"
  | "DESKTOP_ROLE_LOADED"
  | "DLP_CLIENT_POLICY_LOADED"
  | "DLP_CLIENT_POLICY_REFRESH_FAILED"
  | "VISIBLE_REDACTION_ENABLED"
  | "VISIBLE_REDACTION_DISABLED"
  | "VISIBLE_REDACTION_RESTORE"
  | "VISIBLE_REDACTION_AUTO_APPLIED"
  | "SEND_GUARD_BLOCKED"
  | "SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER"
  | "SEND_GUARD_BLOCKED_NO_SEND"
  | "SEND_GUARD_POST_SEND_LEAK_DETECTED"
  | "SEND_GUARD_COPY_BLOCKED"
  | "SEND_GUARD_PASTE_WARNED"
  | "RECENT_MESSAGE_DLP_LOCKED"
  | "RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED"
  | "RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED"
  | "RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED"
  | "RECENT_MESSAGE_DLP_UNLOCK_REQUESTED"
  | "RECENT_MESSAGE_DLP_UNLOCKED"
  | "DLP_LEVEL_1_CHAT_LOCKED"
  | "DLP_LEVEL_2_REPLACED"
  | "DLP_LEVEL_3_ALERT_ONLY"
  | "TRANSLATION_RETRY_REQUESTED"
  | "TRANSLATION_RETRY_COMPLETED"
  | "TRANSLATION_RETRY_FAILED"
  | "TRANSLATION_PROVIDER_FALLBACK_USED"
  | "TRANSLATION_VISIBLE_RETRANSLATE_REQUESTED"
  | "TRANSLATION_VISIBLE_RETRANSLATE_COMPLETED"
  | "TRANSLATION_CACHE_INVALIDATED"
  | "TRANSLATION_CACHE_CLEARED"
  | "TRANSLATION_FAILURE_SHOWN"
  | "TRANSLATION_LANGUAGE_LOW_CONFIDENCE"
  | "TRANSLATION_SETTINGS_UPDATED"
  | "TRANSLATION_PROVIDER_ENABLED"
  | "TRANSLATION_PROVIDER_DISABLED"
  | "TRANSLATION_PROVIDER_CHANGED"
  | "TRANSLATION_USAGE_RECORDED"
  | "TRANSLATION_QUOTA_THRESHOLD_REACHED"
  | "TRANSLATION_QUOTA_EXCEEDED"
  | "TRANSLATION_QUOTA_ALERT_ACKED"
  | "TRANSLATION_PROVIDER_RATE_LIMITED"
  | "TRANSLATION_PROVIDER_FALLBACK_BY_POLICY"
  | "TTS_GENERATE_SUCCESS"
  | "TTS_GENERATE_FAILED"
  | "TTS_VOICE_CLONE_CREATED"
  | "TTS_VOICE_CLONE_FAILED"
  | "TTS_AUDIO_SENT"
  | "TTS_AUDIO_ATTACH"
  | "TTS_SEND_FAILED"
  | "SESSION_ENV_FINGERPRINT_CREATED"
  | "SESSION_ENV_FINGERPRINT_UPDATED"
  | "SESSION_ENV_FINGERPRINT_APPLIED";

export interface DesktopAuditEvent {
  action_type: DesktopAuditAction;
  reason_code?: string;
  metadata?: Record<string, unknown>;
}

export type AuditSyncStatus = "synced" | "queued" | "failed" | "rejected";

const QUEUE_KEY = "hx_desktop_audit_queue";

const ALLOWED_KEYS = new Set([
  "user_id",
  "role",
  "tenant_id",
  "action",
  "action_taken",
  "policy_action",
  "status",
  "reason_code",
  "platform",
  "account_env_id",
  "conversation_fingerprint_hash",
  "message_fingerprint_hash",
  "message_fingerprint_hashes",
  "processed_count",
  "restored_count",
  "rejected_count",
  "counts",
  "sensitive_counts",
  "sensitive_types",
  "rule_ids",
  "policy_rule_ids",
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
  "no_send_action_confirmed",
  "no_overlay_detected",
  "evidence_scope",
  "backend_online",
  "backend_synced",
  "queued",
  "placeholder_payload",
  "policy_levels",
  "policy_counts",
  "audit_failure_does_not_disable_dlp",
  "audit_failure_does_not_allow_sensitive_send",
  "provider",
  "fallback_provider",
  "source_lang",
  "target_lang",
  "direction",
  "char_count",
  "request_count",
  "quota_type",
  "quota_used_percent",
  "threshold_percent",
  "trace_id_hash",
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
  "template_id",
  "duration",
  "file_size",
  "enabled",
  "os",
  "bluetooth",
  "webrtc",
  "config_digest",
  "ua_len",
  "ua_hash"
]);

const FORBIDDEN_KEYS = [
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
  "password",
  "token",
  "refresh_token",
  "secret",
  "master_key"
];

const SAFE_PROOF_KEYS = new Set([
  "no_chat_text_logged",
  "no_sensitive_value_logged",
  "no_token_logged",
  "no_password_logged",
  "no_dom_html_logged",
  "no_full_whatsapp_screenshots"
]);
const COUNT_OBJECT_KEYS = new Set(["counts", "sensitive_counts", "policy_counts"]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/;
const CARD_RE = /(?:\d[ -]?){13,19}/;
const CRYPTO_RE = /\b(?:0x[a-fA-F0-9]{40}|bc1[a-zA-HJ-NP-Z0-9]{25,62}|T[1-9A-HJ-NP-Za-km-z]{33})\b/;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isForbiddenKey(key: string): boolean {
  const normalized = key.toLowerCase();
  if (SAFE_PROOF_KEYS.has(normalized)) return false;
  return FORBIDDEN_KEYS.some((forbidden) => normalized === forbidden || normalized.includes(forbidden));
}

function isSafeHashKey(key: string): boolean {
  return key.endsWith("_hash") || key.endsWith("_hashes") || key === "risk_hash" || key === "dedup_key";
}

function isSafeIdKey(key: string): boolean {
  return key === "user_id" || key === "tenant_id" || key === "account_env_id" || key === "policy_rule_ids" || key === "rule_ids";
}

function hasSensitiveString(value: string, key = ""): boolean {
  if (isSafeHashKey(key)) return false;
  if (isSafeIdKey(key) && /^[A-Za-z0-9:_-]{1,128}$/.test(value)) return false;
  if (key === "timestamp" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return false;
  const card = value.match(CARD_RE)?.[0]?.replace(/\D/g, "") ?? "";
  return EMAIL_RE.test(value) || PHONE_RE.test(value) || CRYPTO_RE.test(value) || textLooksLikeBip39Mnemonic(value) || card.length >= 13;
}

function cleanArray(key: string, value: unknown[]): unknown[] | null {
  const out: unknown[] = [];
  for (const item of value) {
    if (!["string", "number", "boolean"].includes(typeof item) && item !== null) return null;
    if (typeof item === "string" && hasSensitiveString(item, key)) return null;
    out.push(item);
  }
  return out;
}

function cleanObject(key: string, value: Record<string, unknown>): Record<string, unknown> | null {
  if (!COUNT_OBJECT_KEYS.has(key)) return null;
  const out: Record<string, unknown> = {};
  for (const [nestedKey, nestedValue] of Object.entries(value)) {
    if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(nestedKey)) return null;
    if (!["string", "number", "boolean"].includes(typeof nestedValue) && nestedValue !== null) return null;
    if (typeof nestedValue === "string" && hasSensitiveString(nestedValue, nestedKey)) return null;
    out[nestedKey] = nestedValue;
  }
  return out;
}

export function sanitizeDesktopAuditMetadata(metadata: Record<string, unknown> = {}): {
  ok: boolean;
  clean: Record<string, unknown>;
  reason_code?: string;
} {
  const clean: Record<string, unknown> = {
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    no_dom_html_logged: true
  };
  for (const [key, value] of Object.entries(metadata)) {
    if (isForbiddenKey(key)) return { ok: false, clean, reason_code: "FORBIDDEN_METADATA_KEY" };
    if (!ALLOWED_KEYS.has(key)) return { ok: false, clean, reason_code: "UNAPPROVED_METADATA_KEY" };
    if (typeof value === "string" && hasSensitiveString(value, key)) {
      return { ok: false, clean, reason_code: "SENSITIVE_METADATA_VALUE" };
    }
    if (["string", "number", "boolean"].includes(typeof value) || value === null) clean[key] = value;
    else if (Array.isArray(value)) {
      const arr = cleanArray(key, value);
      if (!arr) return { ok: false, clean, reason_code: "UNAPPROVED_METADATA_VALUE" };
      clean[key] = arr;
    } else if (typeof value === "object" && value) {
      const obj = cleanObject(key, value as Record<string, unknown>);
      if (!obj) return { ok: false, clean, reason_code: "UNAPPROVED_METADATA_VALUE" };
      clean[key] = obj;
    } else return { ok: false, clean, reason_code: "UNAPPROVED_METADATA_VALUE" };
  }
  return { ok: true, clean };
}

export function readAuditQueue(): Array<{ action_type: DesktopAuditAction; reason_code?: string; metadata: Record<string, unknown> }> {
  const s = storage();
  if (!s) return [];
  try {
    const parsed = JSON.parse(s.getItem(QUEUE_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed as Array<{ action_type: DesktopAuditAction; reason_code?: string; metadata: Record<string, unknown> }> : [];
  } catch {
    return [];
  }
}

export function clearAuditQueue(): void {
  storage()?.removeItem(QUEUE_KEY);
}

function writeAuditQueue(queue: Array<{ action_type: DesktopAuditAction; reason_code?: string; metadata: Record<string, unknown> }>): void {
  const s = storage();
  if (!s) return;
  if (!queue.length) s.removeItem(QUEUE_KEY);
  else s.setItem(QUEUE_KEY, JSON.stringify(queue));
}

function queueAuditEvent(event: DesktopAuditEvent, metadata: Record<string, unknown>): AuditSyncStatus {
  const s = storage();
  if (!s) return "failed";
  const queue = readAuditQueue();
  queue.push({ action_type: event.action_type, reason_code: event.reason_code, metadata });
  s.setItem(QUEUE_KEY, JSON.stringify(queue));
  return "queued";
}

export async function recordDesktopAudit(event: DesktopAuditEvent, client: ApiClient = apiClient): Promise<AuditSyncStatus> {
  const sanitized = sanitizeDesktopAuditMetadata({
    platform: "desktop",
    ...(event.reason_code ? { reason_code: event.reason_code } : {}),
    ...(event.metadata ?? {})
  });
  if (!sanitized.ok) return "rejected";
  if (!client.tokens.getAccess()) return queueAuditEvent(event, sanitized.clean);
  try {
    await flushDesktopAuditQueue(client);
    await client.post<{ id: string }>("/audit/events", {
      action_type: event.action_type,
      reason_code: event.reason_code,
      metadata: sanitized.clean,
      platform: "desktop"
    });
    return "synced";
  } catch {
    return queueAuditEvent(event, sanitized.clean);
  }
}

export async function flushDesktopAuditQueue(client: ApiClient = apiClient): Promise<{ flushed: number; remaining: number }> {
  const queue = readAuditQueue();
  if (!queue.length || !client.tokens.getAccess()) return { flushed: 0, remaining: queue.length };
  const remaining: typeof queue = [];
  let flushed = 0;
  for (const event of queue) {
    const sanitized = sanitizeDesktopAuditMetadata({
      platform: "desktop",
      ...(event.reason_code ? { reason_code: event.reason_code } : {}),
      ...(event.metadata ?? {})
    });
    if (!sanitized.ok) continue;
    try {
      await client.post<{ id: string }>("/audit/events", {
        action_type: event.action_type,
        reason_code: event.reason_code,
        metadata: sanitized.clean,
        platform: "desktop"
      });
      flushed += 1;
    } catch {
      remaining.push(event);
    }
  }
  writeAuditQueue(remaining);
  return { flushed, remaining: remaining.length };
}

export function desktopAuditMetadataForUser(user: { user_id?: string; id?: string; role: Role; tenant_id: string }) {
  return {
    user_id: user.user_id ?? user.id,
    role: user.role,
    tenant_id: user.tenant_id,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    no_dom_html_logged: true
  };
}
