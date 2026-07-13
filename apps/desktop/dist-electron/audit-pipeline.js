"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeSafetyAuditActionType = normalizeSafetyAuditActionType;
exports.sanitizeSafetyAuditMetadata = sanitizeSafetyAuditMetadata;
exports.buildSafetyAuditEvent = buildSafetyAuditEvent;
exports.readPendingAuditQueue = readPendingAuditQueue;
exports.flushPendingAuditQueue = flushPendingAuditQueue;
exports.writeSafetyAuditEvent = writeSafetyAuditEvent;
const fs = __importStar(require("node:fs"));
const SUPPORTED_ACTION_TYPES = new Set([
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
    "MATERIAL_IMAGE_SENT",
    "MATERIAL_IMAGE_ATTACH",
    "MATERIAL_VIDEO_SENT",
    "MATERIAL_VIDEO_ATTACH",
    "MATERIAL_FILE_SENT",
    "MATERIAL_FILE_ATTACH",
    "MATERIAL_TEXT_SENT",
    "MATERIAL_TEXT_ATTACH",
    "TTS_AUDIO_SENT",
    "TTS_AUDIO_ATTACH"
]);
const ACTION_ALIASES = {
    DLP_POLICY_LEVEL1_LOCKED: "DLP_LEVEL_1_CHAT_LOCKED",
    DLP_POLICY_REPLACED_AND_SENT_PLACEHOLDER: "DLP_LEVEL_2_REPLACED",
    DLP_POLICY_INPUT_SANITIZED_TO_PLACEHOLDER: "DLP_LEVEL_2_REPLACED",
    DLP_POLICY_LEVEL3_ALERT_ONLY: "DLP_LEVEL_3_ALERT_ONLY",
    DLP_POLICY_BLOCKED_NO_SEND: "SEND_GUARD_BLOCKED_NO_SEND",
    DLP_POLICY_INPUT_SANITIZE_FAILED: "SEND_GUARD_BLOCKED_NO_SEND",
    SEND_GUARD_INPUT_SANITIZED_TO_PLACEHOLDER: "SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER",
    SEND_GUARD_INPUT_SANITIZE_FAILED: "SEND_GUARD_BLOCKED_NO_SEND"
};
const ALLOWED_META_KEYS = new Set([
    "status",
    "reason_code",
    "user_id",
    "role",
    "tenant_id",
    "timestamp",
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
    "no_send_action_confirmed",
    "no_overlay_detected",
    "evidence_scope",
    "backend_synced",
    "queued",
    "placeholder_payload",
    "policy_levels",
    "policy_counts",
    "local_queue_total",
    "drained_now",
    "buffered_event_count",
    "audit_failure_does_not_disable_dlp",
    "audit_failure_does_not_allow_sensitive_send",
    "material_id",
    "material_name",
    "media_type"
]);
const COUNT_OBJECT_KEYS = new Set(["counts", "sensitive_counts", "policy_counts"]);
const SAFE_PROOF_KEYS = new Set([
    "no_chat_text_logged",
    "no_sensitive_value_logged",
    "no_token_logged",
    "no_password_logged",
    "no_dom_html_logged",
    "no_full_whatsapp_screenshots"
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
    "password",
    "token",
    "refresh_token",
    "secret",
    "master_key"
];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/;
const CARD_RE = /(?:\d[ -]?){13,19}/;
const CRYPTO_RE = /\b(?:0x[a-fA-F0-9]{40}|bc1[a-zA-HJ-NP-Z0-9]{25,62}|T[1-9A-HJ-NP-Za-km-z]{33})\b/;
const MNEMONIC_RE = /\b[a-z]{3,10}(?:\s+[a-z]{3,10}){11,}\b/i;
function isForbiddenKey(key) {
    const normalized = key.toLowerCase();
    if (SAFE_PROOF_KEYS.has(normalized))
        return false;
    return FORBIDDEN_META_KEYS.some((forbidden) => normalized === forbidden || normalized.includes(forbidden));
}
function isSafeHashKey(key) {
    return key.endsWith("_hash") || key.endsWith("_hashes") || key === "risk_hash" || key === "dedup_key";
}
function isSafeIdKey(key) {
    return key === "user_id" || key === "tenant_id" || key === "account_env_id" || key === "policy_rule_ids" || key === "rule_ids";
}
function hasSensitiveString(value, key) {
    if (!value.trim())
        return false;
    if (isSafeHashKey(key))
        return false;
    if (isSafeIdKey(key) && /^[A-Za-z0-9:_-]{1,128}$/.test(value))
        return false;
    if (key === "timestamp" && /^\d{4}-\d{2}-\d{2}T/.test(value))
        return false;
    const card = value.match(CARD_RE)?.[0]?.replace(/\D/g, "") ?? "";
    return EMAIL_RE.test(value) || PHONE_RE.test(value) || CRYPTO_RE.test(value) || MNEMONIC_RE.test(value) || card.length >= 13;
}
function cleanPrimitiveArray(key, value) {
    const out = [];
    for (const item of value) {
        if (!["string", "number", "boolean"].includes(typeof item) && item !== null)
            return null;
        if (typeof item === "string" && hasSensitiveString(item, key))
            return null;
        out.push(item);
    }
    return out;
}
function cleanCountObject(key, value) {
    if (!COUNT_OBJECT_KEYS.has(key))
        return null;
    const out = {};
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
        if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(nestedKey))
            return null;
        if (!["string", "number", "boolean"].includes(typeof nestedValue) && nestedValue !== null)
            return null;
        if (typeof nestedValue === "string" && hasSensitiveString(nestedValue, nestedKey))
            return null;
        out[nestedKey] = nestedValue;
    }
    return out;
}
function normalizeSafetyAuditActionType(actionType) {
    const raw = typeof actionType === "string" ? actionType : "SEND_GUARD_BLOCKED_NO_SEND";
    const normalized = ACTION_ALIASES[raw] ?? raw;
    return SUPPORTED_ACTION_TYPES.has(normalized) ? normalized : "SEND_GUARD_BLOCKED_NO_SEND";
}
function sanitizeSafetyAuditMetadata(metadata = {}) {
    const clean = {
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_dom_html_logged: true
    };
    for (const [key, value] of Object.entries(metadata)) {
        if (key === "action_type" || key === "attempted_message_hash" || key === "arabic_digit_count" || key === "english_digit_word_count" || key === "mixed_digit_count") {
            continue;
        }
        if (isForbiddenKey(key))
            return { ok: false, clean, reason_code: "FORBIDDEN_METADATA_KEY" };
        if (!ALLOWED_META_KEYS.has(key))
            return { ok: false, clean, reason_code: "UNAPPROVED_METADATA_KEY" };
        if (typeof value === "string") {
            if (hasSensitiveString(value, key))
                return { ok: false, clean, reason_code: "SENSITIVE_METADATA_VALUE" };
            clean[key] = value;
            continue;
        }
        if (typeof value === "number") {
            if (!Number.isFinite(value))
                return { ok: false, clean, reason_code: "INVALID_METADATA_VALUE" };
            clean[key] = value;
            continue;
        }
        if (typeof value === "boolean" || value === null) {
            clean[key] = value;
            continue;
        }
        if (Array.isArray(value)) {
            const arr = cleanPrimitiveArray(key, value);
            if (!arr)
                return { ok: false, clean, reason_code: "INVALID_METADATA_VALUE" };
            clean[key] = arr;
            continue;
        }
        if (typeof value === "object" && value) {
            const obj = cleanCountObject(key, value);
            if (!obj)
                return { ok: false, clean, reason_code: "INVALID_METADATA_VALUE" };
            clean[key] = obj;
            continue;
        }
        return { ok: false, clean, reason_code: "INVALID_METADATA_VALUE" };
    }
    return { ok: true, clean };
}
function pickString(value) {
    return typeof value === "string" && value.length >= 8 ? value : undefined;
}
function countMetadata(raw) {
    const out = {};
    for (const key of ["arabic_digit_count", "english_digit_word_count", "mixed_digit_count"]) {
        const value = raw[key];
        if (typeof value === "number" && Number.isFinite(value))
            out[key] = value;
    }
    return out;
}
function buildSafetyAuditEvent(rawEvent, resourceType) {
    const actionType = normalizeSafetyAuditActionType(rawEvent.action_type);
    const counts = countMetadata(rawEvent);
    const metadataInput = {
        ...rawEvent,
        ...(Object.keys(counts).length ? { counts: { ...counts, ...(typeof rawEvent.counts === "object" && rawEvent.counts ? rawEvent.counts : {}) } } : {}),
        platform: typeof rawEvent.platform === "string" ? rawEvent.platform : "whatsapp",
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_dom_html_logged: true
    };
    const sanitized = sanitizeSafetyAuditMetadata(metadataInput);
    if (!sanitized.ok)
        return { ok: false, reason_code: sanitized.reason_code };
    const conversationHash = pickString(rawEvent.conversation_fingerprint_hash);
    const messageHash = pickString(rawEvent.message_fingerprint_hash) ?? pickString(rawEvent.attempted_message_hash) ?? (Array.isArray(rawEvent.message_fingerprint_hashes) && typeof rawEvent.message_fingerprint_hashes[0] === "string"
        ? rawEvent.message_fingerprint_hashes[0]
        : undefined);
    return {
        ok: true,
        body: {
            action_type: actionType,
            resource_type: resourceType,
            reason_code: typeof rawEvent.reason_code === "string" ? rawEvent.reason_code : undefined,
            metadata: sanitized.clean,
            platform: "whatsapp",
            conversation_fingerprint_hash: conversationHash,
            message_fingerprint_hash: messageHash
        }
    };
}
function readPendingAuditQueue(queuePath) {
    try {
        const text = fs.readFileSync(queuePath, "utf8");
        const out = [];
        for (const line of text.split("\n")) {
            if (!line.trim())
                continue;
            const parsed = JSON.parse(line);
            if (parsed && typeof parsed === "object" && "action_type" in parsed && "metadata" in parsed) {
                out.push(parsed);
            }
        }
        return out;
    }
    catch {
        return [];
    }
}
function writePendingAuditQueue(queuePath, events) {
    fs.mkdirSync(queuePath.replace(/\/[^/]+$/, ""), { recursive: true });
    if (!events.length) {
        try {
            fs.rmSync(queuePath, { force: true });
        }
        catch { /* ignore */ }
        return;
    }
    fs.writeFileSync(queuePath, events.map((ev) => JSON.stringify(ev)).join("\n") + "\n", "utf8");
}
function appendPendingAuditEvent(queuePath, event) {
    fs.mkdirSync(queuePath.replace(/\/[^/]+$/, ""), { recursive: true });
    fs.appendFileSync(queuePath, JSON.stringify(event) + "\n", "utf8");
}
async function postAuditEvent(baseUrl, accessToken, event) {
    if (!accessToken)
        return false;
    try {
        const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/audit/events`, {
            method: "POST",
            headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
            body: JSON.stringify(event)
        });
        return res.ok;
    }
    catch {
        return false;
    }
}
async function flushPendingAuditQueue(opts) {
    const pending = readPendingAuditQueue(opts.queuePath);
    if (!pending.length || !opts.accessToken)
        return { flushed: 0, remaining: pending.length };
    const remaining = [];
    let flushed = 0;
    for (const event of pending) {
        const ok = await postAuditEvent(opts.baseUrl, opts.accessToken, event);
        if (ok)
            flushed += 1;
        else
            remaining.push(event);
    }
    writePendingAuditQueue(opts.queuePath, remaining);
    return { flushed, remaining: remaining.length };
}
async function writeSafetyAuditEvent(opts) {
    const built = buildSafetyAuditEvent(opts.rawEvent, opts.resourceType);
    if (!built.ok || !built.body) {
        return { status: "rejected", flushed: 0, remaining: readPendingAuditQueue(opts.queuePath).length, reason_code: built.reason_code };
    }
    const flushed = await flushPendingAuditQueue(opts);
    const posted = await postAuditEvent(opts.baseUrl, opts.accessToken, built.body);
    if (posted)
        return { status: "synced", flushed: flushed.flushed, remaining: flushed.remaining };
    appendPendingAuditEvent(opts.queuePath, built.body);
    return { status: "queued", flushed: flushed.flushed, remaining: flushed.remaining + 1 };
}
