/**
 * Telegram Recent Message DLP — 对齐 WA recent-message-dlp。
 * 最近窗口数字序列风险 → 锁定会话 + metadata 报警；Admin 解锁 acknowledge；主进程 drain → audit。
 */
import { hashStr } from "./wa-visible-redaction.js";
import {
  detectNumericRisk,
  aggregateRecentRisk,
  stripRecentDlpTimeNoise,
  RECENT_WINDOW_SIZE,
  ENGLISH_NUMBER_WORDS,
  RECENT_DLP_THRESHOLD
} from "./numeric-sequence-detector.js";
import type { AggregateRisk } from "./numeric-sequence-detector.js";
import {
  TG_CONV_ROOT_SELS,
  TG_MSG_SELS,
  TG_TEXT_SELS,
  TG_COMPOSE_SELS,
  TG_SEND_SELS,
  firstHit,
  getTgConversationRoot,
  findTgMessageBubbles,
  getTgBubbleTextContainer,
  sanitizeTgMessagePlainText,
  readTgBubbleText,
  isTgOutgoingBubble,
  isTgFileOrVideoBubble
} from "./tg-adapter.js";
import { serializeForInjection } from "./injection-serialize.js";
import { localizeInjectionSource } from "./ui-locale.js";

const inj = serializeForInjection;

export const TG_RECENT_DLP_VERSION = "tg-recent-dlp-2.0.1";

interface TgRecentDlpMetadata {
  platform: string;
  tenant_id: string;
  user_id: string;
  role: string;
  account_env_id: string;
  conversation_fingerprint_hash: string;
  recent_window_size: number;
  risk_types: string[];
  digit_unit_count: number;
  arabic_digit_count: number;
  english_digit_word_count: number;
  mixed_digit_count: number;
  message_count_involved: number;
  message_fingerprint_hashes: string[];
  severity: string;
  locked: boolean;
  action_type: string;
  reason_code: string;
  policy_rule_ids?: string[];
  policy_levels?: string[];
  policy_action?: string;
  policy_counts?: Record<string, number>;
  sensitive_types?: string[];
  sensitive_counts?: Record<string, number>;
  risk_hash?: string;
  trigger_text?: string;
  pending_exclusion_message_ids?: string[];
  ai_review_message?: {
    message_id: string;
    conversation_id: string;
    sender_id: string;
    text: string;
    sent_at: string;
  };
  ai_review_history?: Array<{
    message_id: string;
    conversation_id: string;
    sender_id: string;
    text: string;
    sent_at: string;
  }>;
  no_chat_text_logged: boolean;
  no_sensitive_value_logged: true;
  timestamp: string;
}

interface TgRecentWindowPolicyRef {
  id: string;
  threshold?: number;
  windowSize?: number;
  level?: string;
}

export interface TgRecentDlpInstallOpts {
  autoLock?: boolean;
  ctx?: TgRecentDlpCtx;
  threshold?: number;
  windowSize?: number;
  recentPolicies?: TgRecentWindowPolicyRef[];
  excludedMessageIds?: string[];
  modelReviewEnabled?: boolean;
}

interface TgRecentDlpCtx {
  user_id?: string;
  role?: string;
  tenant_id?: string;
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
}

interface TgRecentDlpStore {
  installed: boolean;
  enabled: boolean;
  version: string;
  locked: boolean;
  autoLock: boolean;
  ctx: TgRecentDlpCtx;
  lastRiskHash: string | null;
  lastAlertHash: string | null;
  lockRiskTypes: string[];
  lockReason: string | null;
  events: TgRecentDlpMetadata[];
  pendingAlertCount: number;
  lockCount: number;
  alertCount: number;
  dedupSkippedCount: number;
  blockedInput: number;
  blockedPaste: number;
  blockedCopy: number;
  blockedClick: number;
  guardHandler: ((e: Event) => void) | null;
  boundEvents: string[];
  observer: MutationObserver | null;
  observerTimer: ReturnType<typeof setTimeout> | null;
  overlayEl: Element | null;
  lastScan: {
    risk_detected: boolean;
    risk_types: string[];
    digit_unit_count: number;
    message_count_involved: number;
  } | null;
  acknowledgedRisks: string[];
  acknowledgedRiskScopes: {
    conv_key: string;
    message_fingerprint_hashes: string[];
    digit_unit_count?: number;
    bubble_count?: number;
    max_mid?: number;
  }[];
  dlpThreshold: number;
  dlpWindowSize: number;
  recentPolicies: TgRecentWindowPolicyRef[];
  lastAppliedAgg: AggregateRisk | null;
  excludedMessageIds: string[];
  modelReviewEnabled: boolean;
  aiReviewPending: boolean;
  aiReviewBlockedText: string | null;
  lastSuppressReason:
    | "none"
    | "acknowledged_risk"
    | "duplicate_risk_hash"
    | "policy_not_matched"
    | "auto_lock_disabled"
    | "takeover_mask_active"
    | "send_time_only";
  lastPolicyMatch: TgRecentWindowPolicyMatch | null;
}

const LOCK_GUARD_EVENTS = [
  "keydown",
  "keypress",
  "beforeinput",
  "input",
  "paste",
  "copy",
  "pointerdown",
  "mousedown",
  "click"
];

export function ensureTgRecentDlpStore(): TgRecentDlpStore {
  const w = window as unknown as { __hxTgRecentDlp?: TgRecentDlpStore };
  if (!w.__hxTgRecentDlp) {
    w.__hxTgRecentDlp = {
      installed: false,
      enabled: false,
      version: TG_RECENT_DLP_VERSION,
      locked: false,
      autoLock: true,
      ctx: {},
      lastRiskHash: null,
      lastAlertHash: null,
      lockRiskTypes: [],
      lockReason: null,
      events: [],
      pendingAlertCount: 0,
      lockCount: 0,
      alertCount: 0,
      dedupSkippedCount: 0,
      blockedInput: 0,
      blockedPaste: 0,
      blockedCopy: 0,
      blockedClick: 0,
      guardHandler: null,
      boundEvents: [],
      observer: null,
      observerTimer: null,
      overlayEl: null,
      lastScan: null,
      acknowledgedRisks: [],
      acknowledgedRiskScopes: [],
      dlpThreshold: RECENT_DLP_THRESHOLD,
      dlpWindowSize: RECENT_WINDOW_SIZE,
      recentPolicies: [],
      lastAppliedAgg: null,
      excludedMessageIds: [],
      modelReviewEnabled: false,
      aiReviewPending: false,
      aiReviewBlockedText: null,
      lastSuppressReason: "none",
      lastPolicyMatch: null
    };
  }
  if (w.__hxTgRecentDlp && w.__hxTgRecentDlp.lastAppliedAgg === undefined) {
    w.__hxTgRecentDlp.lastAppliedAgg = null;
  }
  if (w.__hxTgRecentDlp && !Array.isArray(w.__hxTgRecentDlp.excludedMessageIds)) {
    w.__hxTgRecentDlp.excludedMessageIds = [];
  }
  if (w.__hxTgRecentDlp && w.__hxTgRecentDlp.modelReviewEnabled === undefined) {
    w.__hxTgRecentDlp.modelReviewEnabled = false;
  }
  if (w.__hxTgRecentDlp && w.__hxTgRecentDlp.aiReviewPending === undefined) {
    w.__hxTgRecentDlp.aiReviewPending = false;
  }
  if (w.__hxTgRecentDlp && w.__hxTgRecentDlp.aiReviewBlockedText === undefined) {
    w.__hxTgRecentDlp.aiReviewBlockedText = null;
  }
  return w.__hxTgRecentDlp;
}

const MAX_EXCLUDED_MESSAGE_IDS = 50;

function readTgBubbleMessageId(bubble: Element): string {
  try {
    const own = bubble.getAttribute && bubble.getAttribute("data-mid");
    if (own) return String(own);
    const host = bubble.closest ? bubble.closest("[data-mid]") : null;
    if (host && host.getAttribute) {
      const hid = host.getAttribute("data-mid") || "";
      if (hid) return String(hid);
    }
    const inner = bubble.querySelector && bubble.querySelector("[data-mid]");
    if (inner && inner.getAttribute) return String(inner.getAttribute("data-mid") || "");
  } catch {
    /* */
  }
  return "";
}

