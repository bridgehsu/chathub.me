import { hashStr } from "./wa-visible-redaction.js";
import { detectNumericRisk, aggregateRecentRisk, stripRecentDlpTimeNoise, RECENT_WINDOW_SIZE, RECENT_DLP_THRESHOLD } from "./numeric-sequence-detector.js";
import type { AggregateRisk } from "./numeric-sequence-detector.js";
import { localizeInjectionSource } from "./ui-locale.js";

/*
 * M3.10 — Recent Message DLP Lock（注入 WhatsApp 页面上下文）。
 * 最近 N 条自己已发消息 + 当前发送草稿，数字单元累计 ≥ 阈值 → 发送时阻止 +（L1）锁定会话 + 后台报警。
 *
 * 红线（safety-critical）：
 *  - 只读最近 N 条 #main 会话消息（非左侧聊天列表）；只在内存读取，绝不写日志/JSON/截图/DOM HTML。
 *  - audit/alert 仅 metadata（类型/数量/severity/不可逆 hash/reason_code），绝不含原文/完整号码/英文数字原文。
 *  - 锁定层只「阻断交互」：禁输入/Enter/粘贴/复制/发送按钮/敏感链接；**从不发送、从不点发送、从不模拟 Enter、从不 insertText**。
 *  - 判定时机：Send Guard 发送手势；DOM 扫描仅诊断。
 *  - dedup：同会话同 risk_hash 不重复报警/刷屏。
 *
 * 自包含：经 Function.toString() 注入，同源 jsdom 单测。句柄 window.__hxRecentDlp（独立命名空间）。
 */

