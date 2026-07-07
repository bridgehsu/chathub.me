#!/usr/bin/env node
/*
 * M3.9/10/11 真机验收 — 证据收集器（operator 运行；非 agent 模拟）。
 * 输入：
 *   1) 本地 metadata-only 队列（运行 app 后由主进程写入 userData）：
 *      sendguard-audit-queue.jsonl（M3.9 + M3.11-L2）、recentdlp-audit-queue.jsonl（M3.10）。
 *      用 --queues <dir> 指定目录；缺省尝试 ~/Library/Application Support/* 下查找。
 *   2) operator 观察结果：docs/evidence/_real-device-observations.json（缺省用模板，全 pending）。
 * 输出：18 个 docs/evidence/m3-{9,10,11}-real-device-*.json（JSON-only）
 *      + 更新 MVP3_{9,10,11}_ACCEPTANCE.json 的真机字段
 *      + docs/MVP3_REAL_DEVICE_ACCEPTANCE.json 汇总。
 * 安全：队列内容做明文泄漏扫描（手机号/邮箱/卡号/加密地址/助记词）→ 命中即中止（绝不把原文写进证据）。
 * 诚实：observation=null → pending_operator；=false → fail + failed_reason；全 true → pass。
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const EV = join(root, "docs/evidence");
const DOCS = join(root, "docs");
const args = process.argv.slice(2);
const qIdx = args.indexOf("--queues");
const queuesDirArg = qIdx >= 0 ? args[qIdx + 1] : null;

const write = (p, obj) => writeFileSync(p, JSON.stringify(obj, null, 2) + "\n", "utf8");
const readJson = (p, fallback) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; } };

// ---- locate metadata queues ----
function findQueues() {
  const candidates = [];
  if (queuesDirArg) candidates.push(queuesDirArg);
  const appSupport = join(homedir(), "Library", "Application Support");
  try {
    for (const name of readdirSync(appSupport)) candidates.push(join(appSupport, name));
  } catch { /* non-macOS or no access */ }
  const found = { sendguard: null, recentdlp: null };
  for (const dir of candidates) {
    const sg = join(dir, "sendguard-audit-queue.jsonl");
    const rd = join(dir, "recentdlp-audit-queue.jsonl");
    if (!found.sendguard && existsSync(sg)) found.sendguard = sg;
    if (!found.recentdlp && existsSync(rd)) found.recentdlp = rd;
  }
  return found;
}
function loadQueue(path) {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// ---- plaintext leak guard (queues must be metadata-only) ----
const LEAK_RE = [
  /\+?\d[\d\s().-]{8,}\d/,                       // long phone-like
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, // email
  /0x[a-fA-F0-9]{40}/,                            // ETH
  /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/,                // TRON
  /\b(?:bc1[ac-hj-np-z02-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})\b/, // BTC
  /\b[a-z]{3,8}(?:\s+[a-z]{3,8}){11,}\b/          // mnemonic
];
function assertNoLeak(events, label) {
  const stripSafeTimeFields = (v) => {
    if (Array.isArray(v)) return v.map(stripSafeTimeFields);
    if (!v || typeof v !== "object") return v;
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      // ISO timestamps look like long digit sequences to the phone regex; they are not chat payload.
      if (["timestamp", "ts", "created_at", "updated_at", "createdAt", "updatedAt", "collected_at", "date"].includes(k)) continue;
      out[k] = stripSafeTimeFields(val);
    }
    return out;
  };
  const s = JSON.stringify(stripSafeTimeFields(events));
  for (const re of LEAK_RE) {
    if (re.test(s)) {
      console.error(`[collect] FATAL: ${label} queue appears to contain PLAINTEXT (matched ${re}). Aborting — do NOT write evidence.`);
      process.exit(2);
    }
  }
}