/** 无平台 data-mid 时：用正文指纹作稳定豁免键（不可逆；仅用于豁免匹配）。 */
function syntheticTgExclusionId(text: string): string {
  const t = String(text || "").trim();
  if (!t) return "";
  return "hxfp:" + hashStr("tgexcl|" + t);
}

function exclusionIdForTgOutgoing(bubble: Element, text: string): string {
  const platformId = readTgBubbleMessageId(bubble) || "";
  if (platformId) return platformId;
  return syntheticTgExclusionId(text);
}

function getRoot(): Element | null {
  return getTgConversationRoot(document) || document.querySelector("#column-center") || document.body;
}

const TG_TAKEOVER_OVERLAY_ID = "hx-tg-takeover-mask-overlay";
const TG_TAKEOVER_BANNER_ID = "hx-tg-takeover-admin-banner";
const TG_RECENT_DLP_UI_ANCESTORS =
  "#" + TG_TAKEOVER_OVERLAY_ID + ", #" + TG_TAKEOVER_BANNER_ID + ", [data-hx-tg-lock-ui], [data-hx-tg-takeover-locked]";

function isTgRecentDlpExcludedElement(el: Element): boolean {
  try {
    if (!el || !(el instanceof Element)) return true;
    if (el.id === TG_TAKEOVER_OVERLAY_ID || el.id === TG_TAKEOVER_BANNER_ID) return true;
    if (el.closest && el.closest(TG_RECENT_DLP_UI_ANCESTORS)) return true;
    // 文件/视频气泡：文件名常含长数字（如 13408025934.txt），不得计入最近10窗口
    if (isTgFileOrVideoBubble(el)) return true;
  } catch {
    return true;
  }
  return false;
}

function isTgTakeoverTargetMaskActive(): boolean {
  try {
    return !!document.getElementById(TG_TAKEOVER_OVERLAY_ID);
  } catch {
    return false;
  }
}

function messageTextOf(bubble: Element): string {
  if (isTgRecentDlpExcludedElement(bubble)) return "";
  return readTgBubbleText(bubble);
}

function listTgOutgoingBubbles(): Element[] {
  const bubbles = findTgMessageBubbles(document).filter((b) => !isTgRecentDlpExcludedElement(b));
  const out: Element[] = [];
  for (const b of bubbles) {
    if (isTgOutgoingBubble(b)) out.push(b);
  }
  return out;
}

/** 最近 N 条自己发出的消息正文。对方消息不计入窗口。已豁免 data-mid 跳过。 */
export function readTgRecentMessages(): string[] {
  return readTgRecentOutgoingEntries().map((e) => e.text);
}

export function readTgRecentOutgoingEntries(): { id: string; text: string }[] {
  const bubbles = listTgOutgoingBubbles();
  if (!bubbles.length) return [];
  const store = ensureTgRecentDlpStore();
  const windowSize = store.dlpWindowSize || RECENT_WINDOW_SIZE;
  const excluded = store.excludedMessageIds || [];
  const entries: { id: string; text: string }[] = [];
  for (const b of bubbles) {
    const txt = messageTextOf(b);
    if (!txt) continue;
    const id = exclusionIdForTgOutgoing(b, txt);
    if (id && excluded.indexOf(id) >= 0) continue;
    entries.push({ id, text: txt });
  }
  return entries.slice(-windowSize);
}

/** 解锁快照：窗口内**含数字单元**的出站气泡 id（纯文字不豁免）。 */
export function snapshotTgRecentOutgoingMessageIds(): string[] {
  return snapshotTgRecentOutgoingExclusionState().excluded_message_ids;
}

export function snapshotTgRecentOutgoingExclusionState(): {
  excluded_message_ids: string[];
  outgoing_rows: number;
  digit_bubbles: number;
  digit_without_platform_id: number;
  conversation_key: string;
  conversation_fingerprint_hash: string;
  account_env_id: string;
  platform: "telegram";
} {
  const store = ensureTgRecentDlpStore();
  const windowSize = tgRecentDlpWindowSize();
  const bubbles = listTgOutgoingBubbles().slice(-windowSize);
  const ids: string[] = [];
  let digitBubbles = 0;
  let digitWithoutPlatformId = 0;
  for (const b of bubbles) {
    const txt = messageTextOf(b);
    if (!txt) continue;
    if (detectNumericRisk(txt).digit_unit_count <= 0) continue;
    digitBubbles += 1;
    const platformId = readTgBubbleMessageId(b) || "";
    if (!platformId) digitWithoutPlatformId += 1;
    const id = exclusionIdForTgOutgoing(b, txt);
    if (!id) continue;
    if (ids.indexOf(id) < 0) ids.push(id);
  }
  const ctxHash =
    (store.ctx && store.ctx.conversation_fingerprint_hash) || currentConversationKey();
  return {
    excluded_message_ids: ids,
    outgoing_rows: bubbles.length,
    digit_bubbles: digitBubbles,
    digit_without_platform_id: digitWithoutPlatformId,
    conversation_key: currentConversationKey(),
    conversation_fingerprint_hash: ctxHash,
    account_env_id: (store.ctx && store.ctx.account_env_id) || "",
    platform: "telegram"
  };
}

export function mergeTgExcludedMessageIds(ids: string[]): string[] {
  const store = ensureTgRecentDlpStore();
  if (!store.excludedMessageIds) store.excludedMessageIds = [];
  for (let i = 0; i < (ids || []).length; i++) {
    const id = String(ids[i] || "").trim();
    if (!id) continue;
    if (store.excludedMessageIds.indexOf(id) < 0) store.excludedMessageIds.push(id);
  }
  while (store.excludedMessageIds.length > MAX_EXCLUDED_MESSAGE_IDS) store.excludedMessageIds.shift();
  return store.excludedMessageIds.slice();
}

export function setTgExcludedMessageIds(ids: string[]): string[] {
  const store = ensureTgRecentDlpStore();
  const next: string[] = [];
  for (let i = 0; i < (ids || []).length; i++) {
    const id = String(ids[i] || "").trim();
    if (!id) continue;
    if (next.indexOf(id) < 0) next.push(id);
  }
  store.excludedMessageIds =
    next.length > MAX_EXCLUDED_MESSAGE_IDS ? next.slice(next.length - MAX_EXCLUDED_MESSAGE_IDS) : next;
  return store.excludedMessageIds.slice();
}

function currentConversationKey(): string {
  try {
    const store = ensureTgRecentDlpStore();
    const ctxHash = store.ctx && store.ctx.conversation_fingerprint_hash;
    if (ctxHash) return hashStr("tg-conv|ctx|" + ctxHash);
  } catch {
    /* */
  }
  let title = "";
  try {
    const el =
      document.querySelector("#column-center .sidebar-header .peer-title") ||
      document.querySelector("#column-center .chat-info .peer-title") ||
      document.querySelector(".chat-info-container .peer-title");
    title = (el?.textContent || "").trim();
  } catch {
    title = "";
  }
  const peer =
    document.querySelector(".chat.active, #column-center .chat")?.getAttribute("data-peer-id") || "";
  return hashStr("tg-conv|" + (peer || title || "tg"));
}

function riskTypeLabels(types: string[]): string[] {
  const map: Record<string, string> = {
    PHONE_LIKE_SEQUENCE: "手机号疑似",
    DIGIT_WORD_SEQUENCE: "数字词疑似",
    MIXED_DIGIT_SEQUENCE: "混合数字疑似",
    SPLIT_NUMERIC_SEQUENCE_LAST_10: "拆分号码疑似",
    NUMERIC_SEQUENCE: "数字序列疑似"
  };
  const out: string[] = [];
  for (const t of types) {
    const label = map[t] || "数字序列疑似";
    if (out.indexOf(label) < 0) out.push(label);
  }
  return out;
}

