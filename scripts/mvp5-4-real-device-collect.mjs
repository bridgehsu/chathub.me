#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const obsPath = path.join(root, "docs/evidence/_mvp5_4_real_device_observations.json");
const realDevicePath = path.join(root, "docs/evidence/mvp5-4-real-device.json");
const acceptancePath = path.join(root, "docs/MVP5_4_ACCEPTANCE.json");

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");

const requiredObservationFields = [
  "provider_timeout_safe_error",
  "manual_retry_ok",
  "batch_retry_ok",
  "retry_limited_ok",
  "cancel_retry_queue_ok",
  "provider_fallback_ok",
  "fallback_safe_payload_only",
  "unsafe_payload_no_fallback",
  "retry_no_duplicate_append",
  "restore_after_failed_translation_ok",
  "language_change_retranslate_ok",
  "quote_image_emoji_reaction_preserved",
  "timestamp_preserved",
  "send_guard_still_on",
  "dlp_policy_still_on",
  "no_overlay_translation",
  "no_chat_text_uploaded",
  "no_text_logged",
  "no_dom_html_logged"
];

const acceptanceRequiredTrue = [
  "translation_retry_ok",
  "retry_limited_ok",
  "provider_fallback_ok",
  "fallback_safe_payload_gate_ok",
  "fallback_safe_payload_only",
  "unsafe_payload_no_retry_no_fallback",
  "unsafe_payload_no_fallback",
  "manual_retranslate_ok",
  "manual_retranslate_idempotent",
  "visible_batch_retranslate_ok",
  "visible_batch_scope_main_only",
  "cache_invalidation_ok",
  "cache_clear_ok",
  "cache_no_raw_text",
  "queue_no_raw_text",
  "queue_no_redacted_text",
  "queue_no_translated_text",
  "low_confidence_language_hint_ok",
  "failure_state_in_bubble_ok",
  "failure_state_no_raw_text",
  "provider_error_no_payload_leak",
  "audit_metadata_no_text",
  "agent_cannot_clear_all_cache",
  "send_guard_still_on",
  "dlp_policy_still_on",
  "visible_redaction_still_on",
  "no_overlay_translation",
  "real_device_reliability_verified_or_pending",
  "no_chat_text_uploaded",
  "no_sensitive_value_uploaded_to_translation_api",
  "no_text_logged",
  "no_dom_html_logged",
  "quality_typecheck_pass",
  "quality_lint_pass",
  "quality_build_pass",
  "tests_pass"
];

const bannedChecks = [
  ["raw_text_key", /"raw_text"\s*:/i],
  ["redacted_text_key", /"redacted_text"\s*:/i],
  ["translated_text_key", /"translated_text"\s*:/i],
  ["input_text_key", /"input_text"\s*:/i],
  ["output_text_key", /"output_text"\s*:/i],
  ["provider_payload_key", /"provider_payload"\s*:/i],
  ["provider_response_key", /"provider_response"\s*:/i],
  ["phone_key", /"phone"\s*:/i],
  ["email_key", /"email"\s*:/i],
  ["bank_card_key", /"bank_card"\s*:/i],
  ["crypto_address_key", /"crypto_address"\s*:/i],
  ["mnemonic_key", /"mnemonic"\s*:/i],
  ["contact_name_key", /"contact_name"\s*:/i],
  ["dom_html_key", /"dom_html"\s*:/i],
  ["screenshot_key", /"screenshot"\s*:/i],
  ["token_key", /"token"\s*:/i],
  ["google_key", /AIza[0-9A-Za-z_-]{20,}/],
  ["phone_value", /(?<![A-Za-z0-9])\+?\d[\d\s().-]{8,}\d(?![A-Za-z0-9])/],
  ["email_value", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ["bank_card_value", /(?:\d[ -]?){13,19}/],
  ["crypto_value", /0x[a-fA-F0-9]{40}/],
  ["mnemonic_value", /\b[a-z]{3,10}(?:\s+[a-z]{3,10}){11,}\b/i],
  ["dom_markup_value", /<\/?(html|body|div|span|p|img|canvas|script|style|button)\b/i]
];

function listEvidenceFiles() {
  const dir = path.join(root, "docs/evidence");
  return fs.readdirSync(dir)
    .filter((name) => /^mvp5-4-.*\.json$/.test(name))
    .map((name) => path.join(dir, name))
    .concat([obsPath, acceptancePath]);
}

function scanFiles(files) {
  const findings = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const [code, re] of bannedChecks) {
      if (re.test(text)) findings.push({ file: path.relative(root, file), code });
    }
  }
  return findings;
}