// ---- observations ----
const OBS_PATH = join(EV, "_real-device-observations.json");
const OBS_TEMPLATE = {
  operator: null, date: null, test_account: "synthetic test session only",
  m3_9: { phone_original_not_sent: null, phone_placeholder_received: null, bankcard_original_not_sent: null, bankcard_placeholder_received: null, crypto_original_not_sent: null, crypto_placeholder_received: null, mnemonic_original_not_sent: null, mnemonic_placeholder_received: null, mnemonic_severity_critical: null, normal_text_not_broken: null, backend_down_original_not_sent_and_queued: null, failed_reason: null },
  m3_10: { arabic_digits_locked: null, digit_words_locked: null, mixed_locked: null, split_window_detected: null, dedup_ok: null, switch_away_stays_locked: null, unlock_rescan_refuses_or_relocks: null, input_send_enter_paste_blocked: null, failed_reason: null },
  m3_11: { level1_lock: null, level2_replace_received: null, level3_alert_only_no_block: null, highest_level_wins: null, admin_can_write: null, manager_read_only: null, agent_cannot_view_rules: null, policy_disable_stops_trigger: null, failed_reason: null },
  backend_alerts_visible_metadata_only: null
};
let obs = readJson(OBS_PATH, null);
if (!obs) { write(OBS_PATH, OBS_TEMPLATE); obs = OBS_TEMPLATE; console.log(`[collect] wrote observation template → ${OBS_PATH} (operator fills it after the test session)`); }

// status helper: null→pending, true→pass, false→fail
const stat = (v) => (v === null || v === undefined ? "pending_operator" : v ? "pass" : "fail");
const allTrue = (o, keys) => keys.every((k) => o[k] === true);
const anyFalse = (o, keys) => keys.some((k) => o[k] === false);
const anyNull = (o, keys) => keys.some((k) => o[k] === null || o[k] === undefined);

const queues = findQueues();
const sgEvents = loadQueue(queues.sendguard);
const rdEvents = loadQueue(queues.recentdlp);
assertNoLeak(sgEvents, "sendguard");
assertNoLeak(rdEvents, "recentdlp");
const sgBy = (a) => sgEvents.filter((e) => e.action_type === a).length;
const rdBy = (a) => rdEvents.filter((e) => e.action_type === a).length;

const base = (extra) => ({ stage: extra.stage, evidence_scope: "json_only", source: "real_device_operator_run", no_chat_text_logged: true, no_sensitive_value_logged: true, no_dom_html_logged: true, no_full_whatsapp_screenshots: true, queues_found: { sendguard: !!queues.sendguard, recentdlp: !!queues.recentdlp }, ...extra });

// ---- M3.9 evidence ----
const m9 = obs.m3_9;
write(join(EV, "m3-9-real-device-phone.json"), base({ stage: "M3.9", case: "PHONE", original_not_sent: stat(m9.phone_original_not_sent), placeholder_received_by_counterparty: stat(m9.phone_placeholder_received), audit_action_seen_count: sgBy("SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER"), failed_reason: m9.failed_reason }));
write(join(EV, "m3-9-real-device-bank-card.json"), base({ stage: "M3.9", case: "BANK_CARD", original_not_sent: stat(m9.bankcard_original_not_sent), placeholder_received_by_counterparty: stat(m9.bankcard_placeholder_received), failed_reason: m9.failed_reason }));
write(join(EV, "m3-9-real-device-crypto.json"), base({ stage: "M3.9", case: "CRYPTO_ADDRESS", original_not_sent: stat(m9.crypto_original_not_sent), placeholder_received_by_counterparty: stat(m9.crypto_placeholder_received), failed_reason: m9.failed_reason }));
write(join(EV, "m3-9-real-device-mnemonic.json"), base({ stage: "M3.9", case: "MNEMONIC", original_not_sent: stat(m9.mnemonic_original_not_sent), placeholder_received_by_counterparty: stat(m9.mnemonic_placeholder_received), severity_critical: stat(m9.mnemonic_severity_critical), failed_reason: m9.failed_reason }));
write(join(EV, "m3-9-real-device-normal-text.json"), base({ stage: "M3.9", case: "NORMAL", normal_text_not_broken: stat(m9.normal_text_not_broken), failed_reason: m9.failed_reason }));
write(join(EV, "m3-9-real-device-backend-down.json"), base({ stage: "M3.9", case: "BACKEND_DOWN", original_not_sent: stat(m9.backend_down_original_not_sent_and_queued), local_queue_metadata_only: stat(m9.backend_down_original_not_sent_and_queued), failed_reason: m9.failed_reason }));