function actionTypeFor(agg: AggregateRisk): string {
  if (agg.risk_types.indexOf("SPLIT_NUMERIC_SEQUENCE_LAST_10") >= 0) {
    return "RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED";
  }
  if (agg.risk_types.indexOf("MIXED_DIGIT_SEQUENCE") >= 0) {
    return "RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED";
  }
  if (agg.risk_types.indexOf("DIGIT_WORD_SEQUENCE") >= 0) {
    return "RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED";
  }
  return "RECENT_MESSAGE_DLP_LOCKED";
}

function tgRecentDlpThreshold(): number {
  const store = ensureTgRecentDlpStore();
  return store.dlpThreshold > 0 ? store.dlpThreshold : RECENT_DLP_THRESHOLD;
}

function tgRecentDlpWindowSize(): number {
  const store = ensureTgRecentDlpStore();
  return store.dlpWindowSize > 0 ? store.dlpWindowSize : RECENT_WINDOW_SIZE;
}

function readTgRecentDlpComposeText(): string {
  const composeSels = TG_COMPOSE_SELS;
  for (const s of composeSels) {
    try {
      const el = document.querySelector(s);
      if (!el) continue;
      const h = el as HTMLElement;
      const t = (h.innerText != null ? h.innerText : el.textContent) || "";
      if (t.trim()) return t;
    } catch {
      /* */
    }
  }
  return "";
}

interface TgRecentWindowPolicyMatch {
  ids: string[];
  levels: string[];
  highestLevel: "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY" | "none";
  policyAction: "lock_chat" | "replace_with_placeholder" | "alert_only" | "none";
}

const TG_RECENT_POLICY_LEVEL_RANK: Record<string, number> = {
  LEVEL_1_LOCK_CHAT: 3,
  LEVEL_2_REPLACE_AND_ALERT: 2,
  LEVEL_3_ALERT_ONLY: 1
};

function normalizeTgRecentPolicyLevel(level: string | undefined): TgRecentWindowPolicyMatch["highestLevel"] {
  if (level === "LEVEL_2_REPLACE_AND_ALERT" || level === "LEVEL_3_ALERT_ONLY" || level === "LEVEL_1_LOCK_CHAT") {
    return level;
  }
  return "LEVEL_1_LOCK_CHAT";
}

function tgPolicyActionForLevel(level: TgRecentWindowPolicyMatch["highestLevel"]): TgRecentWindowPolicyMatch["policyAction"] {
  if (level === "LEVEL_1_LOCK_CHAT") return "lock_chat";
  if (level === "LEVEL_2_REPLACE_AND_ALERT") return "replace_with_placeholder";
  if (level === "LEVEL_3_ALERT_ONLY") return "alert_only";
  return "none";
}

function evaluateTgRecentWindowPolicies(agg: AggregateRisk): TgRecentWindowPolicyMatch {
  const store = ensureTgRecentDlpStore();
  const policies = store.recentPolicies || [];
  const ids: string[] = [];
  const levels: string[] = [];
  let bestRank = 0;
  let highestLevel: TgRecentWindowPolicyMatch["highestLevel"] = "none";
  for (const p of policies) {
    const th = typeof p.threshold === "number" && p.threshold > 0 ? p.threshold : tgRecentDlpThreshold();
    if (agg.digit_unit_count < th) continue;
    ids.push(p.id);
    const lv = normalizeTgRecentPolicyLevel(p.level);
    if (levels.indexOf(lv) < 0) levels.push(lv);
    const r = TG_RECENT_POLICY_LEVEL_RANK[lv] || 0;
    if (r > bestRank) {
      bestRank = r;
      highestLevel = lv;
    }
  }
  return { ids, levels, highestLevel, policyAction: tgPolicyActionForLevel(highestLevel) };
}

function matchTgRecentWindowPolicyIds(agg: AggregateRisk): string[] {
  return evaluateTgRecentWindowPolicies(agg).ids;
}

function collectTgRecentDlpTriggerText(msgs: string[]): string {
  const threshold = tgRecentDlpThreshold();
  const parts: string[] = [];
  const compose = readTgRecentDlpComposeText().trim();
  if (compose) parts.push("[输入框] " + compose);
  for (const msg of msgs) {
    const d = detectNumericRisk(msg, threshold);
    if (d.digit_unit_count <= 0 && !d.risk_detected) continue;
    const t = (msg || "").trim();
    if (!t) continue;
    const dup = parts.some((p) => p === t || p.endsWith(t));
    if (!dup) parts.push(t);
  }
  return parts.join("\n").slice(0, 4096);
}

function collectTgRecentDlpSendTriggerText(priorMsgs: string[], blockedCompose: string): string {
  const parts: string[] = [];
  for (let i = 0; i < priorMsgs.length; i++) {
    const t = (priorMsgs[i] || "").trim();
    if (!t) continue;
    parts.push("[已发送" + String(i + 1) + "] " + t);
  }
  const blocked = (blockedCompose || "").trim();
  if (blocked) parts.push("[阻止发送] " + blocked);
  return parts.join("\n").slice(0, 4096);
}

export interface TgRecentWindowAtSendResult {
  hit: boolean;
  blocked: boolean;
  locked: boolean;
  digit_unit_count: number;
  threshold: number;
  risk_hash: string;
  matched_policy_ids: string[];
  highest_level: string;
  reason_code: string;
  prior_message_count: number;
  pending_exclusion_message_ids?: string[];
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
  ai_review_pending?: boolean;
}

export function checkAndApplyTgRecentWindowAtSend(composeText: string): TgRecentWindowAtSendResult {
  const store = ensureTgRecentDlpStore();
  const threshold = tgRecentDlpThreshold();
  const empty: TgRecentWindowAtSendResult = {
    hit: false,
    blocked: false,
    locked: !!store.locked,
    digit_unit_count: 0,
    threshold,
    risk_hash: "",
    matched_policy_ids: [],
    highest_level: "none",
    reason_code: "below_threshold",
    prior_message_count: 0
  };
  if (!store.enabled || !(store.recentPolicies || []).length) return empty;
  if (isTgTakeoverTargetMaskActive()) {
    return { ...empty, reason_code: "takeover_mask_active" };
  }
  if (store.aiReviewPending) {
    return {
      ...empty,
      hit: true,
      blocked: true,
      locked: false,
      ai_review_pending: true,
      reason_code: "ai_review_pending",
      risk_hash: store.lastRiskHash || "",
      matched_policy_ids: (store.recentPolicies || []).map((p) => p.id)
    };
  }
  const compose = (composeText || "").trim();
  if (!compose) return empty;

  const priorEntries = readTgRecentOutgoingEntries();
  const prior = priorEntries.map((e) => e.text);
  const combined = prior.concat([compose]);
  const agg = aggregateRecentRisk(combined, {
    threshold,
    windowSize: Math.max(combined.length, tgRecentDlpWindowSize() + 1)
  });
  const match = evaluateTgRecentWindowPolicies(agg);
  store.lastPolicyMatch = match;
  if (!match.ids.length) {
    return {
      ...empty,
      digit_unit_count: agg.digit_unit_count,
      risk_hash: agg.risk_hash,
      prior_message_count: prior.length,
      reason_code: agg.reason_code
    };
  }
  // 发送时不走 risk_hash acknowledge：解锁豁免靠 data-mid；草稿永不豁免。

  if (store.lastAlertHash === agg.risk_hash && store.locked) {
    store.dedupSkippedCount = (store.dedupSkippedCount || 0) + 1;
    store.lastSuppressReason = "duplicate_risk_hash";
    const snapDup = snapshotTgRecentOutgoingExclusionState();
    return {
      hit: true,
      blocked: true,
      locked: true,
      digit_unit_count: agg.digit_unit_count,
      threshold,
      risk_hash: agg.risk_hash,
      matched_policy_ids: match.ids,
      highest_level: match.highestLevel,
      reason_code: "duplicate_risk_hash",
      prior_message_count: prior.length,
      pending_exclusion_message_ids: snapDup.excluded_message_ids,
      account_env_id: snapDup.account_env_id || (store.ctx && store.ctx.account_env_id) || "",
      conversation_fingerprint_hash: snapDup.conversation_fingerprint_hash
    };
  }

  const triggerText = collectTgRecentDlpSendTriggerText(prior, compose);
  store.lastRiskHash = agg.risk_hash;
  store.lastAppliedAgg = agg;
  store.lastAlertHash = agg.risk_hash;
  store.lastSuppressReason = "none";
  store.lastScan = {
    risk_detected: agg.risk_detected,
    risk_types: agg.risk_types,
    digit_unit_count: agg.digit_unit_count,
    message_count_involved: agg.message_count_involved
  };

  if (match.highestLevel === "LEVEL_1_LOCK_CHAT" && store.modelReviewEnabled) {
    applyTgAiReviewPending(agg, match, compose, priorEntries, triggerText);
  } else if (match.highestLevel === "LEVEL_1_LOCK_CHAT") {
    applyTgRecentWindowLock(agg, match, triggerText);
  } else {
    recordDlpEvent(
      store,
      buildTgRecentDlpMetadata(agg, tgRecentWindowActionType(agg, match), store, {
        triggerText,
        locked: false,
        policyMatch: match
      })
    );
  }

  const snap = snapshotTgRecentOutgoingExclusionState();
  return {
    hit: true,
    blocked: true,
    locked: !!store.locked,
    digit_unit_count: agg.digit_unit_count,
    threshold,
    risk_hash: agg.risk_hash,
    matched_policy_ids: match.ids,
    highest_level: match.highestLevel,
    reason_code: store.aiReviewPending ? "ai_review_pending" : agg.reason_code,
    prior_message_count: prior.length,
    pending_exclusion_message_ids: snap.excluded_message_ids,
    account_env_id: snap.account_env_id || (store.ctx && store.ctx.account_env_id) || "",
    conversation_fingerprint_hash: snap.conversation_fingerprint_hash,
    ai_review_pending: !!store.aiReviewPending
  };
}