interface RecentDlpMetadata {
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
  /** 锁定瞬间快照的出站数字气泡 id，供主进程随 POST /dlp/locks 写入 pending。 */
  pending_exclusion_message_ids?: string[];
  /** 模型判断：被拦草稿 + 已发出历史（主进程代发 Agent，不写本地明文日志）。 */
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

interface RecentWindowPolicyRef {
  id: string;
  threshold?: number;
  windowSize?: number;
  level?: string;
}

export interface RecentDlpInstallOpts {
  autoLock?: boolean;
  ctx?: RecentDlpCtx;
  threshold?: number;
  windowSize?: number;
  recentPolicies?: RecentWindowPolicyRef[];
  excludedMessageIds?: string[];
  /** 租户启用 Agent 模型判断时：recent-10 L1 先挂起发送，不立刻锁会话。 */
  modelReviewEnabled?: boolean;
}

interface RecentDlpCtx {
  user_id?: string;
  role?: string;
  tenant_id?: string;
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
}

interface RecentDlpStore {
  installed: boolean;
  enabled: boolean;
  version: string;
  locked: boolean;
  autoLock: boolean;
  ctx: RecentDlpCtx;
  lastRiskHash: string | null;
  lastAlertHash: string | null;
  lockRiskTypes: string[];
  lockReason: string | null;
  events: RecentDlpMetadata[];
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
  lastScan: { risk_detected: boolean; risk_types: string[]; digit_unit_count: number; message_count_involved: number } | null;
  // Admin 解锁确认的风险（convKey|risk_hash）：observer 不再对同一风险自动重锁（修复「解锁后继续锁定」）。
  acknowledgedRisks: string[];
  // Admin 解锁确认的风险消息集合：普通消息导致最近10条窗口滑动时，只要没有新增风险消息，也不应重锁。
  acknowledgedRiskScopes: {
    conv_key: string;
    message_fingerprint_hashes: string[];
    digit_unit_count?: number;
    bubble_count?: number;
  }[];
  dlpThreshold: number;
  dlpWindowSize: number;
  recentPolicies: RecentWindowPolicyRef[];
  /** 最近一次发送时命中并应用的聚合风险（解锁 acknowledge 用；可含被拦草稿指纹）。 */
  lastAppliedAgg: AggregateRisk | null;
  /** Admin 解锁后豁免的出站 message id（data-id）；检测时跳过。 */
  excludedMessageIds: string[];
  /** 管理端「模型判断」开关（主进程策略刷新写入）。 */
  modelReviewEnabled: boolean;
  /** AI 复核中：禁止发送，尚未会话锁定。 */
  aiReviewPending: boolean;
  /** 待 AI 复核后放行发送的草稿。 */
  aiReviewBlockedText: string | null;
}

const MAX_EXCLUDED_MESSAGE_IDS = 50;

/** 锁定守卫监听的事件（window 捕获）。 */
const LOCK_GUARD_EVENTS = ["keydown", "keypress", "beforeinput", "input", "paste", "copy", "pointerdown", "mousedown", "click"];
/** 发送按钮 selector（仅用于「锁定时阻断点击」，本模块从不点击发送）。 */
const SEND_BLOCK_SELECTORS = '[data-testid="send"],span[data-icon="send"],span[data-icon="wds-ic-send-filled"],button[aria-label*="Send" i],button[aria-label*="发送"]';

/** 接管 / DLP 壳层 UI（与 wa-takeover-mask.ts 同 id；勿计入最近窗口）。 */
const WA_TAKEOVER_OVERLAY_ID = "hx-takeover-mask-overlay";
const WA_TAKEOVER_BANNER_ID = "hx-takeover-admin-banner";
const WA_RECENT_DLP_UI_ANCESTORS =
  "#" +
  WA_TAKEOVER_OVERLAY_ID +
  ", #" +
  WA_TAKEOVER_BANNER_ID +
  ", [data-hx-lock-ui], [data-hx-takeover-locked]";

export function ensureRecentDlpStore(): RecentDlpStore {
  const w = window as unknown as { __hxRecentDlp?: RecentDlpStore };
  if (!w.__hxRecentDlp) {
    w.__hxRecentDlp = {
      installed: false,
      enabled: false,
      version: "m3.10.0",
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
      aiReviewBlockedText: null
    };
  }
  if (w.__hxRecentDlp && w.__hxRecentDlp.lastAppliedAgg === undefined) {
    w.__hxRecentDlp.lastAppliedAgg = null;
  }
  if (w.__hxRecentDlp && !Array.isArray(w.__hxRecentDlp.excludedMessageIds)) {
    w.__hxRecentDlp.excludedMessageIds = [];
  }
  if (w.__hxRecentDlp && w.__hxRecentDlp.modelReviewEnabled === undefined) {
    w.__hxRecentDlp.modelReviewEnabled = false;
  }
  if (w.__hxRecentDlp && w.__hxRecentDlp.aiReviewPending === undefined) {
    w.__hxRecentDlp.aiReviewPending = false;
  }
  if (w.__hxRecentDlp && w.__hxRecentDlp.aiReviewBlockedText === undefined) {
    w.__hxRecentDlp.aiReviewBlockedText = null;
  }
  return w.__hxRecentDlp;
}

function getWaConversationMessageRoot(): Element | null {
  try {
    return (
      document.querySelector('#main [data-testid="conversation-panel-messages"]') || document.querySelector("#main")
    );
  } catch {
    return null;
  }
}

/** 接管全屏遮罩 / DLP 锁定条等 HX 注入 UI，不得当作聊天气泡。 */
function isWaRecentDlpExcludedElement(el: Element): boolean {
  try {
    if (!el || !(el instanceof Element)) return true;
    if (el.id === WA_TAKEOVER_OVERLAY_ID || el.id === WA_TAKEOVER_BANNER_ID) return true;
    if (el.closest && el.closest(WA_RECENT_DLP_UI_ANCESTORS)) return true;
  } catch {
    return true;
  }
  return false;
}

/** 被接管人全屏遮罩展示中：会话已不可操作，跳过最近窗口自动锁定（避免遮罩内时间戳等误扫）。 */
function isWaTakeoverTargetMaskActive(): boolean {
  try {
    return !!document.getElementById(WA_TAKEOVER_OVERLAY_ID);
  } catch {
    return false;
  }
}

function isWaRecentDlpScannableRow(el: Element): boolean {
  if (isWaRecentDlpExcludedElement(el)) return false;
  if (el.closest("header") || el.closest("footer") || el.closest("#pane-side")) return false;
  if (el.getAttribute("data-testid") === "msg-container") return true;
  if (el.querySelector('[data-testid="msg-container"]')) return true;
  if (el.querySelector(".copyable-text, .selectable-text, [data-testid='msg-text']")) return true;
  if (el.classList.contains("message-in") || el.classList.contains("message-out")) return true;
  const dataId = readWaBubbleDataId(el);
  if (dataId.indexOf("true_") === 0 || dataId.indexOf("false_") === 0) return true;
  return false;
}

function dedupeWaMessageRows(rows: Element[]): Element[] {
  const out: Element[] = [];
  const seen = new Set<Element>();
  for (const el of rows) {
    let row = el;
    if (row.getAttribute("data-testid") !== "msg-container") {
      const inner = row.querySelector('[data-testid="msg-container"]');
      if (inner) row = inner;
    }
    if (seen.has(row)) continue;
    seen.add(row);
    out.push(row);
  }
  return out;
}

/** 语音播放器 / 图标 / HX「点击翻译语音」/ 引用块等非本人发送正文，innerText 会带出时间戳或联系人名字里的数字。 */
const WA_RECENT_DLP_TEXT_NOISE_SELS = [
  '[data-testid="msg-meta"]',
  "time",
  "[data-pre-plain-text]",
  ".msg-meta",
  '[data-icon="msg-time"]',
  '[data-testid="msg-status"]',
  'span[data-testid="msg-time"]',
  // 引用回复：只计发送正文，忽略引用块内名字与被引用内容（如「100哥 刘」）
  '[data-testid="quoted-message"]',
  ".quoted-mention",
  "[data-hx-ui]",
  "[data-hx-media-translate-button]",
  "[data-hx-translated]",
  "[data-hx-translation-controls]",
  "[data-hx-translation-failure]",
  "[data-hx-media-result]",
  '[data-testid="audio-player"]',
  '[data-testid="ptt"]',
  '[data-testid="ptt-status"]',
  "audio",
  "[data-icon]",
  "svg"
].join(", ");

const WA_QUOTE_BLOCK_SEL = '[data-testid="quoted-message"], .quoted-mention';

function isInsideWaQuotedMessage(el: Element): boolean {
  try {
    return !!el.closest(WA_QUOTE_BLOCK_SEL);
  } catch {
    return false;
  }
}

function isWaRecentDlpMediaChrome(el: Element): boolean {
  try {
    return !!el.closest(
      '[data-testid="audio-player"], [data-testid="ptt"], [data-hx-ui], [data-hx-media-translate-button]'
    );
  } catch {
    return false;
  }
}

function sanitizeWaRecentDlpChromeText(text: string): string {
  let s = String(text || "");
  s = s.replace(/点击翻译(?:语音|图片)|转写翻译中…?/g, " ");
  s = s.replace(/ptt-status|default-contact-refreshed|ic-play-arrow-filled|tail-out/gi, " ");
  return s.replace(/\s+/g, " ").trim();
}

/**
 * 提取单条消息「本人发送正文」，排除：
 * - 时间戳 / 已读状态等 meta（整条 innerText 含时间戳数字会误触发）
 * - 引用块内联系人名字与被引用原文（如回复「100哥 刘」时名字里的数字）
 */
function messageTextOf(row: Element): string {
  if (isWaRecentDlpExcludedElement(row)) return "";
  try {
    const nodes = row.querySelectorAll(
      'span.selectable-text, [data-testid="msg-text"], .copyable-text span.selectable-text, .copyable-text span[dir="ltr"], .copyable-text span[dir="rtl"], .copyable-text span[dir="auto"]'
    );
    for (let i = 0; i < nodes.length; i++) {
      const t = nodes[i];
      if (!t || isInsideWaQuotedMessage(t) || isWaRecentDlpMediaChrome(t)) continue;
      const h = t as HTMLElement;
      const text = sanitizeWaRecentDlpChromeText((h.innerText != null ? h.innerText : t.textContent) || "");
      if (text) return text;
    }
  } catch {
    /* */
  }
  // 兜底：克隆后去掉引用块 / meta / 时间 / 语音控件 / HX 翻译按钮，再读文本。
  try {
    const clone = row.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(WA_RECENT_DLP_TEXT_NOISE_SELS).forEach((n) => n.remove());
    const t = sanitizeWaRecentDlpChromeText((clone.innerText != null ? clone.innerText : clone.textContent) || "");
    if (t) return t;
  } catch {
    /* */
  }
  return "";
}

function listWaMessageRows(): Element[] {
  try {
    const root = getWaConversationMessageRoot();
    if (!root) return [];
    const sels = [
      '[data-testid="msg-container"]',
      '[data-id^="true_"], [data-id^="false_"]',
      'div[role="row"]',
      ".message-in, .message-out"
    ];
    for (let i = 0; i < sels.length; i++) {
      const found: Element[] = Array.prototype.slice.call(root.querySelectorAll(sels[i]));
      const rows: Element[] = [];
      for (const el of found) {
        if (!isWaRecentDlpScannableRow(el)) continue;
        rows.push(el);
      }
      if (rows.length) return dedupeWaMessageRows(rows);
    }
    return [];
  } catch {
    return [];
  }
}

function readWaBubbleDataId(row: Element): string {
  try {
    if (row.getAttribute) {
      const own = row.getAttribute("data-id") || "";
      if (own) return own;
    }
    // WA 现行 DOM：data-id 可能在祖先，也可能在 msg-container 的子节点上。
    const host = row.closest ? row.closest("[data-id]") : null;
    if (host && host.getAttribute) {
      const hid = host.getAttribute("data-id") || "";
      if (hid) return hid;
    }
    const inner = row.querySelector ? row.querySelector("[data-id]") : null;
    if (inner && inner.getAttribute) {
      const iid = inner.getAttribute("data-id") || "";
      if (iid) return iid;
    }
  } catch {
    /* */
  }
  return "";
}

/**
 * WA message id 归一化：`true_<jid>_<msgid>` / `false_<jid>_<msgid>` → `<msgid>`。
 * 解锁快照与发送时 DOM 可能一个给短 id、一个给完整 MsgKey，必须统一才能命中豁免。
 */
export function normalizeWaExclusionMessageId(id: string): string {
  const raw = String(id || "").trim();
  if (!raw) return "";
  if (raw.indexOf("hxfp:") === 0) return raw;
  if (raw.indexOf("true_") === 0 || raw.indexOf("false_") === 0) {
    const idx = raw.lastIndexOf("_");
    if (idx > 0 && idx < raw.length - 1) return raw.slice(idx + 1);
  }
  return raw;
}

function isExcludedOutgoingId(excluded: string[], id: string): boolean {
  const raw = String(id || "").trim();
  if (!raw) return false;
  const norm = normalizeWaExclusionMessageId(raw);
  for (let i = 0; i < (excluded || []).length; i++) {
    const ex = String(excluded[i] || "").trim();
    if (!ex) continue;
    if (ex === raw || ex === norm) return true;
    const exNorm = normalizeWaExclusionMessageId(ex);
    if (exNorm && (exNorm === norm || exNorm === raw)) return true;
    // 短 msgid 与完整 MsgKey 后缀互认（长度门槛避免误伤）
    if (norm.length >= 10 && (ex === norm || ex.endsWith("_" + norm) || exNorm === norm)) return true;
    if (exNorm.length >= 10 && (raw.endsWith("_" + exNorm) || norm === exNorm || norm.endsWith(exNorm))) return true;
  }
  return false;
}

/** 无平台 data-id 时：用正文指纹作稳定豁免键（不可逆；仅用于豁免匹配）。 */
function syntheticWaExclusionId(text: string): string {
  const t = String(text || "").trim();
  if (!t) return "";
  return "hxfp:" + hashStr("waexcl|" + t);
}

/**
 * 出站气泡豁免 id：优先平台 data-id（归一化）。
 * 仅当该气泡没有平台 id 时才用正文指纹——有平台 id 的消息绝不能靠正文豁免，
 * 否则解锁后所有相同文案（如后续再发的「123」）都会被永久跳过。
 */
function exclusionIdForWaOutgoing(row: Element, text: string): string {
  const platformId = readWaBubbleDataId(row) || "";
  if (platformId) return normalizeWaExclusionMessageId(platformId);
  return syntheticWaExclusionId(text);
}

/** 仅自己发出的气泡。收信 / 系统消息不计入最近窗口。 */
function isWaOutgoingMessage(row: Element): boolean {
  try {
    if (row.classList.contains("message-in") || row.closest(".message-in")) return false;
    if (row.classList.contains("message-out") || row.closest(".message-out")) return true;
    const cls = typeof row.className === "string" ? row.className : "";
    if (cls.indexOf("message-in") >= 0) return false;
    if (cls.indexOf("message-out") >= 0) return true;

    // WA Web MsgKey：true_<jid>_<id> = fromMe；message-out class 在真机早已失效。
    const dataId = readWaBubbleDataId(row);
    if (dataId.indexOf("false_") === 0) return false;
    if (dataId.indexOf("true_") === 0) return true;

    // 已读/送达勾：旧 msg-* 与现行 status-* / 任意 dblcheck。
    if (
      row.querySelector(
        '[data-icon^="msg-dblcheck"], [data-icon^="msg-check"], [data-testid="msg-dblcheck"], [data-testid="msg-check"], [data-icon^="status-dblcheck"], [data-icon^="status-check"], [data-icon*="dblcheck"]'
      )
    ) {
      return true;
    }
    if (
      row.querySelector(
        '[aria-label*="Delivered" i], [aria-label*="Read" i], [aria-label*="Sent" i], [aria-label*="已读"], [aria-label*="已送达"], [aria-label*="已发送"]'
      )
    ) {
      return true;
    }

    const preEl = row.querySelector("[data-pre-plain-text]") || (row.hasAttribute && row.hasAttribute("data-pre-plain-text") ? row : null);
    const pre = preEl && preEl.getAttribute ? preEl.getAttribute("data-pre-plain-text") || "" : "";
    if (/\] You: /i.test(pre) || /\] 你[:：] /.test(pre)) return true;
  } catch {
    /* */
  }
  return false;
}