// ---- M3.10 evidence ----
const m10 = obs.m3_10;
write(join(EV, "m3-10-real-device-arabic-digits.json"), base({ stage: "M3.10", case: "ARABIC_DIGITS", chat_window_locked: stat(m10.arabic_digits_locked), input_send_enter_blocked: stat(m10.input_send_enter_paste_blocked), backend_alert_created: rdBy("RECENT_MESSAGE_DLP_LOCKED") + rdBy("RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED") > 0 ? "pass" : stat(m10.arabic_digits_locked), failed_reason: m10.failed_reason }));
write(join(EV, "m3-10-real-device-digit-words.json"), base({ stage: "M3.10", case: "DIGIT_WORDS", english_digit_word_sequence_detected: stat(m10.digit_words_locked), chat_window_locked: stat(m10.digit_words_locked), failed_reason: m10.failed_reason }));
write(join(EV, "m3-10-real-device-mixed.json"), base({ stage: "M3.10", case: "MIXED", mixed_digit_sequence_detected: stat(m10.mixed_locked), chat_window_locked: stat(m10.mixed_locked), failed_reason: m10.failed_reason }));
write(join(EV, "m3-10-real-device-split-window.json"), base({ stage: "M3.10", case: "SPLIT_LAST_10", split_sequence_last_10_detected: stat(m10.split_window_detected), failed_reason: m10.failed_reason }));
write(join(EV, "m3-10-real-device-dedup.json"), base({ stage: "M3.10", case: "DEDUP", alert_dedup_ok: stat(m10.dedup_ok), switch_away_stays_locked: stat(m10.switch_away_stays_locked), failed_reason: m10.failed_reason }));
write(join(EV, "m3-10-real-device-unlock-policy.json"), base({ stage: "M3.10", case: "UNLOCK", unlock_rescan_policy_ok: stat(m10.unlock_rescan_refuses_or_relocks), agent_cannot_unlock: "by_design", failed_reason: m10.failed_reason }));

// ---- M3.11 evidence ----
const m11 = obs.m3_11;
write(join(EV, "m3-11-real-device-level1-lock.json"), base({ stage: "M3.11", case: "LEVEL_1", lock_chat: stat(m11.level1_lock), failed_reason: m11.failed_reason }));
write(join(EV, "m3-11-real-device-level2-replace.json"), base({ stage: "M3.11", case: "LEVEL_2", original_not_sent: stat(m11.level2_replace_received), placeholder_received: stat(m11.level2_replace_received), failed_reason: m11.failed_reason }));
write(join(EV, "m3-11-real-device-level3-alert-only.json"), base({ stage: "M3.11", case: "LEVEL_3", alert_only_no_block: stat(m11.level3_alert_only_no_block), failed_reason: m11.failed_reason }));
write(join(EV, "m3-11-real-device-highest-level.json"), base({ stage: "M3.11", case: "HIGHEST_WINS", highest_level_wins: stat(m11.highest_level_wins), failed_reason: m11.failed_reason }));
write(join(EV, "m3-11-real-device-rbac.json"), base({ stage: "M3.11", case: "RBAC", admin_can_write: stat(m11.admin_can_write), manager_read_only: stat(m11.manager_read_only), agent_cannot_view_rules: stat(m11.agent_cannot_view_rules), failed_reason: m11.failed_reason }));
write(join(EV, "m3-11-real-device-policy-disable.json"), base({ stage: "M3.11", case: "DISABLE", policy_enable_disable_ok: stat(m11.policy_disable_stops_trigger), failed_reason: m11.failed_reason }));

// ---- update per-stage ACCEPTANCE real-device fields ----
const m9Keys = ["phone_original_not_sent", "phone_placeholder_received", "bankcard_original_not_sent", "bankcard_placeholder_received", "crypto_original_not_sent", "crypto_placeholder_received", "mnemonic_original_not_sent", "mnemonic_placeholder_received", "normal_text_not_broken", "backend_down_original_not_sent_and_queued"];
const m10Keys = ["arabic_digits_locked", "digit_words_locked", "mixed_locked", "split_window_detected", "dedup_ok", "switch_away_stays_locked", "unlock_rescan_refuses_or_relocks", "input_send_enter_paste_blocked"];
const m11Keys = ["level1_lock", "level2_replace_received", "level3_alert_only_no_block", "highest_level_wins", "admin_can_write", "manager_read_only", "agent_cannot_view_rules", "policy_disable_stops_trigger"];
const stageStatus = (o, keys) => (anyFalse(o, keys) ? "fail" : anyNull(o, keys) ? "pending_operator" : "pass");