function bindTgRecentDlpSendHook(): void {
  try {
    (
      window as unknown as { __hxTgRecentDlpCheckAtSend?: typeof checkAndApplyTgRecentWindowAtSend }
    ).__hxTgRecentDlpCheckAtSend = checkAndApplyTgRecentWindowAtSend;
  } catch {
    /* */
  }
}

function buildTgRecentDlpMetadata(
  agg: AggregateRisk,
  actionType: string,
  store: TgRecentDlpStore,
  opts?: {
    triggerText?: string;
    locked?: boolean;
    policyMatch?: TgRecentWindowPolicyMatch;
    pendingExclusionMessageIds?: string[];
  }
): TgRecentDlpMetadata {
  const ctx = store.ctx || {};
  const convHash = ctx.conversation_fingerprint_hash || currentConversationKey();
  const policyMatch = opts?.policyMatch || evaluateTgRecentWindowPolicies(agg);
  const snippet = (opts?.triggerText || "").slice(0, 4096);
  const locked = opts?.locked === true;
  const pendingIds = Array.isArray(opts?.pendingExclusionMessageIds)
    ? opts!.pendingExclusionMessageIds!.map((id) => String(id || "").trim()).filter(Boolean)
    : [];
  return {
    platform: "telegram",
    tenant_id: ctx.tenant_id || "unknown",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash: convHash,
    recent_window_size: agg.recent_window_size,
    risk_types: agg.risk_types,
    digit_unit_count: agg.digit_unit_count,
    arabic_digit_count: agg.arabic_digit_count,
    english_digit_word_count: agg.english_digit_word_count,
    mixed_digit_count: agg.mixed_digit_count,
    message_count_involved: agg.message_count_involved,
    message_fingerprint_hashes: agg.message_fingerprint_hashes,
    severity: agg.severity,
    locked,
    action_type: actionType,
    reason_code: agg.reason_code,
    policy_rule_ids: policyMatch.ids,
    policy_levels: policyMatch.levels.length ? policyMatch.levels : undefined,
    policy_action: policyMatch.policyAction !== "none" ? policyMatch.policyAction : undefined,
    policy_counts: { digit_unit_count: agg.digit_unit_count },
    sensitive_types: agg.risk_types,
    sensitive_counts: { digit_unit_count: agg.digit_unit_count },
    risk_hash: agg.risk_hash,
    trigger_text: snippet || undefined,
    pending_exclusion_message_ids: pendingIds.length ? pendingIds : undefined,
    no_chat_text_logged: !snippet,
    no_sensitive_value_logged: true,
    timestamp: new Date().toISOString()
  };
}

function recordDlpEvent(store: TgRecentDlpStore, meta: TgRecentDlpMetadata): void {
  if (!store.events) store.events = [];
  store.events.push(meta);
  if (store.events.length > 500) store.events.shift();
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
  store.alertCount = (store.alertCount || 0) + 1;
}

export function drainTgRecentDlpEvents(): TgRecentDlpMetadata[] {
  const store = ensureTgRecentDlpStore();
  const out = store.events ? store.events.slice() : [];
  store.events = [];
  store.pendingAlertCount = 0;
  return out;
}

function tgRecentDlpGuardHandler(e: Event): void {
  const store = ensureTgRecentDlpStore();
  if (!store.locked) return;
  const t = e.target as Element | null;
  if (t && t.closest && t.closest("[data-hx-tg-lock-ui],[data-hx-ui]")) return;
  const stop = (): void => {
    try {
      e.preventDefault();
      (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
      e.stopPropagation();
    } catch {
      /* */
    }
  };
  if (e.type === "copy") {
    stop();
    store.blockedCopy = (store.blockedCopy || 0) + 1;
    return;
  }
  if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
    const onSend = TG_SEND_SELS.some((s) => {
      try {
        if (!t || !t.closest(s)) return false;
        return !!t.closest("#column-center .chat-input, .chat-input, .new-message-wrapper, .btn-send-container");
      } catch {
        return false;
      }
    });
    if (onSend) {
      stop();
      store.blockedClick = (store.blockedClick || 0) + 1;
    }
    return;
  }
  const inCompose = TG_COMPOSE_SELS.some((s) => {
    try {
      return !!(t && t.closest(s));
    } catch {
      return false;
    }
  });
  const editable = t && t.closest ? t.closest('[contenteditable="true"]') : null;
  if (
    inCompose ||
    (editable && editable.closest("#column-center .chat-input, .chat-input, .new-message-wrapper")) ||
    (e.type === "keydown" && (e as KeyboardEvent).key === "Enter" && inCompose) ||
    e.type === "paste"
  ) {
    stop();
    if (e.type === "paste") store.blockedPaste = (store.blockedPaste || 0) + 1;
    else store.blockedInput = (store.blockedInput || 0) + 1;
  }
}

function installLockGuards(): void {
  const store = ensureTgRecentDlpStore();
  if (store.guardHandler) return;
  const handler = (e: Event): void => tgRecentDlpGuardHandler(e);
  for (const ev of LOCK_GUARD_EVENTS) window.addEventListener(ev, handler, true);
  store.guardHandler = handler;
  store.boundEvents = LOCK_GUARD_EVENTS.slice();
}

function uninstallLockGuards(): void {
  const store = ensureTgRecentDlpStore();
  if (store.guardHandler) {
    for (const ev of store.boundEvents || []) window.removeEventListener(ev, store.guardHandler, true);
    store.guardHandler = null;
    store.boundEvents = [];
  }
}

function hideLockOverlay(): void {
  const store = ensureTgRecentDlpStore();
  if (store.overlayEl) {
    try {
      store.overlayEl.parentNode?.removeChild(store.overlayEl);
    } catch {
      /* */
    }
    store.overlayEl = null;
  }
}