function listWaOutgoingMessageRows(): Element[] {
  const rows = listWaMessageRows();
  const out: Element[] = [];
  for (const el of rows) {
    if (isWaOutgoingMessage(el)) out.push(el);
  }
  return out;
}

/** 读取最近 N 条自己发出的 #main 会话消息**正文**（仅内存，绝不写日志）。对方消息不计入。已豁免 id 跳过。 */
export function readRecentMessages(): string[] {
  return readRecentOutgoingEntries().map((e) => e.text);
}

/** 出站气泡条目（含 data-id / 指纹 id）；已豁免的不返回。 */
export function readRecentOutgoingEntries(): { id: string; text: string }[] {
  const store = ensureRecentDlpStore();
  const windowSize = store.dlpWindowSize || RECENT_WINDOW_SIZE;
  const excluded = store.excludedMessageIds || [];
  const rows = listWaOutgoingMessageRows();
  const entries: { id: string; text: string }[] = [];
  for (const el of rows) {
    const txt = messageTextOf(el);
    if (!txt || !txt.trim()) continue;
    const id = exclusionIdForWaOutgoing(el, txt);
    if (isExcludedOutgoingId(excluded, id)) continue;
    entries.push({ id, text: txt });
  }
  return entries.slice(-windowSize);
}

/** 解锁快照：窗口内**含数字单元**的出站气泡 id（纯文字不豁免）。 */
export function snapshotRecentOutgoingMessageIds(): string[] {
  return snapshotRecentOutgoingExclusionState().excluded_message_ids;
}

/** 主进程同步用：快照豁免 id + 作用域（不改锁定状态）。 */
export function snapshotRecentOutgoingExclusionState(): {
  excluded_message_ids: string[];
  outgoing_rows: number;
  digit_bubbles: number;
  digit_without_platform_id: number;
  conversation_key: string;
  conversation_fingerprint_hash: string;
  account_env_id: string;
  platform: "whatsapp";
} {
  const store = ensureRecentDlpStore();
  const windowSize = recentDlpWindowSize();
  const rows = listWaOutgoingMessageRows().slice(-windowSize);
  const ids: string[] = [];
  let digitBubbles = 0;
  let digitWithoutPlatformId = 0;
  for (const el of rows) {
    const txt = messageTextOf(el);
    if (!txt || !txt.trim()) continue;
    if (detectNumericRisk(txt).digit_unit_count <= 0) continue;
    digitBubbles += 1;
    const platformId = readWaBubbleDataId(el) || "";
    if (!platformId) digitWithoutPlatformId += 1;
    const id = exclusionIdForWaOutgoing(el, txt);
    if (!id) continue;
    if (ids.indexOf(id) < 0) ids.push(id);
  }
  const ctxHash =
    (store.ctx && store.ctx.conversation_fingerprint_hash) ||
    hashStr(typeof location !== "undefined" && location.pathname ? location.pathname : "wa");
  return {
    excluded_message_ids: ids,
    outgoing_rows: rows.length,
    digit_bubbles: digitBubbles,
    digit_without_platform_id: digitWithoutPlatformId,
    conversation_key: currentConversationKey(),
    conversation_fingerprint_hash: ctxHash,
    account_env_id: (store.ctx && store.ctx.account_env_id) || "",
    platform: "whatsapp"
  };
}

export function mergeExcludedMessageIds(ids: string[]): string[] {
  const store = ensureRecentDlpStore();
  if (!store.excludedMessageIds) store.excludedMessageIds = [];
  for (let i = 0; i < (ids || []).length; i++) {
    const id = normalizeWaExclusionMessageId(String(ids[i] || "").trim());
    if (!id) continue;
    if (store.excludedMessageIds.indexOf(id) < 0) store.excludedMessageIds.push(id);
  }
  while (store.excludedMessageIds.length > MAX_EXCLUDED_MESSAGE_IDS) store.excludedMessageIds.shift();
  return store.excludedMessageIds.slice();
}

export function setExcludedMessageIds(ids: string[]): string[] {
  const store = ensureRecentDlpStore();
  const next: string[] = [];
  for (let i = 0; i < (ids || []).length; i++) {
    const id = normalizeWaExclusionMessageId(String(ids[i] || "").trim());
    if (!id) continue;
    if (next.indexOf(id) < 0) next.push(id);
  }
  if (next.length > MAX_EXCLUDED_MESSAGE_IDS) {
    store.excludedMessageIds = next.slice(next.length - MAX_EXCLUDED_MESSAGE_IDS);
  } else {
    store.excludedMessageIds = next;
  }
  return store.excludedMessageIds.slice();
}

/** 当前会话 key（仅 hash，不存原文）：用于把 Admin 解锁确认绑定到具体会话。 */
function currentConversationKey(): string {
  try {
    const store = ensureRecentDlpStore();
    const ctxHash = store.ctx && store.ctx.conversation_fingerprint_hash;
    if (ctxHash) return hashStr("conv|ctx|" + ctxHash);
  } catch {
    /* */
  }
  let title = "";
  try {
    const hdr =
      document.querySelector('#main header [data-testid="conversation-info-header-chat-title"][title]') ||
      document.querySelector('#main header span[dir="auto"][title]');
    if (hdr) title = (hdr.getAttribute && hdr.getAttribute("title")) || "";
  } catch {
    title = "";
  }
  const stableFallback = typeof location !== "undefined" && location.pathname ? location.pathname : "wa";
  return hashStr("conv|" + (title || stableFallback));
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
  if (agg.risk_types.indexOf("SPLIT_NUMERIC_SEQUENCE_LAST_10") >= 0) return "RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED";
  if (agg.risk_types.indexOf("MIXED_DIGIT_SEQUENCE") >= 0) return "RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED";
  if (agg.risk_types.indexOf("DIGIT_WORD_SEQUENCE") >= 0) return "RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED";
  return "RECENT_MESSAGE_DLP_LOCKED";
}

function recentDlpThreshold(): number {
  const store = ensureRecentDlpStore();
  return store.dlpThreshold > 0 ? store.dlpThreshold : RECENT_DLP_THRESHOLD;
}