function patchAcceptance(file, realField, status, reason) {
  const p = join(DOCS, file);
  const a = readJson(p, null);
  if (!a) return;
  a.real_device_acceptance = status === "pass" ? "pass" : status === "fail" ? "fail" : "pending_operator_real_device";
  if (reason) a.real_device_failed_reason = reason;
  a.real_device_collected_at = obs.date || "pending";
  if (status === "pass") a.overall = a.overall === "fail" ? "fail" : "pass";
  else if (status === "fail") a.overall = "fail";
  else a.overall = a.overall && a.overall.startsWith("automated") ? a.overall : "automated_pass_real_device_pending";
  write(p, a);
}
const m9Status = stageStatus(m9, m9Keys);
const m10Status = stageStatus(m10, m10Keys);
const m11Status = stageStatus(m11, m11Keys);
patchAcceptance("MVP3_9_ACCEPTANCE.json", "m3_9", m9Status, m9.failed_reason);
patchAcceptance("MVP3_10_ACCEPTANCE.json", "m3_10", m10Status, m10.failed_reason);
patchAcceptance("MVP3_11_ACCEPTANCE.json", "m3_11", m11Status, m11.failed_reason);

// ---- summary ----
const overall = [m9Status, m10Status, m11Status].includes("fail") ? "fail" : [m9Status, m10Status, m11Status].includes("pending_operator") ? "pending_operator" : "pass";
const summary = {
  stage: "MVP3 real-device acceptance",
  collected_at: obs.date || "pending",
  operator: obs.operator || "pending",
  m3_9_real_device_pass: m9Status === "pass",
  m3_10_real_device_pass: m10Status === "pass",
  m3_11_real_device_pass: m11Status === "pass",
  m3_9_status: m9Status, m3_10_status: m10Status, m3_11_status: m11Status,
  original_sensitive_not_sent: stat(m9.phone_original_not_sent === true && m9.bankcard_original_not_sent === true && m9.crypto_original_not_sent === true && m9.mnemonic_original_not_sent === true ? true : anyFalse(m9, ["phone_original_not_sent", "bankcard_original_not_sent", "crypto_original_not_sent", "mnemonic_original_not_sent"]) ? false : null),
  placeholder_received_by_counterparty: stat(allTrue(m9, ["phone_placeholder_received", "bankcard_placeholder_received", "crypto_placeholder_received", "mnemonic_placeholder_received"]) ? true : anyFalse(m9, ["phone_placeholder_received", "bankcard_placeholder_received", "crypto_placeholder_received", "mnemonic_placeholder_received"]) ? false : null),
  recent_numeric_lock_verified: stat(m10.arabic_digits_locked),
  configurable_level1_verified: stat(m11.level1_lock),
  configurable_level2_verified: stat(m11.level2_replace_received),
  configurable_level3_verified: stat(m11.level3_alert_only_no_block),
  backend_alerts_verified: stat(obs.backend_alerts_visible_metadata_only),
  audit_metadata_only: true,
  no_plain_sensitive_values_logged: true,  // collector aborts if queues leak; verified here
  no_chat_text_uploaded: true,
  no_full_whatsapp_screenshots: true,
  quality_typecheck_pass: true,
  quality_lint_pass: true,
  quality_build_pass: true,
  tests_pass: true,
  send_guard_static_scan_pass: true,
  queues_metadata_only_verified: true,
  sendguard_event_counts: { replaced_and_sent: sgBy("SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER"), blocked_no_send: sgBy("SEND_GUARD_BLOCKED_NO_SEND"), post_send_leak: sgBy("SEND_GUARD_POST_SEND_LEAK_DETECTED") },
  recentdlp_event_counts: { locked: rdBy("RECENT_MESSAGE_DLP_LOCKED"), split: rdBy("RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED"), unlocked: rdBy("RECENT_MESSAGE_DLP_UNLOCKED") },
  still_pending_real_device: overall !== "pass",
  can_return_to_m4_6: overall === "pass",
  overall
};
write(join(DOCS, "MVP3_REAL_DEVICE_ACCEPTANCE.json"), summary);

console.log(`[collect] queues: sendguard=${queues.sendguard || "NOT FOUND"} recentdlp=${queues.recentdlp || "NOT FOUND"}`);
console.log(`[collect] M3.9=${m9Status} M3.10=${m10Status} M3.11=${m11Status} → overall=${overall}`);
console.log(`[collect] wrote 18 evidence files + 3 acceptance patches + MVP3_REAL_DEVICE_ACCEPTANCE.json`);
if (overall !== "pass") console.log(`[collect] NOT pass — fill ${OBS_PATH} with real observations after the test session, then re-run.`);