function showLockOverlay(agg: AggregateRisk): void {
  const store = ensureTgRecentDlpStore();
  hideLockOverlay();
  if (!document.body) return;
  const el = document.createElement("div");
  el.setAttribute("data-hx-tg-lock-ui", "1");
  el.setAttribute("role", "alert");
  el.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#2a0d12;color:#ffd7d7;padding:14px 18px;font:13px/1.5 system-ui,-apple-system,sans-serif;border-top:2px solid #ff5470;box-shadow:0 -4px 20px rgba(0,0,0,.4);pointer-events:none;";
  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;font-size:14px;margin-bottom:4px";
  title.textContent = "🔒 当前会话已被安全锁定";
  const body = document.createElement("div");
  body.textContent =
    "发送时检测到：当前内容与最近自己已发出的消息合计疑似敏感数字序列。该条消息已被阻止发送，并暂停该会话的输入和发送。";
  const meta = document.createElement("div");
  meta.style.cssText = "margin-top:6px;opacity:.85;font-size:12px";
  meta.textContent =
    "命中类型：" +
    riskTypeLabels(agg.risk_types).join(" / ") +
    "　处理结果：已锁定　后台报警：" +
    ((store.pendingAlertCount || 0) > 0 ? "待同步" : "已同步") +
    "　解锁方式：联系 Manager / Admin";
  el.appendChild(title);
  el.appendChild(body);
  el.appendChild(meta);
  document.body.appendChild(el);
  store.overlayEl = el;
}

function ackKeyFor(riskHash: string): string {
  return currentConversationKey() + "|" + riskHash;
}

function isSubsetOf(xs: string[], ys: string[]): boolean {
  for (const x of xs || []) {
    if ((ys || []).indexOf(x) < 0) return false;
  }
  return true;
}

function getTgBubbleStats(): { count: number; maxMid: number } {
  const bubbles = listTgOutgoingBubbles();
  let maxMid = 0;
  for (const b of bubbles) {
    const raw = b.getAttribute("data-mid") || "";
    const mid = Number(raw);
    if (Number.isFinite(mid) && mid > maxMid) maxMid = mid;
  }
  return { count: bubbles.length, maxMid };
}

function isAcknowledgedRisk(agg: AggregateRisk): boolean {
  const store = ensureTgRecentDlpStore();
  const convKey = currentConversationKey();
  const stats = getTgBubbleStats();

  const hasEscalatedSinceAck = (scope: {
    digit_unit_count?: number;
    bubble_count?: number;
    max_mid?: number;
  }): boolean => {
    const prevDigits = scope.digit_unit_count ?? 0;
    const prevBubbles = scope.bubble_count ?? 0;
    if (typeof scope.digit_unit_count === "number" && agg.digit_unit_count > prevDigits) return true;
    if (stats.count > prevBubbles) {
      if (agg.risk_detected && agg.digit_unit_count >= prevDigits && prevDigits > 0) return true;
    }
    if (typeof scope.max_mid === "number" && stats.maxMid > scope.max_mid) {
      if (agg.risk_detected && agg.digit_unit_count >= prevDigits && prevDigits > 0) return true;
    }
    return false;
  };

  for (const scope of store.acknowledgedRiskScopes || []) {
    if (scope.conv_key !== convKey) continue;
    if (hasEscalatedSinceAck(scope)) return false;
    if (isSubsetOf(agg.message_fingerprint_hashes || [], scope.message_fingerprint_hashes || [])) return true;
  }

  if (store.acknowledgedRisks && store.acknowledgedRisks.indexOf(ackKeyFor(agg.risk_hash)) >= 0) {
    for (const scope of store.acknowledgedRiskScopes || []) {
      if (scope.conv_key === convKey && hasEscalatedSinceAck(scope)) return false;
    }
    return true;
  }
  return false;
}

function tgRecentWindowActionType(agg: AggregateRisk, match: TgRecentWindowPolicyMatch): string {
  if (match.highestLevel === "LEVEL_3_ALERT_ONLY") return "RECENT_MESSAGE_DLP_ALERT_ONLY";
  if (match.highestLevel === "LEVEL_2_REPLACE_AND_ALERT") return "RECENT_MESSAGE_DLP_LEVEL2_ALERT";
  return actionTypeFor(agg);
}

function applyTgRecentWindowLock(agg: AggregateRisk, match: TgRecentWindowPolicyMatch, triggerText: string): void {
  const store = ensureTgRecentDlpStore();
  const wasLocked = store.locked;
  store.locked = true;
  store.aiReviewPending = false;
  store.lockRiskTypes = agg.risk_types;
  store.lockReason = agg.reason_code;
  store.lastAppliedAgg = agg;
  installLockGuards();
  showLockOverlay(agg);
  if (!wasLocked) store.lockCount = (store.lockCount || 0) + 1;
  const snap = snapshotTgRecentOutgoingExclusionState();
  recordDlpEvent(
    store,
    buildTgRecentDlpMetadata(agg, tgRecentWindowActionType(agg, match), store, {
      triggerText,
      locked: true,
      policyMatch: match,
      pendingExclusionMessageIds: snap.excluded_message_ids
    })
  );
}

function showTgAiReviewOverlay(): void {
  const store = ensureTgRecentDlpStore();
  hideLockOverlay();
  if (!document.body) return;
  const el = document.createElement("div");
  el.setAttribute("data-hx-lock-ui", "1");
  el.setAttribute("data-hx-ai-review-ui", "1");
  el.setAttribute("role", "status");
  el.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#0d1a2a;color:#d7e8ff;padding:14px 18px;font:13px/1.5 system-ui,-apple-system,sans-serif;border-top:2px solid #4a9eff;box-shadow:0 -4px 20px rgba(0,0,0,.4)";
  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;font-size:14px;margin-bottom:4px";
  title.textContent = "AI 检测中…";
  const body = document.createElement("div");
  body.textContent = "最近消息疑似敏感数字序列，正在请求模型判断。发送已暂时锁定，请稍候。";
  el.appendChild(title);
  el.appendChild(body);
  document.body.appendChild(el);
  store.overlayEl = el;
}

function tgAiReviewSendGuardHandler(e: Event): void {
  const store = ensureTgRecentDlpStore();
  if (!store.aiReviewPending || store.locked) return;
  const t = e.target as Element | null;
  if (t && t.closest && t.closest("[data-hx-lock-ui]")) return;
  let isSend = false;
  try {
    if (e.type === "keydown" || e.type === "keypress") {
      const ke = e as KeyboardEvent;
      if (ke.key === "Enter" && !ke.shiftKey) isSend = true;
    } else if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
      if (t && t.closest && TG_SEND_SELS.some((sel) => t.closest(sel))) isSend = true;
    }
  } catch {
    /* */
  }
  if (!isSend) return;
  e.preventDefault();
  if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
    (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
  } else {
    e.stopPropagation();
  }
  store.blockedClick = (store.blockedClick || 0) + 1;
}

function installTgAiReviewSendGuards(): void {
  const store = ensureTgRecentDlpStore();
  if (store.guardHandler) return;
  const handler = (e: Event): void => tgAiReviewSendGuardHandler(e);
  for (const ev of ["keydown", "keypress", "click", "pointerdown", "mousedown"]) {
    window.addEventListener(ev, handler, true);
  }
  store.guardHandler = handler;
  store.boundEvents = ["keydown", "keypress", "click", "pointerdown", "mousedown"];
}

function applyTgAiReviewPending(
  agg: AggregateRisk,
  match: TgRecentWindowPolicyMatch,
  compose: string,
  priorEntries: { id: string; text: string }[],
  triggerText: string
): void {
  const store = ensureTgRecentDlpStore();
  store.aiReviewPending = true;
  store.aiReviewBlockedText = compose;
  store.lastAppliedAgg = agg;
  store.lockRiskTypes = agg.risk_types;
  store.lockReason = "ai_review_pending";
  installTgAiReviewSendGuards();
  showTgAiReviewOverlay();
  const ctx = store.ctx || {};
  const convId = ctx.conversation_fingerprint_hash || currentConversationKey();
  const senderId = ctx.user_id || "desktop-user";
  const prior = priorEntries.slice(-10);
  const stepMs = 2_000;
  const nowMs = Date.now();
  const history = prior.map((e, i) => ({
    message_id: String(e.id || `hist-${i + 1}`).slice(0, 128),
    conversation_id: String(convId).slice(0, 128),
    sender_id: String(senderId).slice(0, 128),
    text: String(e.text || "").slice(0, 4000),
    // Agent 只认「早于当前 message」的 history；同秒会被剔除
    sent_at: new Date(nowMs - (prior.length - i) * stepMs).toISOString()
  }));
  const message = {
    message_id: ("compose-" + String(Date.now())).slice(0, 128),
    conversation_id: String(convId).slice(0, 128),
    sender_id: String(senderId).slice(0, 128),
    text: compose.slice(0, 4000),
    sent_at: new Date(nowMs).toISOString()
  };
  const snap = snapshotTgRecentOutgoingExclusionState();
  const meta = buildTgRecentDlpMetadata(agg, "RECENT_MESSAGE_DLP_AI_REVIEW", store, {
    triggerText,
    locked: false,
    policyMatch: match,
    pendingExclusionMessageIds: snap.excluded_message_ids
  });
  meta.ai_review_message = message;
  meta.ai_review_history = history;
  recordDlpEvent(store, meta);
}