function recentDlpWindowSize(): number {
  const store = ensureRecentDlpStore();
  return store.dlpWindowSize > 0 ? store.dlpWindowSize : RECENT_WINDOW_SIZE;
}

function readRecentDlpComposeText(): string {
  try {
    const el =
      document.querySelector('footer div[contenteditable="true"]') ||
      document.querySelector('[data-testid="conversation-compose-box-input"]') ||
      document.querySelector('footer [role="textbox"]');
    if (!el) return "";
    const h = el as HTMLElement;
    return (h.innerText != null ? h.innerText : el.textContent) || "";
  } catch {
    return "";
  }
}

interface RecentWindowPolicyMatch {
  ids: string[];
  levels: string[];
  highestLevel: "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY" | "none";
  policyAction: "lock_chat" | "replace_with_placeholder" | "alert_only" | "none";
}

const RECENT_POLICY_LEVEL_RANK: Record<string, number> = {
  LEVEL_1_LOCK_CHAT: 3,
  LEVEL_2_REPLACE_AND_ALERT: 2,
  LEVEL_3_ALERT_ONLY: 1
};

function normalizeRecentPolicyLevel(level: string | undefined): RecentWindowPolicyMatch["highestLevel"] {
  if (level === "LEVEL_2_REPLACE_AND_ALERT" || level === "LEVEL_3_ALERT_ONLY" || level === "LEVEL_1_LOCK_CHAT") {
    return level;
  }
  return "LEVEL_1_LOCK_CHAT";
}

function policyActionForLevel(level: RecentWindowPolicyMatch["highestLevel"]): RecentWindowPolicyMatch["policyAction"] {
  if (level === "LEVEL_1_LOCK_CHAT") return "lock_chat";
  if (level === "LEVEL_2_REPLACE_AND_ALERT") return "replace_with_placeholder";
  if (level === "LEVEL_3_ALERT_ONLY") return "alert_only";
  return "none";
}

function evaluateRecentWindowPolicies(agg: AggregateRisk): RecentWindowPolicyMatch {
  const store = ensureRecentDlpStore();
  const policies = store.recentPolicies || [];
  const ids: string[] = [];
  const levels: string[] = [];
  let bestRank = 0;
  let highestLevel: RecentWindowPolicyMatch["highestLevel"] = "none";
  for (const p of policies) {
    const th = typeof p.threshold === "number" && p.threshold > 0 ? p.threshold : recentDlpThreshold();
    if (agg.digit_unit_count < th) continue;
    ids.push(p.id);
    const lv = normalizeRecentPolicyLevel(p.level);
    if (levels.indexOf(lv) < 0) levels.push(lv);
    const r = RECENT_POLICY_LEVEL_RANK[lv] || 0;
    if (r > bestRank) {
      bestRank = r;
      highestLevel = lv;
    }
  }
  return { ids, levels, highestLevel, policyAction: policyActionForLevel(highestLevel) };
}

function matchRecentWindowPolicyIds(agg: AggregateRisk): string[] {
  return evaluateRecentWindowPolicies(agg).ids;
}