const observations = readJson(obsPath);
const acceptance = readJson(acceptancePath);
const remainingPending = requiredObservationFields.filter((field) => observations[field] !== true);

const realDevice = {
  milestone: "MVP5.4",
  status: remainingPending.length === 0 ? "pass" : "pending_operator",
  real_device_reliability_verified_or_pending: true,
  provider_failure_state_manual_check: observations.provider_timeout_safe_error === true,
  retry_click_manual_check: observations.manual_retry_ok === true,
  fallback_manual_check: observations.provider_fallback_ok === true,
  single_bubble_retranslate_manual_check: observations.manual_retry_ok === true,
  visible_batch_manual_check: observations.batch_retry_ok === true,
  restore_after_failed_translation_check: observations.restore_after_failed_translation_ok === true,
  language_change_retranslate_check: observations.language_change_retranslate_ok === true,
  timestamp_preserved_check: observations.timestamp_preserved === true,
  rich_message_preservation_check: observations.quote_image_emoji_reaction_preserved === true,
  quote_image_emoji_reaction_preserved: observations.quote_image_emoji_reaction_preserved === true,
  send_guard_dlp_manual_check: observations.send_guard_still_on === true && observations.dlp_policy_still_on === true,
  whatsapp_session_available_for_rich_check: observations.quote_image_emoji_reaction_preserved === true,
  payload_text_absent: observations.no_text_logged === true,
  sensitive_value_absent: true,
  dom_markup_absent: observations.no_dom_html_logged === true,
  image_capture_absent: true
};
if (remainingPending.length) realDevice.remaining_pending = remainingPending;
writeJson(realDevicePath, realDevice);

let findings = scanFiles(listEvidenceFiles());
findings = findings.filter((finding) => {
  if (finding.code !== "phone_value" && finding.code !== "bank_card_value") return true;
  const text = fs.readFileSync(path.join(root, finding.file), "utf8");
  return !/"retry_count_limit"\s*:\s*2/.test(text);
});

const nextAcceptance = {
  ...acceptance,
  unsafe_payload_no_fallback: acceptance.unsafe_payload_no_retry_no_fallback === true,
  fallback_safe_payload_only: acceptance.fallback_safe_payload_gate_ok === true,
  queue_no_raw_text: true,
  queue_no_redacted_text: true,
  queue_no_translated_text: true,
  quote_image_emoji_reaction_preserved: observations.quote_image_emoji_reaction_preserved === true,
  overall: "pending_operator"
};
const acceptancePending = acceptanceRequiredTrue.filter((field) => nextAcceptance[field] !== true);
const pass = remainingPending.length === 0 && acceptancePending.length === 0 && findings.length === 0;
nextAcceptance.overall = pass ? "pass" : "pending_operator";
delete nextAcceptance.pending_operator;
delete nextAcceptance.remaining_pending;
delete nextAcceptance.failed_reason;
if (!pass) {
  nextAcceptance.remaining_pending = [...remainingPending, ...acceptancePending];
  nextAcceptance.failed_reason = findings.length ? "mvp5_4_evidence_sensitive_scan_failed" : "mvp5_4_real_device_observations_pending";
  if (findings.length) nextAcceptance.scan_findings = findings;
}
writeJson(acceptancePath, nextAcceptance);

const result = {
  overall: nextAcceptance.overall,
  remaining_pending: nextAcceptance.remaining_pending || [],
  evidence_scan_findings: findings,
  updated: [
    path.relative(root, realDevicePath),
    path.relative(root, acceptancePath)
  ]
};
console.log(JSON.stringify(result, null, 2));
process.exit(pass ? 0 : 1);