export function clearTgAiReviewPending(): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  const had = !!store.aiReviewPending;
  store.aiReviewPending = false;
  store.aiReviewBlockedText = null;
  if (!store.locked) {
    uninstallLockGuards();
    hideLockOverlay();
  }
  return { cleared: had, locked: !!store.locked, no_chat_text_logged: true };
}

export function takeTgAiReviewBlockedText(): { text: string; taken: boolean } {
  const store = ensureTgRecentDlpStore();
  const text = typeof store.aiReviewBlockedText === "string" ? store.aiReviewBlockedText : "";
  store.aiReviewBlockedText = null;
  return { text, taken: !!text };
}

function handleTgRecentWindowRisk(agg: AggregateRisk, match: TgRecentWindowPolicyMatch): void {
  const store = ensureTgRecentDlpStore();
  if (isAcknowledgedRisk(agg)) {
    store.lastSuppressReason = "acknowledged_risk";
    return;
  }
  if (store.lastAlertHash === agg.risk_hash && (store.locked || match.highestLevel !== "LEVEL_1_LOCK_CHAT")) {
    store.dedupSkippedCount = (store.dedupSkippedCount || 0) + 1;
    store.lastSuppressReason = "duplicate_risk_hash";
    return;
  }
  store.lastSuppressReason = "none";
  store.lastAlertHash = agg.risk_hash;
  const triggerText = collectTgRecentDlpTriggerText(readTgRecentMessages());
  if (match.highestLevel === "LEVEL_1_LOCK_CHAT") {
    applyTgRecentWindowLock(agg, match, triggerText);
    return;
  }
  recordDlpEvent(
    store,
    buildTgRecentDlpMetadata(agg, tgRecentWindowActionType(agg, match), store, {
      triggerText,
      locked: false,
      policyMatch: match
    })
  );
}

function lockChat(agg: AggregateRisk): void {
  const match = evaluateTgRecentWindowPolicies(agg);
  if (!match.ids.length) return;
  handleTgRecentWindowRisk(agg, match);
}

export function scanTgRecentWindow(): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  const msgs = readTgRecentMessages();
  const agg = aggregateRecentRisk(msgs, { threshold: tgRecentDlpThreshold(), windowSize: tgRecentDlpWindowSize() });
  store.lastRiskHash = agg.risk_hash;
  store.lastScan = {
    risk_detected: agg.risk_detected,
    risk_types: agg.risk_types,
    digit_unit_count: agg.digit_unit_count,
    message_count_involved: agg.message_count_involved
  };
  const match = evaluateTgRecentWindowPolicies(agg);
  store.lastPolicyMatch = match;
  // 最近10条改为「发送时」判定；DOM 扫描仅更新诊断。
  if (!match.ids.length) {
    store.lastSuppressReason = "policy_not_matched";
  } else if (isTgTakeoverTargetMaskActive()) {
    store.lastSuppressReason = "takeover_mask_active";
  } else {
    store.lastSuppressReason = "send_time_only";
  }
  return {
    risk_detected: agg.risk_detected,
    risk_types: agg.risk_types,
    digit_unit_count: agg.digit_unit_count,
    message_count_involved: agg.message_count_involved,
    severity: agg.severity,
    locked: store.locked,
    risk_hash: agg.risk_hash,
    reason_code: agg.reason_code,
    matched_policy_ids: match.ids,
    matched_policy_levels: match.levels,
    policy_action: match.policyAction,
    suppress_reason: store.lastSuppressReason,
    auto_apply: false,
    platform: "telegram",
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
}

export function unlockTgRecentDlp(opts?: { role?: string }): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  const role = (opts && opts.role) || (store.ctx && store.ctx.role) || "Agent";
  const liveAgg = aggregateRecentRisk(readTgRecentMessages(), {
    threshold: tgRecentDlpThreshold(),
    windowSize: tgRecentDlpWindowSize()
  });
  const reqAgg =
    store.lastAppliedAgg && store.lastAppliedAgg.risk_hash ? store.lastAppliedAgg : liveAgg;
  recordDlpEvent(store, buildTgRecentDlpMetadata(reqAgg, "RECENT_MESSAGE_DLP_UNLOCK_REQUESTED", store));
  if (role !== "Admin") {
    return { unlocked: false, reason_code: "role_not_allowed", role, platform: "telegram", no_chat_text_logged: true };
  }
  if (reqAgg.risk_detected || store.locked) {
    if (!store.acknowledgedRisks) store.acknowledgedRisks = [];
    const k = ackKeyFor(reqAgg.risk_hash || store.lastRiskHash || "unlock");
    if (store.acknowledgedRisks.indexOf(k) < 0) store.acknowledgedRisks.push(k);
    if (!store.acknowledgedRiskScopes) store.acknowledgedRiskScopes = [];
    const stats = getTgBubbleStats();
    store.acknowledgedRiskScopes.push({
      conv_key: currentConversationKey(),
      message_fingerprint_hashes: reqAgg.message_fingerprint_hashes || [],
      digit_unit_count: reqAgg.digit_unit_count,
      bubble_count: stats.count,
      max_mid: stats.maxMid
    });
    if (store.acknowledgedRiskScopes.length > 100) store.acknowledgedRiskScopes.shift();
  }
  store.locked = false;
  store.lockRiskTypes = [];
  store.lockReason = null;
  store.lastAppliedAgg = null;
  const snap = snapshotTgRecentOutgoingExclusionState();
  const excludedIds = snap.excluded_message_ids;
  mergeTgExcludedMessageIds(excludedIds);
  uninstallLockGuards();
  hideLockOverlay();
  recordDlpEvent(store, buildTgRecentDlpMetadata(reqAgg, "RECENT_MESSAGE_DLP_UNLOCKED", store));
  return {
    unlocked: true,
    reason_code: reqAgg.risk_detected ? "admin_unlocked_acknowledged_risk" : "admin_unlocked",
    role,
    acknowledged_risk: !!reqAgg.risk_detected,
    excluded_message_ids: excludedIds,
    exclusion_digit_without_platform_id: snap.digit_without_platform_id,
    exclusion_digit_bubbles: snap.digit_bubbles,
    exclusion_outgoing_rows: snap.outgoing_rows,
    conversation_key: snap.conversation_key,
    conversation_fingerprint_hash: snap.conversation_fingerprint_hash,
    account_env_id: snap.account_env_id || (store.ctx && store.ctx.account_env_id) || "",
    platform: "telegram",
    no_chat_text_logged: true
  };
}

/** 后台仍有锁定记录时，恢复 TG 本地锁定。 */
export function restoreRemoteTgSessionLock(): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  store.locked = true;
  store.lockReason = store.lockReason || "remote_session_lock";
  installLockGuards();
  const types = store.lockRiskTypes && store.lockRiskTypes.length ? store.lockRiskTypes : store.lastScan?.risk_types || [];
  showLockOverlay({
    risk_detected: true,
    risk_types: types,
    digit_unit_count: store.lastScan?.digit_unit_count || 0,
    arabic_digit_count: 0,
    english_digit_word_count: 0,
    mixed_digit_count: 0,
    max_cluster_digits: 0,
    message_count_involved: store.lastScan?.message_count_involved || 0,
    message_fingerprint_hashes: [],
    recent_window_size: 10,
    severity: "high",
    risk_hash: store.lastRiskHash || "remote_session_lock",
    reason_code: store.lockReason || "remote_session_lock"
  });
  return { restored: true, locked: true, platform: "telegram", no_chat_text_logged: true };
}