function collectRecentDlpTriggerText(msgs: string[]): string {
  const threshold = recentDlpThreshold();
  const parts: string[] = [];
  const compose = readRecentDlpComposeText().trim();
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

/** 发送时报警：最近已发出的最多 N 条（若有）+ 被阻止发送的正文，全部记入 trigger_text。 */
function collectRecentDlpSendTriggerText(priorMsgs: string[], blockedCompose: string): string {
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

export interface RecentWindowAtSendResult {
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

/**
 * 发送时评估：当前草稿 + 最近已发出的 N 条。
 * 命中规则 → 报警（L1 锁定）并要求调用方阻止发送；草稿不会进入会话。
 */
export function checkAndApplyRecentWindowAtSend(composeText: string): RecentWindowAtSendResult {
  const store = ensureRecentDlpStore();
  const threshold = recentDlpThreshold();
  const empty: RecentWindowAtSendResult = {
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
  if (isWaTakeoverTargetMaskActive()) {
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

  const priorEntries = readRecentOutgoingEntries();
  const prior = priorEntries.map((e) => e.text);
  const combined = prior.concat([compose]);
  const agg = aggregateRecentRisk(combined, {
    threshold,
    windowSize: Math.max(combined.length, recentDlpWindowSize() + 1)
  });
  const match = evaluateRecentWindowPolicies(agg);
  if (!match.ids.length) {
    return {
      ...empty,
      digit_unit_count: agg.digit_unit_count,
      risk_hash: agg.risk_hash,
      prior_message_count: prior.length,
      reason_code: agg.reason_code
    };
  }
  // 发送时不走 risk_hash acknowledge：解锁豁免靠 message id；草稿永不豁免。

  // 已因同一风险锁定：仍阻止发送，不再重复报警
  if (store.lastAlertHash === agg.risk_hash && store.locked) {
    store.dedupSkippedCount = (store.dedupSkippedCount || 0) + 1;
    const snapDup = snapshotRecentOutgoingExclusionState();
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

  const triggerText = collectRecentDlpSendTriggerText(prior, compose);
  store.lastRiskHash = agg.risk_hash;
  store.lastAppliedAgg = agg;
  store.lastAlertHash = agg.risk_hash;
  store.lastScan = {
    risk_detected: agg.risk_detected,
    risk_types: agg.risk_types,
    digit_unit_count: agg.digit_unit_count,
    message_count_involved: agg.message_count_involved
  };

  if (match.highestLevel === "LEVEL_1_LOCK_CHAT" && store.modelReviewEnabled) {
    applyAiReviewPending(agg, match, compose, priorEntries, triggerText);
  } else if (match.highestLevel === "LEVEL_1_LOCK_CHAT") {
    applyRecentWindowLock(agg, match, triggerText);
  } else {
    recordDlpEvent(
      store,
      buildRecentDlpMetadata(agg, recentWindowActionType(agg, match), store, {
        triggerText,
        locked: false,
        policyMatch: match
      })
    );
  }

  const snap = snapshotRecentOutgoingExclusionState();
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

function bindRecentDlpSendHook(): void {
  try {
    (window as unknown as { __hxRecentDlpCheckAtSend?: typeof checkAndApplyRecentWindowAtSend }).__hxRecentDlpCheckAtSend =
      checkAndApplyRecentWindowAtSend;
  } catch {
    /* */
  }
}

function buildRecentDlpMetadata(
  agg: AggregateRisk,
  actionType: string,
  store: RecentDlpStore,
  opts?: {
    triggerText?: string;
    locked?: boolean;
    policyMatch?: RecentWindowPolicyMatch;
    pendingExclusionMessageIds?: string[];
  }
): RecentDlpMetadata {
  const ctx = store.ctx || {};
  const convHash =
    ctx.conversation_fingerprint_hash ||
    hashStr(typeof location !== "undefined" && location.pathname ? location.pathname : "wa");
  const policyMatch = opts?.policyMatch || evaluateRecentWindowPolicies(agg);
  const snippet = (opts?.triggerText || "").slice(0, 4096);
  const locked = opts?.locked === true;
  const pendingIds = Array.isArray(opts?.pendingExclusionMessageIds)
    ? opts!.pendingExclusionMessageIds!.map((id) => String(id || "").trim()).filter(Boolean)
    : [];
  return {
    platform: "whatsapp",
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

function recordDlpEvent(store: RecentDlpStore, meta: RecentDlpMetadata): void {
  if (!store.events) store.events = [];
  store.events.push(meta);
  if (store.events.length > 500) store.events.shift();
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
  store.alertCount = (store.alertCount || 0) + 1;
}

export function drainRecentDlpEvents(): RecentDlpMetadata[] {
  const store = ensureRecentDlpStore();
  const out = store.events ? store.events.slice() : [];
  store.events = [];
  return out;
}

/* ----------------------- 锁定守卫（locked 时阻断交互；从不发送/点发送/插字） ----------------------- */
function recentDlpGuardHandler(e: Event): void {
  const store = ensureRecentDlpStore();
  if (!store.locked) return;
  const t = e.target as Element | null;
  // 允许与 HX 锁定层自身交互
  if (t && t.closest && t.closest("[data-hx-lock-ui]")) return;
  const stop = (): void => {
    e.preventDefault();
    if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
      (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
    } else {
      e.stopPropagation();
    }
  };
  if (e.type === "copy") {
    stop();
    store.blockedCopy = (store.blockedCopy || 0) + 1;
    return;
  }
  if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
    let onSend: Element | null = null;
    let onLink: Element | null = null;
    try {
      onSend = t && t.closest ? t.closest(SEND_BLOCK_SELECTORS) : null;
      onLink = t && t.closest ? t.closest('a[href^="tel:"],a[href^="mailto:"]') : null;
    } catch {
      onSend = null;
      onLink = null;
    }
    if (onSend || onLink) {
      stop();
      store.blockedClick = (store.blockedClick || 0) + 1;
    }
    return;
  }
  // keydown / keypress / beforeinput / input / paste —— 仅阻断输入区 / 可编辑元素
  const inFooter = t && t.closest ? t.closest("footer") : null;
  const editable = t && t.closest ? t.closest('[contenteditable="true"]') : null;
  if (inFooter || editable) {
    stop();
    if (e.type === "paste") store.blockedPaste = (store.blockedPaste || 0) + 1;
    else store.blockedInput = (store.blockedInput || 0) + 1;
  }
}

function installLockGuards(): void {
  const store = ensureRecentDlpStore();
  if (store.guardHandler) return;
  const handler = (e: Event): void => recentDlpGuardHandler(e);
  for (const ev of LOCK_GUARD_EVENTS) window.addEventListener(ev, handler, true);
  store.guardHandler = handler;
  store.boundEvents = LOCK_GUARD_EVENTS.slice();
}

function uninstallLockGuards(): void {
  const store = ensureRecentDlpStore();
  if (store.guardHandler) {
    for (const ev of store.boundEvents || []) window.removeEventListener(ev, store.guardHandler, true);
    store.guardHandler = null;
    store.boundEvents = [];
  }
}

/* ----------------------- HX 安全锁定层（非翻译/脱敏 overlay；不显示原文） ----------------------- */
function hideLockOverlay(): void {
  const store = ensureRecentDlpStore();
  if (store.overlayEl) {
    try {
      if (store.overlayEl.parentNode) store.overlayEl.parentNode.removeChild(store.overlayEl);
    } catch {
      /* */
    }
    store.overlayEl = null;
  }
}

function showLockOverlay(agg: AggregateRisk): void {
  const store = ensureRecentDlpStore();
  hideLockOverlay();
  if (!document.body) return;
  const el = document.createElement("div");
  el.setAttribute("data-hx-lock-ui", "1");
  el.setAttribute("role", "alert");
  el.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#2a0d12;color:#ffd7d7;padding:14px 18px;font:13px/1.5 system-ui,-apple-system,sans-serif;border-top:2px solid #ff5470;box-shadow:0 -4px 20px rgba(0,0,0,.4)";
  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;font-size:14px;margin-bottom:4px";
  title.textContent = "🔒 当前会话已被安全锁定";
  const body = document.createElement("div");
  body.textContent =
    "发送时检测到：当前内容与最近 " +
    String(recentDlpWindowSize()) +
    " 条自己已发出的消息合计疑似敏感数字序列。该条消息已被阻止发送，并暂停该会话的输入和发送。";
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

function showAiReviewOverlay(): void {
  const store = ensureRecentDlpStore();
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

/** 仅阻断发送手势（Enter / 发送按钮），AI 复核期间仍可编辑草稿。 */
function aiReviewSendGuardHandler(e: Event): void {
  const store = ensureRecentDlpStore();
  if (!store.aiReviewPending || store.locked) return;
  const t = e.target as Element | null;
  if (t && t.closest && t.closest("[data-hx-lock-ui]")) return;
  let isSend = false;
  try {
    if (e.type === "keydown" || e.type === "keypress") {
      const ke = e as KeyboardEvent;
      if (ke.key === "Enter" && !ke.shiftKey) isSend = true;
    } else if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
      if (t && t.closest && t.closest(SEND_BLOCK_SELECTORS)) isSend = true;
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

function installAiReviewSendGuards(): void {
  const store = ensureRecentDlpStore();
  if (store.guardHandler) return;
  const handler = (e: Event): void => aiReviewSendGuardHandler(e);
  for (const ev of ["keydown", "keypress", "click", "pointerdown", "mousedown"]) {
    window.addEventListener(ev, handler, true);
  }
  store.guardHandler = handler;
  store.boundEvents = ["keydown", "keypress", "click", "pointerdown", "mousedown"];
}

/** Agent 约定：history 必须早于当前 message（同秒会被丢掉）。历史从旧到新错开 sent_at。 */
function staggerAiReviewSentAts(historyCount: number, nowMs = Date.now()): {
  history: string[];
  message: string;
} {
  const stepMs = 2_000;
  const history: string[] = [];
  for (let i = 0; i < historyCount; i++) {
    const ageMs = (historyCount - i) * stepMs;
    history.push(new Date(nowMs - ageMs).toISOString());
  }
  return { history, message: new Date(nowMs).toISOString() };
}

function buildAiReviewPayload(
  priorEntries: { id: string; text: string }[],
  compose: string,
  convId: string,
  senderId: string
): {
  message: NonNullable<RecentDlpMetadata["ai_review_message"]>;
  history: NonNullable<RecentDlpMetadata["ai_review_history"]>;
} {
  const prior = priorEntries.slice(-10);
  const times = staggerAiReviewSentAts(prior.length);
  const history = prior.map((e, i) => ({
    message_id: String(e.id || `hist-${i + 1}`).slice(0, 128),
    conversation_id: convId.slice(0, 128),
    sender_id: senderId.slice(0, 128),
    text: String(e.text || "").slice(0, 4000),
    sent_at: times.history[i] || times.message
  }));
  return {
    message: {
      message_id: ("compose-" + String(Date.now())).slice(0, 128),
      conversation_id: convId.slice(0, 128),
      sender_id: senderId.slice(0, 128),
      text: compose.slice(0, 4000),
      sent_at: times.message
    },
    history
  };
}

function applyAiReviewPending(
  agg: AggregateRisk,
  match: RecentWindowPolicyMatch,
  compose: string,
  priorEntries: { id: string; text: string }[],
  triggerText: string
): void {
  const store = ensureRecentDlpStore();
  store.aiReviewPending = true;
  store.aiReviewBlockedText = compose;
  store.lastAppliedAgg = agg;
  store.lockRiskTypes = agg.risk_types;
  store.lockReason = "ai_review_pending";
  installAiReviewSendGuards();
  showAiReviewOverlay();
  const ctx = store.ctx || {};
  const convId =
    ctx.conversation_fingerprint_hash ||
    hashStr(typeof location !== "undefined" && location.pathname ? location.pathname : "wa");
  const senderId = ctx.user_id || "desktop-user";
  const payload = buildAiReviewPayload(priorEntries, compose, convId, senderId);
  const snap = snapshotRecentOutgoingExclusionState();
  const meta = buildRecentDlpMetadata(agg, "RECENT_MESSAGE_DLP_AI_REVIEW", store, {
    triggerText,
    locked: false,
    policyMatch: match,
    pendingExclusionMessageIds: snap.excluded_message_ids
  });
  meta.ai_review_message = payload.message;
  meta.ai_review_history = payload.history;
  recordDlpEvent(store, meta);
}

export function clearAiReviewPending(): Record<string, unknown> {
  const store = ensureRecentDlpStore();
  const had = !!store.aiReviewPending;
  store.aiReviewPending = false;
  store.aiReviewBlockedText = null;
  if (!store.locked) {
    uninstallLockGuards();
    hideLockOverlay();
  }
  return { cleared: had, locked: !!store.locked, no_chat_text_logged: true };
}

export function takeAiReviewBlockedText(): { text: string; taken: boolean } {
  const store = ensureRecentDlpStore();
  const text = typeof store.aiReviewBlockedText === "string" ? store.aiReviewBlockedText : "";
  store.aiReviewBlockedText = null;
  return { text, taken: !!text };
}

/* ----------------------- 扫描 / 锁定 / 解锁 ----------------------- */
function ackKeyFor(riskHash: string): string {
  return currentConversationKey() + "|" + riskHash;
}

function isSubsetOf(xs: string[], ys: string[]): boolean {
  for (const x of xs || []) {
    if ((ys || []).indexOf(x) < 0) return false;
  }
  return true;
}

function getWaMessageRowStats(): { count: number } {
  return { count: listWaOutgoingMessageRows().length };
}

function isAcknowledgedRisk(agg: AggregateRisk): boolean {
  const store = ensureRecentDlpStore();
  const convKey = currentConversationKey();
  const stats = getWaMessageRowStats();

  const hasEscalatedSinceAck = (scope: { digit_unit_count?: number; bubble_count?: number }): boolean => {
    const prevDigits = scope.digit_unit_count ?? 0;
    const prevBubbles = scope.bubble_count ?? 0;
    if (typeof scope.digit_unit_count === "number" && agg.digit_unit_count > prevDigits) return true;
    if (stats.count > prevBubbles) {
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

function recentWindowActionType(agg: AggregateRisk, match: RecentWindowPolicyMatch): string {
  if (match.highestLevel === "LEVEL_3_ALERT_ONLY") return "RECENT_MESSAGE_DLP_ALERT_ONLY";
  if (match.highestLevel === "LEVEL_2_REPLACE_AND_ALERT") return "RECENT_MESSAGE_DLP_LEVEL2_ALERT";
  return actionTypeFor(agg);
}

function applyRecentWindowLock(agg: AggregateRisk, match: RecentWindowPolicyMatch, triggerText: string): void {
  const store = ensureRecentDlpStore();
  const wasLocked = store.locked;
  store.locked = true;
  store.aiReviewPending = false;
  store.aiReviewBlockedText = null;
  store.lockRiskTypes = agg.risk_types;
  store.lockReason = agg.reason_code;
  store.lastAppliedAgg = agg;
  installLockGuards();
  showLockOverlay(agg);
  if (!wasLocked) store.lockCount = (store.lockCount || 0) + 1;
  // 上锁瞬间快照 digit 气泡 id，挂到事件上（主进程随 lock POST 写入 pending，不依赖事后 DOM）。
  const snap = snapshotRecentOutgoingExclusionState();
  recordDlpEvent(
    store,
    buildRecentDlpMetadata(agg, recentWindowActionType(agg, match), store, {
      triggerText,
      locked: true,
      policyMatch: match,
      pendingExclusionMessageIds: snap.excluded_message_ids
    })
  );
}

function handleRecentWindowRisk(agg: AggregateRisk, match: RecentWindowPolicyMatch): void {
  const store = ensureRecentDlpStore();
  if (isAcknowledgedRisk(agg)) return;
  if (store.lastAlertHash === agg.risk_hash) {
    store.dedupSkippedCount = (store.dedupSkippedCount || 0) + 1;
    return;
  }
  store.lastAlertHash = agg.risk_hash;
  const triggerText = collectRecentDlpTriggerText(readRecentMessages());
  if (match.highestLevel === "LEVEL_1_LOCK_CHAT") {
    applyRecentWindowLock(agg, match, triggerText);
    return;
  }
  // L2/L3：仅报警，不锁定会话
  recordDlpEvent(
    store,
    buildRecentDlpMetadata(agg, recentWindowActionType(agg, match), store, {
      triggerText,
      locked: false,
      policyMatch: match
    })
  );
}

function lockChat(agg: AggregateRisk): void {
  const match = evaluateRecentWindowPolicies(agg);
  if (!match.ids.length) return;
  handleRecentWindowRisk(agg, match);
}

export function scanRecentWindow(): Record<string, unknown> {
  const store = ensureRecentDlpStore();
  const msgs = readRecentMessages();
  const agg = aggregateRecentRisk(msgs, { threshold: recentDlpThreshold(), windowSize: recentDlpWindowSize() });
  store.lastRiskHash = agg.risk_hash;
  store.lastScan = {
    risk_detected: agg.risk_detected,
    risk_types: agg.risk_types,
    digit_unit_count: agg.digit_unit_count,
    message_count_involved: agg.message_count_involved
  };
  const match = evaluateRecentWindowPolicies(agg);
  // 最近10条改为「发送时」判定；DOM 扫描仅更新诊断，不自动锁/报警。
  let suppressReason = "send_time_only";
  if (isWaTakeoverTargetMaskActive()) {
    suppressReason = "takeover_mask_active";
  } else if (!match.ids.length) {
    suppressReason = "policy_not_matched";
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
    suppress_reason: suppressReason,
    auto_apply: false,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
}

/**
 * 解锁（RBAC）：Agent 不可；Admin 可。
 * 关键修复：风险消息属聊天历史无法删除，旧逻辑「风险仍在则拒绝」导致永远解不开 + observer 立刻重锁。
 * 新逻辑：Admin 解锁 = **确认（acknowledge）当前会话+当前风险**，observer 不再对同一风险自动重锁；
 *        但若出现**不同/升级的风险**（risk_hash 变化）仍会重新锁定。审计仍记录，不删报警。
 */
export function unlockChat(opts?: { role?: string }): Record<string, unknown> {
  const store = ensureRecentDlpStore();
  const role = (opts && opts.role) || (store.ctx && store.ctx.role) || "Agent";
  const liveAgg = aggregateRecentRisk(readRecentMessages(), {
    threshold: recentDlpThreshold(),
    windowSize: recentDlpWindowSize()
  });
  // 发送时锁定可能含「被拦草稿」指纹，优先 acknowledge 当时应用的聚合。
  const reqAgg =
    store.lastAppliedAgg && store.lastAppliedAgg.risk_hash ? store.lastAppliedAgg : liveAgg;
  recordDlpEvent(store, buildRecentDlpMetadata(reqAgg, "RECENT_MESSAGE_DLP_UNLOCK_REQUESTED", store));
  if (role !== "Admin") {
    return { unlocked: false, reason_code: "role_not_allowed", role, no_chat_text_logged: true };
  }
  // Admin 解锁：确认当前风险（绑定到具体会话），同一发送窗口风险不再重锁
  if (reqAgg.risk_detected || store.locked) {
    if (!store.acknowledgedRisks) store.acknowledgedRisks = [];
    const k = ackKeyFor(reqAgg.risk_hash || store.lastRiskHash || "unlock");
    if (store.acknowledgedRisks.indexOf(k) < 0) store.acknowledgedRisks.push(k);
    if (!store.acknowledgedRiskScopes) store.acknowledgedRiskScopes = [];
    store.acknowledgedRiskScopes.push({
      conv_key: currentConversationKey(),
      message_fingerprint_hashes: reqAgg.message_fingerprint_hashes || [],
      digit_unit_count: reqAgg.digit_unit_count,
      bubble_count: getWaMessageRowStats().count
    });
    if (store.acknowledgedRiskScopes.length > 100) store.acknowledgedRiskScopes.shift();
  }
  store.locked = false;
  store.lockRiskTypes = [];
  store.lockReason = null;
  store.lastAppliedAgg = null;
  const snap = snapshotRecentOutgoingExclusionState();
  const excludedIds = snap.excluded_message_ids;
  mergeExcludedMessageIds(excludedIds);
  uninstallLockGuards();
  hideLockOverlay();
  recordDlpEvent(store, buildRecentDlpMetadata(reqAgg, "RECENT_MESSAGE_DLP_UNLOCKED", store));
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
    platform: "whatsapp",
    no_chat_text_logged: true
  };
}

/** 后台仍有锁定记录时，恢复本地锁定（不重复上报 LOCKED 事件）。 */
export function restoreRemoteSessionLock(): Record<string, unknown> {
  const store = ensureRecentDlpStore();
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
    recent_window_size: recentDlpWindowSize(),
    severity: "high",
    risk_hash: store.lastRiskHash || "remote_session_lock",
    reason_code: store.lockReason || "remote_session_lock"
  });
  return { restored: true, locked: true, no_chat_text_logged: true };
}

/* ----------------------- Observer 自动检测 ----------------------- */
export function startRecentDlpObserver(): boolean {
  const store = ensureRecentDlpStore();
  if (store.observer) return true;
  if (typeof MutationObserver === "undefined") return false;
  // 挂 body：#main 在未打开会话时不存在，切会话也可能重建。只挂 #main 会漏扫。
  const root = document.body || document.querySelector("#main");
  if (!root) return false;
  const obs = new MutationObserver((): void => {
    if (store.observerTimer) return; // debounce
    store.observerTimer = setTimeout(() => {
      store.observerTimer = null;
      try {
        if (store.enabled) scanRecentWindow();
      } catch {
        /* observer 不抛错、不记录原文 */
      }
    }, 250);
  });
  obs.observe(root, { childList: true, subtree: true, characterData: true });
  store.observer = obs;
  return true;
}

export function stopRecentDlpObserver(): void {
  const store = ensureRecentDlpStore();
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

/* ----------------------- 安装 / 卸载 / 状态 / 诊断 ----------------------- */
export function installRecentDlp(opts?: RecentDlpInstallOpts): Record<string, unknown> {
  const store = ensureRecentDlpStore();
  store.autoLock = !opts || opts.autoLock !== false;
  store.ctx = (opts && opts.ctx) || store.ctx || {};
  store.dlpThreshold =
    typeof opts?.threshold === "number" && opts.threshold > 0 ? opts.threshold : RECENT_DLP_THRESHOLD;
  store.dlpWindowSize =
    typeof opts?.windowSize === "number" && opts.windowSize > 0 ? opts.windowSize : RECENT_WINDOW_SIZE;
  store.recentPolicies = Array.isArray(opts?.recentPolicies) ? opts.recentPolicies.slice() : [];
  // 只合并非空豁免；空数组不得清空（策略轮询 / unknown env 曾把解锁豁免冲掉）。
  if (Array.isArray(opts?.excludedMessageIds) && opts.excludedMessageIds.length > 0) {
    mergeExcludedMessageIds(opts.excludedMessageIds);
  }
  if (typeof opts?.modelReviewEnabled === "boolean") {
    store.modelReviewEnabled = opts.modelReviewEnabled;
  }
  store.enabled = true;
  store.installed = true;
  bindRecentDlpSendHook();
  startRecentDlpObserver();
  scanRecentWindow(); // 进入即扫一次当前会话（仅诊断，不自动锁）
  return getRecentDlpStatus();
}

export function uninstallRecentDlp(): Record<string, unknown> {
  const store = ensureRecentDlpStore();
  store.enabled = false;
  store.installed = false;
  store.locked = false;
  store.aiReviewPending = false;
  store.aiReviewBlockedText = null;
  stopRecentDlpObserver();
  uninstallLockGuards();
  hideLockOverlay();
  return getRecentDlpStatus();
}

export function getRecentDlpStatus(): Record<string, unknown> {
  const store = ensureRecentDlpStore();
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
    recent_window_size: recentDlpWindowSize(),
    dlp_threshold: recentDlpThreshold(),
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
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    evidence_scope: "json_only"
  };
}

export function getRecentDlpDiagnostics(): Record<string, unknown> {
  const store = ensureRecentDlpStore();
  const allRows = listWaMessageRows();
  const outgoingRows = listWaOutgoingMessageRows();
  // 读到的「正文消息」条数与每条单位数（无原文）——用于核对是否在读对话内容而非时间戳。
  const msgs = readRecentMessages();
  const perMsgUnits = msgs.map((m) => detectNumericRisk(m).digit_unit_count);
  let mainPresent = false;
  try {
    mainPresent = !!document.querySelector("#main");
  } catch {
    mainPresent = false;
  }
  return {
    ...getRecentDlpStatus(),
    main_present: mainPresent,
    message_rows_found: allRows.length,
    outgoing_rows_found: outgoingRows.length,
    recent_messages_read: msgs.length,
    per_message_digit_units: perMsgUnits,
    acknowledged_risk_count: (store.acknowledgedRisks || []).length + (store.acknowledgedRiskScopes || []).length,
    last_scan: store.lastScan,
    lock_guard_events: store.boundEvents || [],
    overlay_present: !!store.overlayEl,
    no_chat_text_logged: true
  };
}

/* ----------------------------- 注入构建器（主进程运行，串成自包含闭包） ----------------------------- */
function buildRecentDlpDefs(): string {
  const raw = [
    "var hashStr=" + hashStr.toString() + ";",
    "var ENGLISH_NUMBER_WORDS=" + JSON.stringify(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "oh"]) + ";",
    "var RECENT_DLP_THRESHOLD=9;",
    "var RECENT_WINDOW_SIZE=10;",
    "var MAX_EXCLUDED_MESSAGE_IDS=" + String(MAX_EXCLUDED_MESSAGE_IDS) + ";",
    "var LOCK_GUARD_EVENTS=" + JSON.stringify(LOCK_GUARD_EVENTS) + ";",
    "var SEND_BLOCK_SELECTORS=" + JSON.stringify(SEND_BLOCK_SELECTORS) + ";",
    "var detectNumericRisk=" + detectNumericRisk.toString() + ";",
    "var aggregateRecentRisk=" + aggregateRecentRisk.toString() + ";",
    "var stripRecentDlpTimeNoise=" + stripRecentDlpTimeNoise.toString() + ";",
    "var ensureRecentDlpStore=" + ensureRecentDlpStore.toString() + ";",
    "var WA_TAKEOVER_OVERLAY_ID=" + JSON.stringify(WA_TAKEOVER_OVERLAY_ID) + ";",
    "var WA_TAKEOVER_BANNER_ID=" + JSON.stringify(WA_TAKEOVER_BANNER_ID) + ";",
    "var WA_RECENT_DLP_UI_ANCESTORS=" + JSON.stringify(WA_RECENT_DLP_UI_ANCESTORS) + ";",
    "var getWaConversationMessageRoot=" + getWaConversationMessageRoot.toString() + ";",
    "var isWaRecentDlpExcludedElement=" + isWaRecentDlpExcludedElement.toString() + ";",
    "var isWaTakeoverTargetMaskActive=" + isWaTakeoverTargetMaskActive.toString() + ";",
    "var isWaRecentDlpScannableRow=" + isWaRecentDlpScannableRow.toString() + ";",
    "var dedupeWaMessageRows=" + dedupeWaMessageRows.toString() + ";",
    "var WA_RECENT_DLP_TEXT_NOISE_SELS=" + JSON.stringify(WA_RECENT_DLP_TEXT_NOISE_SELS) + ";",
    "var WA_QUOTE_BLOCK_SEL=" + JSON.stringify(WA_QUOTE_BLOCK_SEL) + ";",
    "var isInsideWaQuotedMessage=" + isInsideWaQuotedMessage.toString() + ";",
    "var isWaRecentDlpMediaChrome=" + isWaRecentDlpMediaChrome.toString() + ";",
    "var sanitizeWaRecentDlpChromeText=" + sanitizeWaRecentDlpChromeText.toString() + ";",
    "var messageTextOf=" + messageTextOf.toString() + ";",
    "var listWaMessageRows=" + listWaMessageRows.toString() + ";",
    "var readWaBubbleDataId=" + readWaBubbleDataId.toString() + ";",
    "var normalizeWaExclusionMessageId=" + normalizeWaExclusionMessageId.toString() + ";",
    "var isExcludedOutgoingId=" + isExcludedOutgoingId.toString() + ";",
    "var syntheticWaExclusionId=" + syntheticWaExclusionId.toString() + ";",
    "var exclusionIdForWaOutgoing=" + exclusionIdForWaOutgoing.toString() + ";",
    "var isWaOutgoingMessage=" + isWaOutgoingMessage.toString() + ";",
    "var listWaOutgoingMessageRows=" + listWaOutgoingMessageRows.toString() + ";",
    "var readRecentOutgoingEntries=" + readRecentOutgoingEntries.toString() + ";",
    "var snapshotRecentOutgoingMessageIds=" + snapshotRecentOutgoingMessageIds.toString() + ";",
    "var snapshotRecentOutgoingExclusionState=" + snapshotRecentOutgoingExclusionState.toString() + ";",
    "var mergeExcludedMessageIds=" + mergeExcludedMessageIds.toString() + ";",
    "var setExcludedMessageIds=" + setExcludedMessageIds.toString() + ";",
    "var currentConversationKey=" + currentConversationKey.toString() + ";",
    "var ackKeyFor=" + ackKeyFor.toString() + ";",
    "var isSubsetOf=" + isSubsetOf.toString() + ";",
    "var getWaMessageRowStats=" + getWaMessageRowStats.toString() + ";",
    "var isAcknowledgedRisk=" + isAcknowledgedRisk.toString() + ";",
    "var readRecentMessages=" + readRecentMessages.toString() + ";",
    "var riskTypeLabels=" + riskTypeLabels.toString() + ";",
    "var actionTypeFor=" + actionTypeFor.toString() + ";",
    "var RECENT_POLICY_LEVEL_RANK=" + JSON.stringify(RECENT_POLICY_LEVEL_RANK) + ";",
    "var normalizeRecentPolicyLevel=" + normalizeRecentPolicyLevel.toString() + ";",
    "var policyActionForLevel=" + policyActionForLevel.toString() + ";",
    "var evaluateRecentWindowPolicies=" + evaluateRecentWindowPolicies.toString() + ";",
    "var matchRecentWindowPolicyIds=" + matchRecentWindowPolicyIds.toString() + ";",
    "var recentWindowActionType=" + recentWindowActionType.toString() + ";",
    "var handleRecentWindowRisk=" + handleRecentWindowRisk.toString() + ";",
    "var applyRecentWindowLock=" + applyRecentWindowLock.toString() + ";",
    "var showAiReviewOverlay=" + showAiReviewOverlay.toString() + ";",
    "var aiReviewSendGuardHandler=" + aiReviewSendGuardHandler.toString() + ";",
    "var installAiReviewSendGuards=" + installAiReviewSendGuards.toString() + ";",
    "var staggerAiReviewSentAts=" + staggerAiReviewSentAts.toString() + ";",
    "var buildAiReviewPayload=" + buildAiReviewPayload.toString() + ";",
    "var applyAiReviewPending=" + applyAiReviewPending.toString() + ";",
    "var clearAiReviewPending=" + clearAiReviewPending.toString() + ";",
    "var takeAiReviewBlockedText=" + takeAiReviewBlockedText.toString() + ";",
    "var readRecentDlpComposeText=" + readRecentDlpComposeText.toString() + ";",
    "var collectRecentDlpTriggerText=" + collectRecentDlpTriggerText.toString() + ";",
    "var collectRecentDlpSendTriggerText=" + collectRecentDlpSendTriggerText.toString() + ";",
    "var checkAndApplyRecentWindowAtSend=" + checkAndApplyRecentWindowAtSend.toString() + ";",
    "var bindRecentDlpSendHook=" + bindRecentDlpSendHook.toString() + ";",
    "var recentDlpThreshold=" + recentDlpThreshold.toString() + ";",
    "var recentDlpWindowSize=" + recentDlpWindowSize.toString() + ";",
    "var buildRecentDlpMetadata=" + buildRecentDlpMetadata.toString() + ";",
    "var recordDlpEvent=" + recordDlpEvent.toString() + ";",
    "var drainRecentDlpEvents=" + drainRecentDlpEvents.toString() + ";",
    "var recentDlpGuardHandler=" + recentDlpGuardHandler.toString() + ";",
    "var installLockGuards=" + installLockGuards.toString() + ";",
    "var uninstallLockGuards=" + uninstallLockGuards.toString() + ";",
    "var hideLockOverlay=" + hideLockOverlay.toString() + ";",
    "var showLockOverlay=" + showLockOverlay.toString() + ";",
    "var lockChat=" + lockChat.toString() + ";",
    "var scanRecentWindow=" + scanRecentWindow.toString() + ";",
    "var unlockChat=" + unlockChat.toString() + ";",
    "var restoreRemoteSessionLock=" + restoreRemoteSessionLock.toString() + ";",
    "var startRecentDlpObserver=" + startRecentDlpObserver.toString() + ";",
    "var stopRecentDlpObserver=" + stopRecentDlpObserver.toString() + ";",
    "var installRecentDlp=" + installRecentDlp.toString() + ";",
    "var uninstallRecentDlp=" + uninstallRecentDlp.toString() + ";",
    "var getRecentDlpStatus=" + getRecentDlpStatus.toString() + ";",
    "var getRecentDlpDiagnostics=" + getRecentDlpDiagnostics.toString() + ";",
    // CommonJS exports / namespace 别名
    "var exports={ENGLISH_NUMBER_WORDS:ENGLISH_NUMBER_WORDS,RECENT_DLP_THRESHOLD:RECENT_DLP_THRESHOLD,RECENT_WINDOW_SIZE:RECENT_WINDOW_SIZE,stripRecentDlpTimeNoise:stripRecentDlpTimeNoise};",
    "var wa_visible_redaction_js_1={hashStr:hashStr};",
    "var numeric_sequence_detector_js_1={detectNumericRisk:detectNumericRisk,aggregateRecentRisk:aggregateRecentRisk,stripRecentDlpTimeNoise:stripRecentDlpTimeNoise,ENGLISH_NUMBER_WORDS:ENGLISH_NUMBER_WORDS,RECENT_DLP_THRESHOLD:RECENT_DLP_THRESHOLD,RECENT_WINDOW_SIZE:RECENT_WINDOW_SIZE};"
  ].join("\n");
  return localizeInjectionSource(raw);
}

export function buildRecentDlpEnableInjection(opts?: RecentDlpInstallOpts): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn installRecentDlp(" + JSON.stringify(opts || {}) + ");})()";
}
export function buildRecentDlpDisableInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn uninstallRecentDlp();})()";
}
export function buildRecentDlpStatusInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn getRecentDlpStatus();})()";
}
export function buildRecentDlpDiagInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn getRecentDlpDiagnostics();})()";
}
export function buildRecentDlpScanInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn scanRecentWindow();})()";
}
export function buildRecentDlpDrainInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn drainRecentDlpEvents();})()";
}
export function buildRecentDlpUnlockInjection(opts?: { role?: string }): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn unlockChat(" + JSON.stringify(opts || {}) + ");})()";
}
export function buildRecentDlpSnapshotExclusionsInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn snapshotRecentOutgoingExclusionState();})()";
}
export function buildRecentDlpRestoreLockInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn restoreRemoteSessionLock();})()";
}

export function buildRecentDlpClearAiReviewInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn clearAiReviewPending();})()";
}

export function buildRecentDlpTakeAiBlockedTextInjection(): string {
  return "(function(){" + buildRecentDlpDefs() + "\nreturn takeAiReviewBlockedText();})()";
}

/** 主进程写入/合并豁免 id（换设备拉取后注入）。空列表不改动，避免误清空。 */
export function buildRecentDlpSetExclusionsInjection(ids: string[]): string {
  return (
    "(function(){" +
    buildRecentDlpDefs() +
    "\nreturn mergeExcludedMessageIds(" +
    JSON.stringify(ids || []) +
    ");})()"
  );
}

/** 主进程译发/确认发送前：始终注入最新 defs 后直接评估（不依赖页内旧 hook）。 */
export function buildRecentDlpCheckAtSendInjection(
  composeText: string,
  excludedMessageIds?: string[]
): string {
  const payload = JSON.stringify(String(composeText || ""));
  const excl = Array.isArray(excludedMessageIds)
    ? excludedMessageIds.filter((x) => typeof x === "string" && !!String(x).trim())
    : [];
  const mergeLine =
    excl.length > 0 ? "mergeExcludedMessageIds(" + JSON.stringify(excl) + ");\n" : "";
  return (
    "(function(){try{" +
    buildRecentDlpDefs() +
    "\n" +
    mergeLine +
    "return checkAndApplyRecentWindowAtSend(" +
    payload +
    ");" +
    "}catch(e){return{hit:false,blocked:false,locked:false,reason_code:\"check_error\"};}})()"
  );
}