export function startTgRecentDlpObserver(): boolean {
  const store = ensureTgRecentDlpStore();
  if (store.observer) return true;
  if (typeof MutationObserver === "undefined") return false;
  const root = getRoot();
  if (!root) return false;
  const obs = new MutationObserver((): void => {
    if (store.observerTimer) return;
    store.observerTimer = setTimeout(() => {
      store.observerTimer = null;
      try {
        if (store.enabled) scanTgRecentWindow();
      } catch {
        /* */
      }
    }, 250);
  });
  obs.observe(root, { childList: true, subtree: true, characterData: true });
  store.observer = obs;
  return true;
}

export function stopTgRecentDlpObserver(): void {
  const store = ensureTgRecentDlpStore();
  if (store.observer) {
    try {
      store.observer.disconnect();
    } catch {
      /* */
    }
    store.observer = null;
  }
  if (store.observerTimer) {
    try {
      clearTimeout(store.observerTimer);
    } catch {
      /* */
    }
    store.observerTimer = null;
  }
}

export function installTgRecentDlp(opts?: TgRecentDlpInstallOpts): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  store.autoLock = !opts || opts.autoLock !== false;
  store.ctx = (opts && opts.ctx) || store.ctx || {};
  store.dlpThreshold =
    typeof opts?.threshold === "number" && opts.threshold > 0 ? opts.threshold : RECENT_DLP_THRESHOLD;
  store.dlpWindowSize =
    typeof opts?.windowSize === "number" && opts.windowSize > 0 ? opts.windowSize : RECENT_WINDOW_SIZE;
  store.recentPolicies = Array.isArray(opts?.recentPolicies)
    ? opts.recentPolicies.slice()
    : (store.recentPolicies || []);
  if (Array.isArray(opts?.excludedMessageIds) && opts.excludedMessageIds.length > 0) {
    mergeTgExcludedMessageIds(opts.excludedMessageIds);
  }
  if (typeof opts?.modelReviewEnabled === "boolean") {
    store.modelReviewEnabled = opts.modelReviewEnabled;
  }
  store.enabled = true;
  store.installed = true;
  bindTgRecentDlpSendHook();
  startTgRecentDlpObserver();
  scanTgRecentWindow();
  return getTgRecentDlpStatus();
}

export function uninstallTgRecentDlp(): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  store.enabled = false;
  store.installed = false;
  store.locked = false;
  store.aiReviewPending = false;
  store.aiReviewBlockedText = null;
  stopTgRecentDlpObserver();
  uninstallLockGuards();
  hideLockOverlay();
  return getTgRecentDlpStatus();
}

export function getTgRecentDlpStatus(): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  return {
    enabled: !!store.enabled,
    installed: !!store.installed,
    version: store.version,
    locked: !!store.locked,
    auto_lock: !!store.autoLock,
    lock_risk_types: store.lockRiskTypes || [],
    lock_reason: store.lockReason || null,
    model_review_enabled: !!store.modelReviewEnabled,
    ai_review_pending: !!store.aiReviewPending,
    recent_window_size: tgRecentDlpWindowSize(),
    dlp_threshold: tgRecentDlpThreshold(),
    recent_policy_count: (store.recentPolicies || []).length,
    excluded_message_id_count: (store.excludedMessageIds || []).length,
    lock_count: store.lockCount || 0,
    alert_count: store.alertCount || 0,
    dedup_skipped_count: store.dedupSkippedCount || 0,
    blocked_input_count: store.blockedInput || 0,
    blocked_paste_count: store.blockedPaste || 0,
    blocked_copy_count: store.blockedCopy || 0,
    blocked_click_count: store.blockedClick || 0,
    pending_alert_count: store.pendingAlertCount || 0,
    buffered_event_count: store.events ? store.events.length : 0,
    backend_alert_status: (store.pendingAlertCount || 0) > 0 ? "pending" : "synced",
    observer_running: !!store.observer,
    lock_guards_installed: !!store.guardHandler,
    platform: "telegram",
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    evidence_scope: "json_only"
  };
}

export function getTgRecentDlpDiagnostics(): Record<string, unknown> {
  const store = ensureTgRecentDlpStore();
  const bubbles = findTgMessageBubbles(document);
  const msgs = readTgRecentMessages();
  return {
    ...getTgRecentDlpStatus(),
    bubbles_found: bubbles.length,
    recent_messages_read: msgs.length,
    per_message_digit_units: msgs.map((m) => detectNumericRisk(m).digit_unit_count),
    acknowledged_risk_count:
      (store.acknowledgedRisks || []).length + (store.acknowledgedRiskScopes || []).length,
    last_policy_match: store.lastPolicyMatch,
    last_suppress_reason: store.lastSuppressReason,
    last_scan: store.lastScan,
    lock_guard_events: store.boundEvents || [],
    overlay_present: !!store.overlayEl,
    no_chat_text_logged: true
  };
}

function buildDefs(): string {
  const raw = [
    "var TG_RECENT_DLP_VERSION=" + JSON.stringify(TG_RECENT_DLP_VERSION) + ";",
    "var RECENT_WINDOW_SIZE=" + JSON.stringify(RECENT_WINDOW_SIZE) + ";",
    "var RECENT_DLP_THRESHOLD=" + JSON.stringify(RECENT_DLP_THRESHOLD) + ";",
    "var MAX_EXCLUDED_MESSAGE_IDS=" + String(MAX_EXCLUDED_MESSAGE_IDS) + ";",
    "var ENGLISH_NUMBER_WORDS=" + JSON.stringify(ENGLISH_NUMBER_WORDS) + ";",
    "var TG_CONV_ROOT_SELS=" + JSON.stringify(TG_CONV_ROOT_SELS) + ";",
    "var TG_MSG_SELS=" + JSON.stringify(TG_MSG_SELS) + ";",
    "var TG_TEXT_SELS=" + JSON.stringify(TG_TEXT_SELS) + ";",
    "var TG_COMPOSE_SELS=" + JSON.stringify(TG_COMPOSE_SELS) + ";",
    "var TG_SEND_SELS=" + JSON.stringify(TG_SEND_SELS) + ";",
    "var LOCK_GUARD_EVENTS=" + JSON.stringify(LOCK_GUARD_EVENTS) + ";",
    "var firstHit=" + inj(firstHit) + ";",
    "var getTgConversationRoot=" + inj(getTgConversationRoot) + ";",
    "var findTgMessageBubbles=" + inj(findTgMessageBubbles) + ";",
    "var isTgOutgoingBubble=" + inj(isTgOutgoingBubble) + ";",
    "var isTgFileOrVideoBubble=" + inj(isTgFileOrVideoBubble) + ";",
    "var listTgOutgoingBubbles=" + inj(listTgOutgoingBubbles) + ";",
    "var getTgBubbleTextContainer=" + inj(getTgBubbleTextContainer) + ";",
    "var sanitizeTgMessagePlainText=" + inj(sanitizeTgMessagePlainText) + ";",
    "var readTgBubbleText=" + inj(readTgBubbleText) + ";",
    "var hashStr=" + inj(hashStr) + ";",
    "var detectNumericRisk=" + inj(detectNumericRisk) + ";",
    "var aggregateRecentRisk=" + inj(aggregateRecentRisk) + ";",
    "var stripRecentDlpTimeNoise=" + inj(stripRecentDlpTimeNoise) + ";",
    "var ensureTgRecentDlpStore=" + inj(ensureTgRecentDlpStore) + ";",
    "var getRoot=" + inj(getRoot) + ";",
    "var TG_TAKEOVER_OVERLAY_ID=" + JSON.stringify(TG_TAKEOVER_OVERLAY_ID) + ";",
    "var TG_TAKEOVER_BANNER_ID=" + JSON.stringify(TG_TAKEOVER_BANNER_ID) + ";",
    "var TG_RECENT_DLP_UI_ANCESTORS=" + JSON.stringify(TG_RECENT_DLP_UI_ANCESTORS) + ";",
    "var isTgRecentDlpExcludedElement=" + inj(isTgRecentDlpExcludedElement) + ";",
    "var isTgTakeoverTargetMaskActive=" + inj(isTgTakeoverTargetMaskActive) + ";",
    "var messageTextOf=" + inj(messageTextOf) + ";",
    "var readTgBubbleMessageId=" + inj(readTgBubbleMessageId) + ";",
    "var syntheticTgExclusionId=" + inj(syntheticTgExclusionId) + ";",
    "var exclusionIdForTgOutgoing=" + inj(exclusionIdForTgOutgoing) + ";",
    "var readTgRecentOutgoingEntries=" + inj(readTgRecentOutgoingEntries) + ";",
    "var snapshotTgRecentOutgoingMessageIds=" + inj(snapshotTgRecentOutgoingMessageIds) + ";",
    "var snapshotTgRecentOutgoingExclusionState=" + inj(snapshotTgRecentOutgoingExclusionState) + ";",
    "var mergeTgExcludedMessageIds=" + inj(mergeTgExcludedMessageIds) + ";",
    "var setTgExcludedMessageIds=" + inj(setTgExcludedMessageIds) + ";",
    "var readTgRecentMessages=" + inj(readTgRecentMessages) + ";",
    "var currentConversationKey=" + inj(currentConversationKey) + ";",
    "var riskTypeLabels=" + inj(riskTypeLabels) + ";",
    "var actionTypeFor=" + inj(actionTypeFor) + ";",
    "var evaluateTgRecentWindowPolicies=" + inj(evaluateTgRecentWindowPolicies) + ";",
    "var tgRecentWindowActionType=" + inj(tgRecentWindowActionType) + ";",
    "var handleTgRecentWindowRisk=" + inj(handleTgRecentWindowRisk) + ";",
    "var applyTgRecentWindowLock=" + inj(applyTgRecentWindowLock) + ";",
    "var TG_RECENT_POLICY_LEVEL_RANK=" + JSON.stringify(TG_RECENT_POLICY_LEVEL_RANK) + ";",
    "var normalizeTgRecentPolicyLevel=" + inj(normalizeTgRecentPolicyLevel) + ";",
    "var tgPolicyActionForLevel=" + inj(tgPolicyActionForLevel) + ";",
    "var matchTgRecentWindowPolicyIds=" + inj(matchTgRecentWindowPolicyIds) + ";",
    "var readTgRecentDlpComposeText=" + inj(readTgRecentDlpComposeText) + ";",
    "var collectTgRecentDlpTriggerText=" + inj(collectTgRecentDlpTriggerText) + ";",
    "var collectTgRecentDlpSendTriggerText=" + inj(collectTgRecentDlpSendTriggerText) + ";",
    "var checkAndApplyTgRecentWindowAtSend=" + inj(checkAndApplyTgRecentWindowAtSend) + ";",
    "var bindTgRecentDlpSendHook=" + inj(bindTgRecentDlpSendHook) + ";",
    "var tgRecentDlpThreshold=" + inj(tgRecentDlpThreshold) + ";",
    "var tgRecentDlpWindowSize=" + inj(tgRecentDlpWindowSize) + ";",
    "var buildTgRecentDlpMetadata=" + inj(buildTgRecentDlpMetadata) + ";",
    "var recordDlpEvent=" + inj(recordDlpEvent) + ";",
    "var drainTgRecentDlpEvents=" + inj(drainTgRecentDlpEvents) + ";",
    "var tgRecentDlpGuardHandler=" + inj(tgRecentDlpGuardHandler) + ";",
    "var installLockGuards=" + inj(installLockGuards) + ";",
    "var uninstallLockGuards=" + inj(uninstallLockGuards) + ";",
    "var hideLockOverlay=" + inj(hideLockOverlay) + ";",
    "var showLockOverlay=" + inj(showLockOverlay) + ";",
    "var showTgAiReviewOverlay=" + inj(showTgAiReviewOverlay) + ";",
    "var tgAiReviewSendGuardHandler=" + inj(tgAiReviewSendGuardHandler) + ";",
    "var installTgAiReviewSendGuards=" + inj(installTgAiReviewSendGuards) + ";",
    "var applyTgAiReviewPending=" + inj(applyTgAiReviewPending) + ";",
    "var clearTgAiReviewPending=" + inj(clearTgAiReviewPending) + ";",
    "var takeTgAiReviewBlockedText=" + inj(takeTgAiReviewBlockedText) + ";",
    "var ackKeyFor=" + inj(ackKeyFor) + ";",
    "var isSubsetOf=" + inj(isSubsetOf) + ";",
    "var getTgBubbleStats=" + inj(getTgBubbleStats) + ";",
    "var isAcknowledgedRisk=" + inj(isAcknowledgedRisk) + ";",
    "var lockChat=" + inj(lockChat) + ";",
    "var scanTgRecentWindow=" + inj(scanTgRecentWindow) + ";",
    "var unlockTgRecentDlp=" + inj(unlockTgRecentDlp) + ";",
    "var restoreRemoteTgSessionLock=" + inj(restoreRemoteTgSessionLock) + ";",
    "var startTgRecentDlpObserver=" + inj(startTgRecentDlpObserver) + ";",
    "var stopTgRecentDlpObserver=" + inj(stopTgRecentDlpObserver) + ";",
    "var installTgRecentDlp=" + inj(installTgRecentDlp) + ";",
    "var uninstallTgRecentDlp=" + inj(uninstallTgRecentDlp) + ";",
    "var getTgRecentDlpStatus=" + inj(getTgRecentDlpStatus) + ";",
    "var getTgRecentDlpDiagnostics=" + inj(getTgRecentDlpDiagnostics) + ";"
  ].join("\n");
  return localizeInjectionSource(raw);
}

export function buildTgRecentDlpEnableInjection(opts?: TgRecentDlpInstallOpts): string {
  return "(function(){" + buildDefs() + "\nreturn installTgRecentDlp(" + JSON.stringify(opts || {}) + ");})()";
}

export function buildTgRecentDlpDisableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn uninstallTgRecentDlp();})()";
}

export function buildTgRecentDlpUnlockInjection(opts?: { role?: string }): string {
  return "(function(){" + buildDefs() + "\nreturn unlockTgRecentDlp(" + JSON.stringify(opts || {}) + ");})()";
}

export function buildTgRecentDlpSnapshotExclusionsInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn snapshotTgRecentOutgoingExclusionState();})()";
}

export function buildTgRecentDlpRestoreLockInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn restoreRemoteTgSessionLock();})()";
}

export function buildTgRecentDlpClearAiReviewInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn clearTgAiReviewPending();})()";
}

export function buildTgRecentDlpTakeAiBlockedTextInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn takeTgAiReviewBlockedText();})()";
}

export function buildTgRecentDlpStatusInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn getTgRecentDlpStatus();})()";
}

export function buildTgRecentDlpDiagInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn getTgRecentDlpDiagnostics();})()";
}

export function buildTgRecentDlpScanInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn scanTgRecentWindow();})()";
}

export function buildTgRecentDlpDrainInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn drainTgRecentDlpEvents();})()";
}

/** 主进程译发/确认发送前：始终注入最新 defs 后直接评估。 */
export function buildTgRecentDlpCheckAtSendInjection(composeText: string): string {
  const payload = JSON.stringify(String(composeText || ""));
  return (
    "(function(){try{" +
    buildDefs() +
    "\nreturn checkAndApplyTgRecentWindowAtSend(" +
    payload +
    ");" +
    "}catch(e){return{hit:false,blocked:false,locked:false,reason_code:\"check_error\"};}})()"
  );
}

export function buildTgRecentDlpSetExclusionsInjection(ids: string[]): string {
  return (
    "(function(){" +
    buildDefs() +
    "\nreturn mergeTgExcludedMessageIds(" +
    JSON.stringify(ids || []) +
    ");})()"
  );
}
