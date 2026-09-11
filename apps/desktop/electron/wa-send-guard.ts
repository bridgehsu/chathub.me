import { redactText, buildRedactTextInjectionSource } from "./redaction.js";
import { hashStr } from "./wa-visible-redaction.js";
import { localizeInjectionSource } from "./ui-locale.js";

/*
 * M3.9 — Outbound Sensitive Replacement Send Guard（注入 WhatsApp 页面上下文）。
 *
 * 红线（safety-critical）：
 *  - 原文绝不外发：命中敏感即 capture 阶段 preventDefault + stopImmediatePropagation，原始发送事件被吃掉。
 *  - 实际发送内容只可能是固定占位符（默认 "🔒"）。占位符自动发送前必须经 composeIsPlaceholderOnly 硬门禁
 *    （compose 内容严格等于占位符 且 detectOutboundSensitiveTypes 复检为零命中）才点击发送按钮。
 *  - 占位符自动发送的唯一负载只能是占位符；普通文本的发送翻译走 DLP/敏感检测之后的独立门禁。
 *  - 绝不记录敏感原文：日志 / JSON / DOM HTML / 审计 metadata 一律只含类型 / 数量 / severity / 不可逆 hash。
 *
 * 三层加固（修复真机「原文仍被发出」）：
 *  1. 命中层：多 selector fallback 覆盖新版 WhatsApp（Lexical 编辑器 / 本地化 aria-label / 新 data-icon），
 *     selector 失效输出诊断而非静默放行（platform-dom-adapter）。
 *  2. 时序层：监听挂到 window 捕获阶段（传播链最顶层，先于 document/React），多事件拦截
 *     keydown / keypress / beforeinput(insertParagraph|insertLineBreak)。
 *  3. 读取层：用事件 target 的 closest contenteditable 定位实际编辑器（避免抓错元素读到空文本而放行）。
 *
 * 自包含：每个函数经 Function.toString() 注入，同源用于 jsdom 单测与 m3_9-injection-check。
 * 句柄存 window.__hxSendGuard，独立命名空间（与 __hxVR / __hx 隔离），可启停 / 卸载。
 *
 * ⚠ 本模块是 send-guard 静态扫描的唯一 vetted 例外文件（替换 + 占位符自动发送），
 *    必须保留安全门禁标记（composeIsPlaceholderOnly / SEND_GUARD_PLACEHOLDER / preventDefault /
 *    detectOutboundSensitiveTypes / stopImmediatePropagation / original_sent_to_platform），否则构建失败。
 */

export type OutboundSeverity = "low" | "medium" | "high" | "critical";

export interface OutboundHit {
  type: string;
  count: number;
  severity: OutboundSeverity;
  hash: string;
}

export interface OutboundDetection {
  hits: OutboundHit[];
  total: number;
  anyHit: boolean;
  maxSeverity: OutboundSeverity | "none";
  attempted_message_hash: string;
}

export interface SendGuardCtx {
  user_id?: string;
  role?: string;
  tenant_id?: string;
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
}

export interface SendGuardMetadata {
  platform: string;
  user_id: string;
  role: string;
  tenant_id: string;
  account_env_id: string;
  conversation_fingerprint_hash: string;
  attempted_message_hash: string;
  sensitive_types: string[];
  sensitive_counts: Record<string, number>;
  severity: string;
  action_type: string;
  reason_code: string;
  replacement_payload_type: string;
  replacement_payload_hash: string;
  sent_to_platform: boolean | string;
  sent_payload_safe: boolean;
  original_sent_to_platform: false;
  no_chat_text_logged: boolean;
  no_sensitive_value_logged: true;
  policy_rule_ids?: string[];
  policy_levels?: string[];
  policy_action?: string;
  policy_counts?: Record<string, number>;
  risk_hash?: string;
  trigger_text?: string;
  timestamp: string;
}

interface SendGuardOutcome {
  action_type: string;
  sent_to_platform: boolean | string;
  sent_payload_safe: boolean;
  reason_code: string;
}

export interface SendGuardPolicyRule {
  id: string;
  name: string;
  level: "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY";
  rule_type: string;
  enabled: boolean;
  priority?: number;
  conditions?: {
    keywords?: string[];
    regex?: string;
    sensitive_types?: string[];
    digit_unit_threshold?: number;
    recent_window_size?: number;
  };
  actions?: string[];
  placeholder?: string;
  applies_to_roles?: string[];
  applies_to_platforms?: string[];
  scan_direction?: string;
  recent_window_size?: number;
}

interface SendGuardPolicyEval {
  matched: boolean;
  action: "lock_chat" | "replace_with_placeholder" | "alert_only" | "none";
  highest_level: SendGuardPolicyRule["level"] | "none";
  matched_policy_ids: string[];
  matched_policy_names: string[];
  levels: SendGuardPolicyRule["level"][];
  sensitive_types: string[];
  matched_keywords: string[];
  counts: Record<string, number>;
  risk_hash: string;
  message_hash: string;
  reason_code: string;
  placeholder: string;
}

/** 每次发送手势的决策轨迹（metadata-only，仅 text_len 长度无原文）。用于真机定位失败层。 */
interface SendGuardTraceEntry {
  t: string;
  type: string;
  enabled: boolean;
  compose_found: boolean;
  compose_selector: string | null;
  text_len: number;
  detected: boolean;
  types: string[];
  blocked: boolean;
  replaced: boolean;
  replaced_to_placeholder: boolean;
  send_button_found: boolean;
  send_selector: string | null;
  outcome: string;
}

interface SendGuardNativeRequest {
  id: number;
  action: "replace_placeholder" | "replace_and_send_placeholder" | "replace_safe_text_and_send";
  placeholder: string;
  safe_text?: string;
  reason_code: string;
  created_at: string;
  no_chat_text_logged: true;
  no_sensitive_value_logged: true;
}

interface SendGuardArchiveDraft {
  id: number;
  original_text: string;
  final_text: string;
  reason_code: string;
  created_at: string;
}

export interface SendGuardOutboundTranslationRequest {
  id: number;
  trace_id: string;
  redacted_text: string;
  target_lang: string;
  source_lang: string;
  conversation_fingerprint_hash: string;
  message_fingerprint_hash: string;
  redacted_char_count: number;
  no_chat_text_logged: true;
  no_sensitive_value_logged: true;
}

interface SendGuardStore {
  installed: boolean;
  enabled: boolean;
  version: string;
  placeholder: string;
  autoSendPlaceholder: boolean;
  ctx: SendGuardCtx;
  listenerTarget: string;
  handlers: Record<string, (e: Event) => void>;
  boundEvents: string[];
  events: SendGuardMetadata[];
  blockedCount: number;
  placeholderSentCount: number;
  blockedNoSendCount: number;
  highRiskAttemptCount: number;
  pasteWarnedCount: number;
  postSendLeakCount: number;
  pendingAlertCount: number;
  lastBlockedAt: string | null;
  watcherObserver: MutationObserver | null;
  watchedOutgoing: WeakSet<Element> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  // 诊断计数（无原文）
  sendGestureCount: number;
  gestureBlockedCount: number;
  gestureNoComposeCount: number;
  lastGestureType: string | null;
  lastGestureBlocked: boolean;
  trace: SendGuardTraceEntry[];
  // 边输入边消毒（race-immune：发送前盒子里就不含原文，绕过 keydown 抢跑问题）
  autoSanitizeInput: boolean;
  sanitizing: boolean;
  inputSanitizedCount: number;
  // 防「Lexical 回滚 → 反复消毒 → 多个🔒」死循环：同一段无法消毒的内容只尝试一次
  failedContentHash: string | null;
  nativeRequests: SendGuardNativeRequest[];
  nativeRequestSeq: number;
  nativeRequestPending: boolean;
  archiveDrafts: SendGuardArchiveDraft[];
  archiveDraftSeq: number;
  placeholderInputBlockUntil: number;
  policyRules: SendGuardPolicyRule[];
  policyLocked: boolean;
  policyLockReason: string | null;
  policyLockRuleIds: string[];
  policyLockLevel: string | null;
  policyAlertCount: number;
  policyReplaceCount: number;
  policyLockCount: number;
  policyEventDedup: string[];
  outboundTranslationEnabled: boolean;
  outboundTranslationTargetLang: string;
  outboundTranslationSourceLang: string;
  outboundTranslationRequests: SendGuardOutboundTranslationRequest[];
  outboundTranslationSeq: number;
  outboundTranslationPendingHashes: string[];
  outboundTranslationReadyHash: string | null;
  keywordMaskedReadyHash: string | null;
  dlpSafeSendUntil: number;
  /** 译发预览 IPC 短冷却，避免 pointerdown+click 重复打开弹窗 */
  outboundPreviewCooldownUntil: number;
  outboundTranslationRequestedCount: number;
  outboundTranslationCompletedCount: number;
  outboundTranslationFailedCount: number;
  /** Windows IME：compositionstart/end 跟踪，避免仅靠 KeyboardEvent.isComposing */
  imeComposing: boolean;
}

/** 默认安全占位符（scanner 必查标记）。后续可配置，不发空文本。 */
export const SEND_GUARD_PLACEHOLDER = "🔒";

/** compose 编辑器 selector fallback（新→旧；覆盖 Lexical / role=textbox / data-tab / 旧 data-testid）。 */
const COMPOSE_SELECTORS = [
  '[data-testid="conversation-compose-box-input"]',
  'footer div[contenteditable="true"][data-lexical-editor="true"]',
  'footer [contenteditable="true"][role="textbox"]',
  'footer [contenteditable="true"][data-tab]',
  'footer [contenteditable="true"][aria-label]',
  'footer [contenteditable="true"]',
  '#main [contenteditable="true"][data-lexical-editor="true"]',
  '#main [contenteditable="true"][role="textbox"]',
  '#main footer [contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"][data-lexical-editor="true"]'
];

/** 发送按钮 selector fallback（新 data-icon / 旧 / 本地化 aria-label，含中文）。 */
const SEND_SELECTORS = [
  '[data-testid="send"]',
  'button[aria-label="Send"]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="发送"]',
  'span[data-icon="send"]',
  'span[data-icon="wds-ic-send-filled"]',
  'span[data-icon^="send"]',
  'span[data-icon$="send"]',
  '[data-icon="send"]',
  'footer button[data-tab][aria-label]',
  'footer [role="button"][aria-label*="Send" i]',
  'footer [role="button"][aria-label*="发送"]'
];

/**
 * WhatsApp「编辑消息」确认控件（勾选 / Save）。
 * 覆盖：footer 内联编辑 + 独立「编辑消息」弹窗（role=dialog）。
 * 不匹配气泡已读勾（msg-dblcheck / status-check）。
 */
const EDIT_CONFIRM_ICON_SELECTORS = [
  'span[data-icon="checkmark"]',
  'span[data-icon="wds-ic-checkmark"]',
  'span[data-icon="check"]',
  '[data-icon="checkmark"]',
  '[data-icon="check"]',
  '[data-icon="wds-ic-checkmark"]'
];

const EDIT_CONFIRM_ARIA_SELECTORS = [
  'button[aria-label="Save"]',
  'button[aria-label*="Save" i]',
  'button[aria-label*="保存"]',
  'button[aria-label*="确认"]',
  'button[aria-label*="Done" i]',
  '[role="button"][aria-label*="Save" i]',
  '[role="button"][aria-label*="保存"]',
  '[role="button"][aria-label*="确认"]'
];

/** 注入/诊断用：footer + 弹窗作用域的确认控件选择器。 */
const EDIT_CONFIRM_SELECTORS = [
  ...EDIT_CONFIRM_ICON_SELECTORS.map((s) => '[role="dialog"] ' + s),
  ...EDIT_CONFIRM_ARIA_SELECTORS.map((s) => '[role="dialog"] ' + s),
  ...EDIT_CONFIRM_ICON_SELECTORS.map((s) => "footer " + s),
  ...EDIT_CONFIRM_ARIA_SELECTORS.map((s) => "footer " + s)
];

/** 气泡内勾选图标，排除以免误拦已读状态。 */
const MESSAGE_BUBBLE_SEL = '[data-testid="msg-container"], .message-out, .message-in';
/** 监听的事件（window 捕获）。input 用于「边输入边消毒」（race-immune），其余用于发送拦截。
 * keyup：Windows 中文 IME 后部分环境仅在 keyup 才露出真正的 Enter。 */
const SEND_GUARD_EVENTS = [
  "input",
  "keydown",
  "keyup",
  "keypress",
  "beforeinput",
  "pointerdown",
  "mousedown",
  "click",
  "paste",
  "compositionstart",
  "compositionend"
];

export function ensureSendGuardStore(): SendGuardStore {
  const w = window as unknown as { __hxSendGuard?: SendGuardStore };
  if (!w.__hxSendGuard) {
    w.__hxSendGuard = {
      installed: false,
      enabled: false,
      version: "m3.9.1",
      placeholder: "🔒",
      autoSendPlaceholder: true,
      ctx: {},
      listenerTarget: "window",
      handlers: {},
      boundEvents: [],
      events: [],
      blockedCount: 0,
      placeholderSentCount: 0,
      blockedNoSendCount: 0,
      highRiskAttemptCount: 0,
      pasteWarnedCount: 0,
      postSendLeakCount: 0,
      pendingAlertCount: 0,
      lastBlockedAt: null,
      watcherObserver: null,
      watchedOutgoing: null,
      retryTimer: null,
      sendGestureCount: 0,
      gestureBlockedCount: 0,
      gestureNoComposeCount: 0,
      lastGestureType: null,
      lastGestureBlocked: false,
      trace: [],
      autoSanitizeInput: true,
      sanitizing: false,
      inputSanitizedCount: 0,
      failedContentHash: null,
      nativeRequests: [],
      nativeRequestSeq: 0,
      nativeRequestPending: false,
      archiveDrafts: [],
      archiveDraftSeq: 0,
      placeholderInputBlockUntil: 0,
      policyRules: [],
      policyLocked: false,
      policyLockReason: null,
      policyLockRuleIds: [],
      policyLockLevel: null,
      policyAlertCount: 0,
      policyReplaceCount: 0,
      policyLockCount: 0,
      policyEventDedup: [],
      outboundTranslationEnabled: false,
      outboundTranslationTargetLang: "en",
      outboundTranslationSourceLang: "auto",
      outboundTranslationRequests: [],
      outboundTranslationSeq: 0,
      outboundTranslationPendingHashes: [],
      outboundTranslationReadyHash: null,
      keywordMaskedReadyHash: null,
      dlpSafeSendUntil: 0,
      outboundPreviewCooldownUntil: 0,
      outboundTranslationRequestedCount: 0,
      outboundTranslationCompletedCount: 0,
      outboundTranslationFailedCount: 0,
      imeComposing: false
    };
  }
  if (typeof w.__hxSendGuard.imeComposing !== "boolean") w.__hxSendGuard.imeComposing = false;
  return w.__hxSendGuard;
}

/* ----------------------- 检测（复用 M3.3 redaction 引擎，绝不回传原文/脱敏文） ----------------------- */
export function detectOutboundSensitiveTypes(text: string): OutboundDetection {
  const SEVERITY: Record<string, OutboundSeverity> = {
    MNEMONIC: "critical",
    CRYPTO_ADDRESS: "high",
    BANK_CARD: "high",
    PHONE: "high",
    EMAIL: "medium",
    ADDRESS: "medium"
  };
  const RANK: Record<string, number> = { none: -1, low: 0, medium: 1, high: 2, critical: 3 };
  const hits: OutboundHit[] = [];
  if (!text || !text.trim()) {
    return { hits, total: 0, anyHit: false, maxSeverity: "none", attempted_message_hash: hashStr("") };
  }
  let red;
  try {
    red = redactText(text);
  } catch {
    return { hits, total: 0, anyHit: false, maxSeverity: "none", attempted_message_hash: hashStr(text) };
  }
  const c = red.counts;
  const pairs: [string, number][] = [
    ["MNEMONIC", c.mnemonic],
    ["CRYPTO_ADDRESS", c.crypto],
    ["BANK_CARD", c.bankCard],
    ["PHONE", c.phone],
    ["EMAIL", c.email],
    ["ADDRESS", c.address]
  ];
  let maxSeverity: OutboundSeverity | "none" = "none";
  let total = 0;
  for (const p of pairs) {
    const type = p[0];
    const count = p[1];
    if (count > 0) {
      const sev = SEVERITY[type] || "medium";
      hits.push({ type, count, severity: sev, hash: hashStr(type + "|" + count) });
      total += count;
      if (RANK[sev] > RANK[maxSeverity]) maxSeverity = sev;
    }
  }
  return { hits, total, anyHit: hits.length > 0, maxSeverity, attempted_message_hash: hashStr(text) };
}

/* ----------------------- compose / send 按钮定位（selector fallback + 诊断） ----------------------- */
export function findComposeWithSelector(): { el: Element | null; selector: string | null } {
  for (const s of COMPOSE_SELECTORS) {
    let el: Element | null = null;
    try {
      el = document.querySelector(s);
    } catch {
      el = null;
    }
    if (el) return { el, selector: s };
  }
  return { el: null, selector: null };
}

/**
 * WhatsApp 自带「编辑消息」弹窗（非 footer）。
 * 标题多为「编辑消息」/「Edit message」；内含 contenteditable + 绿色勾选确认。
 */
export function getWaEditMessageDialog(): Element | null {
  try {
    const candidates = document.querySelectorAll(
      '[role="dialog"], [data-animate-modal-popup="true"], [data-animate-modal-body="true"], [data-animate-modal-backdrop="true"] + div'
    );
    for (let i = 0; i < candidates.length; i++) {
      const d = candidates[i];
      const label = ((d.getAttribute("aria-label") || "") + " " + (d.textContent || "")).slice(0, 600);
      if (!/编辑消息|Edit message/i.test(label)) continue;
      if (d.querySelector && d.querySelector('[contenteditable="true"]')) return d;
    }
    // 标题节点上溯：真机偶发无 role=dialog
    const nodes = document.querySelectorAll("h1, h2, h3, header, span, div");
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const t = (n.textContent || "").trim();
      if (t !== "编辑消息" && !/^Edit message$/i.test(t)) continue;
      let root: Element | null = n.closest('[role="dialog"]') || n.parentElement;
      for (let up = 0; up < 8 && root; up++) {
        if (root.querySelector && root.querySelector('[contenteditable="true"]')) {
          const hasConfirm =
            !!root.querySelector(EDIT_CONFIRM_ICON_SELECTORS.join(",")) ||
            !!root.querySelector(EDIT_CONFIRM_ARIA_SELECTORS.join(","));
          if (hasConfirm) return root;
        }
        root = root.parentElement;
      }
    }
  } catch {
    /* */
  }
  return null;
}

export function getEditDialogComposeEl(): Element | null {
  const dialog = getWaEditMessageDialog();
  if (!dialog || !dialog.querySelector) return null;
  try {
    return dialog.querySelector('[contenteditable="true"]');
  } catch {
    return null;
  }
}

export function getComposeEl(): Element | null {
  // 编辑弹窗打开时优先读弹窗输入框，避免读到 footer 空草稿而漏拦
  return getEditDialogComposeEl() || findComposeWithSelector().el;
}

/** 该 contenteditable 是否为「聊天消息编辑器」。宽松：只要不在左侧搜索/列表，就按消息编辑器处理
 *  （real WhatsApp 结构多变，footer/#main 定位常失效；唯一另一个 contenteditable 是左侧搜索框）。 */
export function isMessageComposer(el: Element | null): boolean {
  if (!el) return false;
  try {
    if (el.closest('[data-testid="chat-list-search"]')) return false;
    if (el.closest("#side")) return false; // 左侧整列（含搜索）
    if (el.closest('[aria-label*="Search" i]') || el.closest('[title*="搜索"]')) return false;
    // 编辑消息弹窗内的输入框视为消息编辑器
    if (el.closest('[role="dialog"]')) return true;
  } catch {
    /* */
  }
  return true;
}

/** 优先从事件 target 的 closest contenteditable 定位实际编辑器；回退到 focused editable / 全局查询。 */
export function composerFromEvent(e: Event): Element | null {
  try {
    const t = e.target as Element | null;
    if (t && t.closest) {
      const ce = t.closest('[contenteditable="true"]');
      if (ce && isMessageComposer(ce)) return ce;
    }
  } catch {
    /* */
  }
  try {
    const ae = document.activeElement as Element | null;
    if (ae && ae.closest) {
      const ce2 = ae.closest('[contenteditable="true"]');
      if (ce2 && isMessageComposer(ce2)) return ce2;
    }
  } catch {
    /* */
  }
  return getComposeEl();
}

export function findSendWithSelector(): { el: Element | null; selector: string | null } {
  for (const s of SEND_SELECTORS) {
    let hit: Element | null = null;
    try {
      hit = document.querySelector(s);
    } catch {
      hit = null;
    }
    if (hit) {
      const btn = hit.tagName === "BUTTON" ? hit : hit.closest("button") || hit;
      return { el: btn, selector: s };
    }
  }
  return { el: null, selector: null };
}

export function getSendButton(): Element | null {
  return findSendWithSelector().el;
}

function resolveClickableControl(hit: Element | null): Element | null {
  if (!hit) return null;
  if (hit.tagName === "BUTTON") return hit;
  try {
    return hit.closest("button") || hit.closest('[role="button"]') || hit;
  } catch {
    return hit;
  }
}

function isInsideMessageBubble(el: Element | null): boolean {
  if (!el || !el.closest) return false;
  try {
    return !!el.closest(MESSAGE_BUBBLE_SEL);
  } catch {
    return false;
  }
}

function isEditConfirmIconName(name: string | null | undefined): boolean {
  const n = String(name || "");
  return n === "checkmark" || n === "check" || n === "wds-ic-checkmark";
}

function looksLikeEditConfirmControl(el: Element | null): boolean {
  if (!el) return false;
  try {
    if (isInsideMessageBubble(el)) return false;
    const aria = el.getAttribute("aria-label") || "";
    if (/保存|确认|完成/.test(aria) || /Save|Done/i.test(aria)) return true;
    const selfIcon = el.getAttribute("data-icon");
    if (isEditConfirmIconName(selfIcon)) return true;
    const childIcon = el.querySelector && el.querySelector("[data-icon]");
    if (childIcon && isEditConfirmIconName(childIcon.getAttribute("data-icon"))) return true;
  } catch {
    /* */
  }
  return false;
}

function findEditConfirmInRoot(root: ParentNode | null, scope: string): { el: Element | null; selector: string | null } {
  if (!root || !("querySelector" in root)) return { el: null, selector: null };
  const selectors = EDIT_CONFIRM_ICON_SELECTORS.concat(EDIT_CONFIRM_ARIA_SELECTORS);
  for (const s of selectors) {
    let hits: NodeListOf<Element>;
    try {
      hits = root.querySelectorAll(s);
    } catch {
      continue;
    }
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (isInsideMessageBubble(hit)) continue;
      if (!looksLikeEditConfirmControl(hit) && !looksLikeEditConfirmControl(hit.parentElement)) continue;
      const btn = resolveClickableControl(hit);
      if (btn) return { el: btn, selector: scope + ":" + s };
    }
  }
  return { el: null, selector: null };
}

/** 定位「编辑消息」确认勾选/Save（弹窗优先，其次 footer；避开气泡已读勾）。 */
export function findEditConfirmWithSelector(): { el: Element | null; selector: string | null } {
  const dialog = getWaEditMessageDialog();
  if (dialog) {
    const inDialog = findEditConfirmInRoot(dialog, "edit-dialog");
    if (inDialog.el) return inDialog;
  }
  try {
    const footer = document.querySelector("footer");
    if (footer) {
      const inFooter = findEditConfirmInRoot(footer, "footer");
      if (inFooter.el) return inFooter;
    }
  } catch {
    /* */
  }
  return { el: null, selector: null };
}

export function getEditConfirmButton(): Element | null {
  return findEditConfirmWithSelector().el;
}

/** 当前是否处于 WhatsApp 编辑消息模式（弹窗或 footer 确认勾选）。 */
export function isWaMessageEditMode(): boolean {
  return !!getWaEditMessageDialog() || !!getEditConfirmButton();
}

/** 提交 compose：编辑模式点确认勾，否则点发送。 */
export function getComposeSubmitButton(): Element | null {
  return getEditConfirmButton() || getSendButton();
}

/** 事件目标是否为编辑确认控件（用于手势分类）。 */
function editConfirmFromEventTarget(t: Element | null): Element | null {
  if (!t || !t.closest) return null;
  try {
    if (isInsideMessageBubble(t)) return null;
    const candidate = t.closest('button,[role="button"],[data-icon],span[data-icon]');
    if (!candidate || isInsideMessageBubble(candidate)) return null;
    const dialog = getWaEditMessageDialog();
    if (dialog && dialog.contains(candidate)) {
      if (looksLikeEditConfirmControl(candidate)) return resolveClickableControl(candidate);
      return null;
    }
    if (candidate.closest("footer") && looksLikeEditConfirmControl(candidate)) {
      return resolveClickableControl(candidate);
    }
    // 兜底：匹配作用域选择器（含 [role=dialog] / footer）
    const hit = t.closest(EDIT_CONFIRM_SELECTORS.join(","));
    if (!hit || isInsideMessageBubble(hit)) return null;
    return resolveClickableControl(hit);
  } catch {
    return null;
  }
}
/** 仅在内存读取 compose 文本；绝不写日志/JSON。 */
export function readComposeText(el: Element | null): string {
  if (!el) return "";
  const h = el as HTMLElement;
  const v = h.innerText != null ? h.innerText : el.textContent;
  return v || "";
}

/** Lexical / IM 输入框常夹零宽字符或尾换行，严格等值会导致 replace_failed。 */
function normalizeOutboundComposeText(text: string): string {
  return String(text || "")
    .replace(/[\u200b\u200c\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n+$/g, "")
    .trim();
}

/** 硬门禁：compose 内容是否「只含占位符」（严格等值 + DLP 复检零命中）。 */
export function composeIsPlaceholderOnly(el: Element | null): boolean {
  if (!el) return false;
  const store = ensureSendGuardStore();
  const text = readComposeText(el).trim();
  if (text !== store.placeholder) return false;
  return !detectOutboundSensitiveTypes(text).anyHit;
}

function composeLooksLexical(el: Element | null): boolean {
  if (!el) return false;
  try {
    return (el.hasAttribute && el.hasAttribute("data-lexical-editor")) || !!(el.closest && el.closest("[data-lexical-editor]"));
  } catch {
    return false;
  }
}

/**
 * 把 compose **整体替换**为占位符（不是追加）。关键：WhatsApp 用 Lexical，外部直接改 DOM 会被回滚，
 * 且用 Selection API 设置区间常被 Lexical 在 beforeinput 前重置 → 出现「插了 🔒 但原文还在」。
 * 因此优先用 `execCommand('selectAll')`（Lexical 的 selection 同步认它），再 `insertText` 一次性替换整段选区。
 * 多策略 + 每步校验「只剩占位符」；全部失败才 DOM 直写兜底（仍只写非敏感占位符，绝不写原文）。
 */
export function replaceComposeWithPlaceholder(el: Element | null): boolean {
  if (!el) return false;
  const store = ensureSendGuardStore();
  const ph = store.placeholder;
  const placeholderOnly = (): boolean => readComposeText(el).trim() === ph;
  // 是否 Lexical 编辑器：Lexical 会回滚直接 DOM 写入 → 绝不用 textContent 兜底（否则回滚→再消毒→多个🔒）。
  const isLexical = composeLooksLexical(el);
  const textLen = (): number => readComposeText(el).trim().length;
  try {
    (el as HTMLElement).focus();
  } catch {
    /* */
  }

  // 策略1（核心）：反复「全选 + 删除」直到**整个输入框清空**（应对 Lexical 的 selectAll 只选中一段、
  // 导致只替换某段文字的问题），再插入**一个**占位符。这样整条消息（含多段敏感/普通文字）→ 单个🔒。
  try {
    for (let i = 0; i < 10 && textLen() > 0; i++) {
      const before = textLen();
      document.execCommand("selectAll");
      document.execCommand("delete");
      if (textLen() >= before) break; // 删不动 → 停，避免死循环
    }
    document.execCommand("insertText", false, ph);
    if (placeholderOnly()) return true;
  } catch {
    /* */
  }

  // 策略2：Selection API 选中编辑器全部子节点 → insertText 替换整段选区。
  try {
    const sel = window.getSelection ? window.getSelection() : null;
    if (sel && document.createRange) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("insertText", false, ph);
      if (placeholderOnly()) return true;
    }
  } catch {
    /* */
  }

  // 策略3（**仅非 Lexical**：jsdom / 普通 contenteditable）：DOM 直写整段为单个占位符。
  // Lexical 会回滚 DOM 直写并触发新一轮 input → 多个🔒，故 Lexical 不走此兜底。
  if (!isLexical) {
    try {
      el.textContent = ph;
      try {
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: ph }));
      } catch {
        /* InputEvent 不可用时忽略 */
      }
    } catch {
      /* */
    }
  }
  return placeholderOnly();
}

function replaceComposeWithSafeText(el: Element | null, value: string): boolean {
  if (!el) return false;
  const text = String(value || "").trim();
  if (!text) return false;
  if (detectOutboundSensitiveTypes(text).anyHit) return false;
  const matches = (): boolean => normalizeOutboundComposeText(readComposeText(el)) === text;
  const isLexical = composeLooksLexical(el);
  const textLen = (): number => readComposeText(el).trim().length;
  const before = normalizeOutboundComposeText(readComposeText(el));
  if (matches()) return true;
  try {
    (el as HTMLElement).focus();
  } catch {
    /* */
  }
  const tryInsertAfterClear = (): boolean => {
    try {
      for (let i = 0; i < 10 && textLen() > 0; i++) {
        const prevLen = textLen();
        document.execCommand("selectAll");
        document.execCommand("delete");
        if (textLen() >= prevLen) break;
      }
      document.execCommand("insertText", false, text);
      if (matches()) return true;
      const after = normalizeOutboundComposeText(readComposeText(el));
      // 未清空就插入：原文「1」+ 目标「1人」→「11人」
      if (before && after === before + text) {
        document.execCommand("selectAll");
        document.execCommand("delete");
        document.execCommand("insertText", false, text);
      }
    } catch {
      /* */
    }
    return matches();
  };
  if (tryInsertAfterClear()) return true;
  try {
    const sel = window.getSelection ? window.getSelection() : null;
    if (sel && document.createRange) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("insertText", false, text);
      if (matches()) return true;
    }
  } catch {
    /* */
  }
  if (!isLexical) {
    try {
      el.textContent = text;
      try {
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }));
      } catch {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch {
      /* */
    }
  }
  return matches();
}

/**
 * 占位符自动发送（产品负责人 M3.9 授权例外）。硬门禁：compose 必须只含占位符、DLP 复检零命中，
 * 否则拒绝发送。唯一负载 = 占位符；绝不发送原文。只点发送按钮，不模拟 Enter。
 */
export function triggerSafePlaceholderSend(
  composeEl: Element | null,
  sendBtn: Element | null
): { sent: boolean; reason: string } {
  if (!composeEl || !sendBtn) return { sent: false, reason: "missing_compose_or_button" };
  if (!composeIsPlaceholderOnly(composeEl)) return { sent: false, reason: "compose_not_placeholder_only" };
  if (detectOutboundSensitiveTypes(readComposeText(composeEl)).anyHit) {
    return { sent: false, reason: "sensitive_present_abort" };
  }
  try {
    (sendBtn as HTMLElement).click();
  } catch {
    return { sent: false, reason: "send_click_failed" };
  }
  return { sent: true, reason: "ok" };
}

/* ----------------------- 审计 metadata（metadata-only，绝无原文） ----------------------- */
export function buildSendGuardMetadata(
  det: OutboundDetection,
  outcome: SendGuardOutcome,
  store: SendGuardStore,
  triggerText?: string
): SendGuardMetadata {
  const ctx = store.ctx || {};
  const sensitiveTypes: string[] = [];
  const sensitiveCounts: Record<string, number> = {};
  for (const h of det.hits) {
    sensitiveTypes.push(h.type);
    sensitiveCounts[h.type] = h.count;
  }
  const convHash =
    ctx.conversation_fingerprint_hash ||
    hashStr(typeof location !== "undefined" && location.pathname ? location.pathname : "wa");
  const snippet = (triggerText ?? readComposeText(getComposeEl()).trim()).slice(0, 4096);
  return {
    platform: "whatsapp",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash: convHash,
    attempted_message_hash: det.attempted_message_hash,
    sensitive_types: sensitiveTypes,
    sensitive_counts: sensitiveCounts,
    severity: det.maxSeverity,
    action_type: outcome.action_type,
    reason_code: outcome.reason_code,
    replacement_payload_type: "emoji_placeholder",
    replacement_payload_hash: hashStr(store.placeholder),
    sent_to_platform: outcome.sent_to_platform,
    sent_payload_safe: outcome.sent_payload_safe,
    original_sent_to_platform: false,
    trigger_text: snippet || undefined,
    no_chat_text_logged: !snippet,
    no_sensitive_value_logged: true,
    timestamp: new Date().toISOString()
  };
}

export function recordSendGuardEvent(store: SendGuardStore, meta: SendGuardMetadata): void {
  if (!store.events) store.events = [];
  store.events.push(meta);
  if (store.events.length > 500) store.events.shift(); // 封顶，防内存膨胀
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
}

const POLICY_LEVEL_RANK: Record<string, number> = {
  LEVEL_1_LOCK_CHAT: 3,
  LEVEL_2_REPLACE_AND_ALERT: 2,
  LEVEL_3_ALERT_ONLY: 1
};
const POLICY_LEVEL_ACTION: Record<string, SendGuardPolicyEval["action"]> = {
  LEVEL_1_LOCK_CHAT: "lock_chat",
  LEVEL_2_REPLACE_AND_ALERT: "replace_with_placeholder",
  LEVEL_3_ALERT_ONLY: "alert_only"
};

function policyScopeMatches(policy: SendGuardPolicyRule, store: SendGuardStore, direction: string): boolean {
  const ctx = store.ctx || {};
  const roles = policy.applies_to_roles || [];
  if (roles.length && roles.indexOf(ctx.role || "Agent") < 0) return false;
  const platforms = policy.applies_to_platforms || [];
  if (platforms.length && platforms.indexOf("whatsapp") < 0) return false;
  const dir = policy.scan_direction || "all";
  if (dir !== "all" && dir !== "both" && dir !== direction) return false;
  return true;
}

function uniqPolicyKeywords(words: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    const kw = String(raw || "").trim();
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
  }
  out.sort((a, b) => b.length - a.length);
  return out;
}

function escapeRegExpLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceMatchedKeywordsWithMask(text: string, keywords: string[], maskChar: string): string {
  let out = String(text || "");
  const uniq = uniqPolicyKeywords(keywords);
  if (!uniq.length) return out;
  for (const kw of uniq) {
    const re = new RegExp(escapeRegExpLiteral(kw), "gi");
    const repl = String(maskChar || "🔒").repeat(Math.max(kw.length, 1));
    out = out.replace(re, repl);
  }
  return out;
}

function keywordOnlyPolicyReplace(policy: SendGuardPolicyEval): boolean {
  return policy.action === "replace_with_placeholder" && policy.sensitive_types.length > 0 && policy.sensitive_types.every((t) => t === "KEYWORD");
}

/** 二级规则占位符：优先命中规则上的 placeholder，再回退 store / 默认 🔒。 */
function resolvePolicyPlaceholder(store: SendGuardStore, policy: SendGuardPolicyEval | { placeholder?: string }): string {
  const fromPolicy = typeof policy.placeholder === "string" ? policy.placeholder.trim() : "";
  const ph = fromPolicy || (store.placeholder || "").trim() || SEND_GUARD_PLACEHOLDER;
  store.placeholder = ph;
  return ph;
}

function markDlpSafeSend(store: SendGuardStore, safeText: string): void {
  const trimmed = normalizeOutboundComposeText(safeText);
  const h = hashStr(trimmed);
  store.keywordMaskedReadyHash = h;
  store.outboundTranslationReadyHash = h;
  store.dlpSafeSendUntil = Date.now() + 2500;
}

function isDlpSafeSendText(store: SendGuardStore, text: string): boolean {
  const n = normalizeOutboundComposeText(text);
  if (!n) return false;
  const h = hashStr(n);
  if (store.keywordMaskedReadyHash === h) return true;
  return outboundReadyHashMatches(store, n);
}

function consumeDlpSafeSend(store: SendGuardStore): void {
  store.keywordMaskedReadyHash = null;
  store.outboundTranslationReadyHash = null;
  store.dlpSafeSendUntil = 0;
}

function requestWaNativeReplaceAndSend(safeText: string): boolean {
  try {
    const bridge = (window as unknown as {
      hxWaBridge?: { requestNativeReplaceAndSend?: (text: string) => void };
    }).hxWaBridge;
    if (bridge && typeof bridge.requestNativeReplaceAndSend === "function") {
      bridge.requestNativeReplaceAndSend(safeText);
      return true;
    }
  } catch {
    /* */
  }
  return false;
}

function scheduleWaLevel2ReplaceAndSend(
  store: SendGuardStore,
  originalText: string,
  safeText: string,
  reasonCode: string
): void {
  const trimmed = normalizeOutboundComposeText(safeText);
  if (!trimmed) return;
  markDlpSafeSend(store, trimmed);
  enqueueArchiveDraft(originalText, trimmed, reasonCode);
  store.policyReplaceCount = (store.policyReplaceCount || 0) + 1;
  if (requestWaNativeReplaceAndSend(trimmed)) return;
  enqueueNativeReplacementRequest(store, "replace_safe_text_and_send", reasonCode, trimmed);
}

function evaluateSendGuardPolicies(text: string, direction: string, store: SendGuardStore): SendGuardPolicyEval {
  const rules = (store.policyRules || []).slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
  const matchedIds: string[] = [];
  const matchedNames: string[] = [];
  const levels: SendGuardPolicyRule["level"][] = [];
  const sensitiveTypes: string[] = [];
  const matchedKeywords: string[] = [];
  const counts: Record<string, number> = {};
  let highest: SendGuardPolicyEval["highest_level"] = "none";
  let bestRank = 0;
  let bestPriority = -1;
  let placeholder = store.placeholder || SEND_GUARD_PLACEHOLDER;
  const lower = (text || "").toLowerCase();

  const addType = (t: string, n = 1): void => {
    if (sensitiveTypes.indexOf(t) < 0) sensitiveTypes.push(t);
    counts[t] = (counts[t] || 0) + n;
  };

  for (const policy of rules) {
    if (!policy || !policy.enabled) continue;
    if (!policyScopeMatches(policy, store, direction)) continue;
    const c = policy.conditions || {};
    const localTypes: string[] = [];
    const localCounts: Record<string, number> = {};
    const addLocal = (t: string, n = 1): void => {
      if (localTypes.indexOf(t) < 0) localTypes.push(t);
      localCounts[t] = (localCounts[t] || 0) + n;
    };

    if (policy.rule_type === "KEYWORD" || policy.rule_type === "CUSTOM") {
      const keywordList = (c.keywords || []).slice();
      if (policy.rule_type === "KEYWORD" && typeof policy.name === "string") {
        const nm = policy.name.trim();
        if (nm && nm.length <= 32 && keywordList.every((k) => String(k || "").trim() !== nm)) {
          keywordList.push(nm);
        }
      }
      for (const kw of keywordList) {
        const word = String(kw || "").trim();
        if (word && lower.indexOf(word.toLowerCase()) >= 0) {
          addLocal("KEYWORD", 1);
          matchedKeywords.push(word);
        }
      }
    }
    if (policy.rule_type === "REGEX" && c.regex) {
      try {
        if (new RegExp(c.regex).test(text)) addLocal("REGEX", 1);
      } catch {
        /* bad backend regex is ignored client-side */
      }
    }
    if (policy.rule_type === "SENSITIVE_TYPE" || policy.rule_type === "CUSTOM") {
      const det = detectOutboundSensitiveTypes(text);
      const wanted = c.sensitive_types && c.sensitive_types.length ? c.sensitive_types : det.hits.map((h) => h.type);
      for (const h of det.hits) {
        if (wanted.indexOf(h.type) >= 0) addLocal(h.type, h.count);
      }
    }
    if (!localTypes.length) continue;

    matchedIds.push(policy.id);
    matchedNames.push(policy.name);
    levels.push(policy.level);
    for (const t of localTypes) addType(t, localCounts[t] || 1);
    const rank = POLICY_LEVEL_RANK[policy.level] || 0;
    const pri = typeof policy.priority === "number" ? policy.priority : 0;
    if (rank > bestRank || (rank === bestRank && pri > bestPriority)) {
      bestRank = rank;
      bestPriority = pri;
      highest = policy.level;
      placeholder = (policy.placeholder || "").trim() || store.placeholder || SEND_GUARD_PLACEHOLDER;
    }
  }

  const messageHash = hashStr("policy-message|" + (text || ""));
  const totalUnits = Object.keys(counts).reduce((a, k) => a + (counts[k] || 0), 0);
  const riskHash = hashStr("policy|" + matchedIds.slice().sort().join(",") + "|" + sensitiveTypes.slice().sort().join(",") + "|bucket:" + Math.min(totalUnits, 60));
  const matched = matchedIds.length > 0;
  return {
    matched,
    action: matched && highest !== "none" ? POLICY_LEVEL_ACTION[highest] : "none",
    highest_level: highest,
    matched_policy_ids: matchedIds,
    matched_policy_names: matchedNames,
    levels,
    sensitive_types: sensitiveTypes,
    matched_keywords: uniqPolicyKeywords(matchedKeywords),
    counts,
    risk_hash: riskHash,
    message_hash: messageHash,
    reason_code: !matched ? "policy_no_match" : highest === "LEVEL_1_LOCK_CHAT" ? "policy_level1_lock" : highest === "LEVEL_2_REPLACE_AND_ALERT" ? "policy_level2_replace" : "policy_level3_alert",
    placeholder,
  };
}

function buildSendGuardPolicyMetadata(
  policy: SendGuardPolicyEval,
  outcome: SendGuardOutcome,
  store: SendGuardStore,
  triggerText?: string
): SendGuardMetadata {
  const det: OutboundDetection = {
    hits: policy.sensitive_types.map((type) => ({
      type,
      count: policy.counts[type] || 1,
      severity: policy.highest_level === "LEVEL_1_LOCK_CHAT" ? "critical" : policy.highest_level === "LEVEL_2_REPLACE_AND_ALERT" ? "high" : "medium",
      hash: hashStr(type + "|" + (policy.counts[type] || 1))
    })),
    total: Object.keys(policy.counts).reduce((a, k) => a + (policy.counts[k] || 0), 0),
    anyHit: policy.matched,
    maxSeverity: policy.highest_level === "LEVEL_1_LOCK_CHAT" ? "critical" : policy.highest_level === "LEVEL_2_REPLACE_AND_ALERT" ? "high" : policy.highest_level === "LEVEL_3_ALERT_ONLY" ? "medium" : "none",
    attempted_message_hash: policy.message_hash
  };
  return {
    ...buildSendGuardMetadata(det, outcome, store, triggerText),
    policy_rule_ids: policy.matched_policy_ids.slice(),
    policy_levels: policy.levels.slice(),
    policy_action: policy.action,
    policy_counts: { ...policy.counts },
    risk_hash: policy.risk_hash,
    reason_code: outcome.reason_code || policy.reason_code
  };
}

function recordSendGuardPolicyEvent(
  store: SendGuardStore,
  policy: SendGuardPolicyEval,
  outcome: SendGuardOutcome,
  dedup: boolean,
  triggerText?: string
): boolean {
  const key = policy.risk_hash + "|" + policy.message_hash + "|" + outcome.action_type;
  if (dedup) {
    if (!store.policyEventDedup) store.policyEventDedup = [];
    if (store.policyEventDedup.indexOf(key) >= 0) return false;
    store.policyEventDedup.push(key);
    if (store.policyEventDedup.length > 100) store.policyEventDedup.shift();
  }
  recordSendGuardEvent(store, buildSendGuardPolicyMetadata(policy, outcome, store, triggerText));
  store.policyAlertCount = (store.policyAlertCount || 0) + 1;
  return true;
}

function setComposerPolicyLocked(locked: boolean): void {
  try {
    const el = (locked ? getComposeEl() : document.querySelector('[data-hx-policy-locked="1"]') || getComposeEl()) as HTMLElement | null;
    if (!el) return;
    if (locked) {
      el.setAttribute("data-hx-policy-locked", "1");
      el.setAttribute("aria-disabled", "true");
      el.setAttribute("contenteditable", "false");
      el.style.pointerEvents = "none";
      el.style.opacity = "0.65";
    } else if (el.getAttribute("data-hx-policy-locked") === "1") {
      el.removeAttribute("data-hx-policy-locked");
      el.removeAttribute("aria-disabled");
      el.setAttribute("contenteditable", "true");
      el.style.pointerEvents = "";
      el.style.opacity = "";
    }
  } catch {
    /* UI lock best-effort; event guard is authoritative */
  }
}

function updatePolicyLockOverlay(store: SendGuardStore): void {
  try {
    if (typeof document === "undefined" || !document.body) return;
    let el = document.getElementById("hx-policy-lock-overlay");
    if (!store.policyLocked) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
      setComposerPolicyLocked(false);
      return;
    }
    setComposerPolicyLocked(true);
    if (!el) {
      el = document.createElement("div");
      el.id = "hx-policy-lock-overlay";
      el.setAttribute("data-hx-ui", "1");
      el.style.cssText =
        "position:fixed;left:50%;bottom:92px;transform:translateX(-50%);z-index:2147483647;background:#3a1016;color:#ffd7dd;font:13px/1.4 system-ui,-apple-system,sans-serif;padding:9px 14px;border:1px solid #d94c61;border-radius:8px;box-shadow:0 3px 18px rgba(0,0,0,.35);pointer-events:none";
      document.body.appendChild(el);
    }
    el.textContent = "当前会话已被安全锁定";
  } catch {
    /* overlay failure must not unlock */
  }
}

function activatePolicyLock(store: SendGuardStore, policy: SendGuardPolicyEval, triggerText?: string): void {
  if (!store.policyLocked) store.policyLockCount = (store.policyLockCount || 0) + 1;
  store.policyLocked = true;
  store.policyLockReason = policy.reason_code;
  store.policyLockRuleIds = policy.matched_policy_ids.slice();
  store.policyLockLevel = policy.highest_level;
  store.lastBlockedAt = new Date().toISOString();
  recordSendGuardPolicyEvent(
    store,
    policy,
    { action_type: "DLP_POLICY_LEVEL1_LOCKED", sent_to_platform: false, sent_payload_safe: true, reason_code: policy.reason_code },
    true,
    triggerText
  );
  updatePolicyLockOverlay(store);
}

/** Admin 远程解锁或本地 dev 解锁：清除一级策略锁定态。 */
export function unlockPolicyLock(): Record<string, unknown> {
  const store = ensureSendGuardStore();
  store.policyLocked = false;
  store.policyLockReason = null;
  store.policyLockRuleIds = [];
  store.policyLockLevel = null;
  updatePolicyLockOverlay(store);
  return getSendGuardStatus();
}

/**
 * TTS 合成前：用「将合成的译文/正文」跑 Send Guard 策略（关键词 / 敏感类型）。
 * L1 锁定并拦截；L2 拦截（语音无法占位替换）；L3 仅报警放行；内置敏感类型一律拦截。
 * 最近10条数字窗口由主进程另调 recent-dlp check。
 */
export function evaluateTtsOutboundText(text: string): Record<string, unknown> {
  const store = ensureSendGuardStore();
  const trimmed = String(text || "").trim();
  const base = {
    ok: true,
    blocked: false,
    locked: !!store.policyLocked,
    alerted: false,
    reason: "ok",
    platform: "whatsapp",
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
  if (!trimmed) return { ...base, reason: "empty_text" };
  if (store.policyLocked) {
    return {
      ...base,
      ok: false,
      blocked: true,
      locked: true,
      reason: "policy_session_locked",
      reason_code: store.policyLockReason || "policy_session_locked"
    };
  }
  if (!store.enabled) return { ...base, reason: "send_guard_disabled" };

  let builtinHit = false;
  let builtinTypes: string[] = [];
  try {
    const det = detectOutboundSensitiveTypes(trimmed);
    builtinHit = !!det.anyHit;
    if (builtinHit) builtinTypes = (det.hits || []).map((h) => h.type);
  } catch {
    /* */
  }

  const policy = evaluateSendGuardPolicies(trimmed, "outgoing", store);

  if (policy.matched && policy.action === "alert_only" && !builtinHit) {
    recordSendGuardPolicyEvent(
      store,
      policy,
      {
        action_type: "DLP_POLICY_LEVEL3_ALERT_ONLY",
        sent_to_platform: false,
        sent_payload_safe: true,
        reason_code: "tts_policy_alert_only"
      },
      false,
      trimmed
    );
    return {
      ...base,
      alerted: true,
      reason: "policy_alert_only",
      reason_code: policy.reason_code,
      matched_policy_ids: policy.matched_policy_ids.slice(),
      highest_level: policy.highest_level
    };
  }

  if (policy.matched && policy.action === "lock_chat") {
    activatePolicyLock(store, policy, trimmed);
    return {
      ...base,
      ok: false,
      blocked: true,
      locked: true,
      reason: "policy_level1_lock",
      reason_code: policy.reason_code,
      matched_policy_ids: policy.matched_policy_ids.slice(),
      highest_level: policy.highest_level
    };
  }

  if ((policy.matched && policy.action === "replace_with_placeholder") || builtinHit) {
    if (policy.matched) {
      recordSendGuardPolicyEvent(
        store,
        policy,
        {
          action_type: "DLP_POLICY_BLOCKED_NO_SEND",
          sent_to_platform: false,
          sent_payload_safe: true,
          reason_code: "tts_policy_blocked"
        },
        false,
        trimmed
      );
    } else {
      const det = detectOutboundSensitiveTypes(trimmed);
      recordSendGuardEvent(
        store,
        buildSendGuardMetadata(
          det,
          {
            action_type: "SEND_GUARD_BLOCKED_NO_SEND",
            sent_to_platform: false,
            sent_payload_safe: true,
            reason_code: "tts_builtin_sensitive_blocked"
          },
          store,
          trimmed
        )
      );
    }
    return {
      ...base,
      ok: false,
      blocked: true,
      locked: false,
      reason: builtinHit && !(policy.matched && policy.action === "replace_with_placeholder")
        ? "builtin_sensitive_blocked"
        : "policy_level2_block_tts",
      reason_code: policy.matched ? policy.reason_code : "tts_builtin_sensitive_blocked",
      matched_policy_ids: policy.matched_policy_ids.slice(),
      highest_level: policy.matched ? policy.highest_level : "none",
      sensitive_types: builtinTypes.length ? builtinTypes : policy.sensitive_types.slice()
    };
  }

  return base;
}

/** 后台仍有锁定记录时，恢复本地一级策略锁定。 */
export function restorePolicySessionLockFromRemote(): Record<string, unknown> {
  const store = ensureSendGuardStore();
  store.policyLocked = true;
  store.policyLockReason = store.policyLockReason || "remote_session_lock";
  updatePolicyLockOverlay(store);
  return getSendGuardStatus();
}

function blockPolicyLockedEvent(e: Event): boolean {
  const store = ensureSendGuardStore();
  if (!store.enabled || !store.policyLocked) return false;
  if (e.type === "input") {
    setComposerPolicyLocked(true);
    return true;
  }
  const t = e.target as Element | null;
  let relevant = false;
  try {
    relevant =
      !!(t && t.closest && t.closest('[contenteditable="true"],footer,button,[role="button"],[data-icon]')) ||
      e.type === "keydown" ||
      e.type === "keypress" ||
      e.type === "beforeinput" ||
      e.type === "paste";
  } catch {
    relevant = true;
  }
  if (!relevant) return false;
  try {
    e.preventDefault();
    e.stopPropagation();
    if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
      (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
    }
  } catch {
    /* */
  }
  store.blockedCount = (store.blockedCount || 0) + 1;
  store.lastGestureBlocked = true;
  store.lastBlockedAt = new Date().toISOString();
  setComposerPolicyLocked(true);
  return true;
}

/** 主进程 drain：取出并清空缓冲的 metadata-only 事件。 */
export function drainSendGuardEvents(): SendGuardMetadata[] {
  const store = ensureSendGuardStore();
  const out = store.events ? store.events.slice() : [];
  store.events = [];
  return out;
}

function enqueueNativeReplacementRequest(
  store: SendGuardStore,
  action: "replace_placeholder" | "replace_and_send_placeholder" | "replace_safe_text_and_send",
  reasonCode: string,
  safeText?: string
): void {
  store.placeholderInputBlockUntil = action === "replace_safe_text_and_send" ? 0 : Date.now() + 1200;
  if (store.nativeRequestPending) return;
  store.nativeRequestPending = true;
  store.nativeRequestSeq = (store.nativeRequestSeq || 0) + 1;
  if (!store.nativeRequests) store.nativeRequests = [];
  store.nativeRequests.push({
    id: store.nativeRequestSeq,
    action,
    placeholder: store.placeholder,
    ...(action === "replace_safe_text_and_send" && safeText ? { safe_text: safeText } : {}),
    reason_code: reasonCode,
    created_at: new Date().toISOString(),
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  });
  if (store.nativeRequests.length > 20) store.nativeRequests.shift();
}

function blockPostPlaceholderInput(e: Event): boolean {
  const store = ensureSendGuardStore();
  if (!store.enabled) return false;
  if (e.type !== "beforeinput") return false;
  const ie = e as InputEvent;
  const inputType = String(ie.inputType || "");
  if (!inputType || inputType === "insertParagraph" || inputType === "insertLineBreak") return false;
  if (inputType.indexOf("insert") !== 0) return false;
  if (String(ie.data || "") === store.placeholder) return false;
  const composeEl = (() => {
    try { return composerFromEvent(e) || getComposeEl(); } catch { return getComposeEl(); }
  })();
  const text = readComposeText(composeEl).trim();
  const hasPlaceholder = text.indexOf(store.placeholder) >= 0;
  if (!hasPlaceholder && Date.now() >= (store.placeholderInputBlockUntil || 0)) return false;
  try {
    e.preventDefault();
    e.stopPropagation();
    if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
      (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
    }
  } catch {
    /* */
  }
  enqueueNativeReplacementRequest(store, "replace_placeholder", "post_placeholder_input_blocked");
  pushTrace(store, {
    t: new Date().toISOString(),
    type: "beforeinput",
    enabled: true,
    compose_found: !!composeEl,
    compose_selector: findComposeWithSelector().selector,
    text_len: text.length,
    detected: false,
    types: [],
    blocked: true,
    replaced: false,
    replaced_to_placeholder: composeIsPlaceholderOnly(composeEl),
    send_button_found: !!getSendButton(),
    send_selector: findSendWithSelector().selector,
    outcome: "post_placeholder_input_blocked"
  });
  return true;
}

export function drainSendGuardNativeRequests(): SendGuardNativeRequest[] {
  const store = ensureSendGuardStore();
  const out = store.nativeRequests ? store.nativeRequests.slice() : [];
  store.nativeRequests = [];
  store.nativeRequestPending = false;
  return out;
}

function enqueueArchiveDraft(originalText: string, finalText: string, reasonCode: string): void {
  const store = ensureSendGuardStore();
  const original = String(originalText || "").trim();
  const final_ = String(finalText || "").trim();
  if (!original || !final_) return;
  const last = store.archiveDrafts && store.archiveDrafts.length > 0 ? store.archiveDrafts[store.archiveDrafts.length - 1] : null;
  if (last && last.original_text === original && last.final_text === final_) {
    const delta = Date.now() - new Date(last.created_at).getTime();
    if (delta >= 0 && delta < 1500) return;
  }
  store.archiveDraftSeq = (store.archiveDraftSeq || 0) + 1;
  if (!store.archiveDrafts) store.archiveDrafts = [];
  store.archiveDrafts.push({
    id: store.archiveDraftSeq,
    original_text: original.slice(0, 32_768),
    final_text: final_.slice(0, 32_768),
    reason_code: String(reasonCode || "archive_capture"),
    created_at: new Date().toISOString()
  });
  if (store.archiveDrafts.length > 20) store.archiveDrafts.shift();
}

export function drainSendGuardArchiveDrafts(): SendGuardArchiveDraft[] {
  const store = ensureSendGuardStore();
  const out = store.archiveDrafts ? store.archiveDrafts.slice() : [];
  store.archiveDrafts = [];
  return out;
}

function safeOutboundLangCode(v: unknown, fallback: string): string {
  const s = String(v || "").trim().toLowerCase();
  if (/^[a-z]{2,8}(?:-[a-z0-9]{2,8})?$/.test(s)) return s;
  if (s === "auto" && fallback === "auto") return "auto";
  return fallback;
}

function outboundHash(prefix: string, text: string): string {
  const h = hashStr(text || "");
  return prefix + "_" + ("00000000" + h).slice(-8);
}

function stripWrappingQuotePair(text: string): string {
  const pairs = [
    ["\"", "\""],
    ["'", "'"],
    ["“", "”"],
    ["‘", "’"],
    ["「", "」"],
    ["『", "』"]
  ];
  let out = text.trim();
  let changed = true;
  while (changed && out.length > 1) {
    changed = false;
    for (const [open, close] of pairs) {
      if (out.startsWith(open) && out.endsWith(close) && out.slice(open.length, -close.length).trim()) {
        out = out.slice(open.length, -close.length).trim();
        changed = true;
        break;
      }
    }
  }
  return out;
}

function applyEnglishChatContractions(text: string): string {
  return text
    .replace(/\bI am\b/g, "I'm")
    .replace(/\bI will\b/g, "I'll")
    .replace(/\bI have\b/g, "I've")
    .replace(/\bI would\b/g, "I'd")
    .replace(/\bYou are\b/g, "You're")
    .replace(/\byou are\b/g, "you're")
    .replace(/\bWe are\b/g, "We're")
    .replace(/\bwe are\b/g, "we're")
    .replace(/\bThey are\b/g, "They're")
    .replace(/\bthey are\b/g, "they're")
    .replace(/\bIt is\b/g, "It's")
    .replace(/\bit is\b/g, "it's")
    .replace(/\bThat is\b/g, "That's")
    .replace(/\bthat is\b/g, "that's")
    .replace(/\bDo not\b/g, "Don't")
    .replace(/\bdo not\b/g, "don't")
    .replace(/\bDoes not\b/g, "Doesn't")
    .replace(/\bdoes not\b/g, "doesn't")
    .replace(/\bDid not\b/g, "Didn't")
    .replace(/\bdid not\b/g, "didn't")
    .replace(/\bCannot\b/g, "Can't")
    .replace(/\bcannot\b/g, "can't")
    .replace(/\bWill not\b/g, "Won't")
    .replace(/\bwill not\b/g, "won't")
    .replace(/\bIs not\b/g, "Isn't")
    .replace(/\bis not\b/g, "isn't")
    .replace(/\bAre not\b/g, "Aren't")
    .replace(/\bare not\b/g, "aren't");
}

function isAsciiChatText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) return false;
  }
  return true;
}

export function naturalizeOutboundChatTranslation(translatedText: string, targetLang = "auto"): string {
  const original = String(translatedText || "").trim();
  if (!original) return "";
  let out = original.replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n");
  out = stripWrappingQuotePair(out);
  const compactLines = out
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
  out = compactLines.join(original.length <= 280 ? " " : "\n");
  out = out
    .replace(/\s+([,.;:!?，。！？；：])/g, "$1")
    .replace(/([¿¡])\s+/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
  out = out
    .split("\n")
    .map((line) => line.trim().replace(/[.。．｡]+$/g, "").trimEnd())
    .join("\n")
    .trim();
  const lang = String(targetLang || "").toLowerCase();
  if (lang.startsWith("en") || isAsciiChatText(out)) {
    out = applyEnglishChatContractions(out);
  }
  return out || original;
}

function outboundReadyHashMatches(store: SendGuardStore, text: string): boolean {
  const ready = store.outboundTranslationReadyHash;
  if (!ready) return false;
  const trimmed = normalizeOutboundComposeText(text);
  if (!trimmed) return false;
  if (ready === hashStr(trimmed)) return true;
  const natural = naturalizeOutboundChatTranslation(trimmed, store.outboundTranslationTargetLang || "auto");
  return !!natural && ready === hashStr(natural);
}

const OUTBOUND_CONFIRM_ROOT_ID = "hx-outbound-confirm-root";
const OUTBOUND_CONFIRM_DISMISS_ID = "hx-outbound-confirm-dismiss";

type OutboundConfirmBoxSnap = {
  text: string;
  lang_label: string;
  loading: boolean;
  error: string | null;
  can_send?: boolean;
  sending?: boolean;
};

export type OutboundConfirmOverlaySnap = {
  send: OutboundConfirmBoxSnap;
  verify: OutboundConfirmBoxSnap;
  banner_error?: string | null;
};

function hxConfirmBridge(): {
  dismissOutboundTranslatePreview?: () => void;
  outboundConfirmAction?: (p: { type: string; text?: string }) => void;
  outboundComposeChanged?: (p: { text: string }) => void;
  refreshOutboundConfirmTheme?: () => void;
} {
  const w = window as unknown as {
    hxWaBridge?: Record<string, unknown>;
    hxTgBridge?: Record<string, unknown>;
  };
  return (w.hxWaBridge || w.hxTgBridge || {}) as {
    dismissOutboundTranslatePreview?: () => void;
    outboundConfirmAction?: (p: { type: string; text?: string }) => void;
    outboundComposeChanged?: (p: { text: string }) => void;
    refreshOutboundConfirmTheme?: () => void;
  };
}

function installOutboundConfirmThemeWatch(): void {
  try {
    removeOutboundConfirmThemeWatch();
    const w = window as unknown as {
      __hxWaOcThemeMo?: MutationObserver | null;
      __hxWaOcThemeTimer?: ReturnType<typeof setInterval> | null;
      __hxWaOcThemeSig?: string;
    };
    const tick = () => {
      try {
        const body = document.body;
        const bodyDark = !!(body && body.classList.contains("dark"));
        const compose =
          document.querySelector('[data-testid="conversation-compose-box-input"]') ||
          document.querySelector("footer") ||
          document.querySelector("#main footer");
        let bg = "";
        try {
          if (compose) bg = String(getComputedStyle(compose as Element).backgroundColor || "");
        } catch {
          /* */
        }
        const sig = (bodyDark ? "d" : "l") + "|" + bg;
        if (w.__hxWaOcThemeSig && w.__hxWaOcThemeSig !== sig) {
          hxConfirmBridge().refreshOutboundConfirmTheme?.();
        }
        w.__hxWaOcThemeSig = sig;
      } catch {
        /* */
      }
    };
    if (typeof MutationObserver === "function" && document.body) {
      const mo = new MutationObserver(() => tick());
      mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
      w.__hxWaOcThemeMo = mo;
    }
    w.__hxWaOcThemeTimer = setInterval(tick, 900);
    tick();
  } catch {
    /* */
  }
}

function removeOutboundConfirmThemeWatch(): void {
  try {
    const w = window as unknown as {
      __hxWaOcThemeMo?: MutationObserver | null;
      __hxWaOcThemeTimer?: ReturnType<typeof setInterval> | null;
      __hxWaOcThemeSig?: string;
    };
    if (w.__hxWaOcThemeMo) {
      try {
        w.__hxWaOcThemeMo.disconnect();
      } catch {
        /* */
      }
      w.__hxWaOcThemeMo = null;
    }
    if (w.__hxWaOcThemeTimer) {
      clearInterval(w.__hxWaOcThemeTimer);
      w.__hxWaOcThemeTimer = null;
    }
    w.__hxWaOcThemeSig = undefined;
  } catch {
    /* */
  }
}

function measureComposeBottomInset(): number {
  try {
    const compose = getComposeEl() as HTMLElement | null;
    if (compose && typeof compose.getBoundingClientRect === "function") {
      const r = compose.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) {
        return Math.max(56, Math.round(window.innerHeight - r.top + 10));
      }
    }
  } catch {
    /* */
  }
  return 72;
}

function ensureOutboundConfirmStyle(): void {
  if (document.getElementById("hx-outbound-confirm-style")) return;
  const style = document.createElement("style");
  style.id = "hx-outbound-confirm-style";
  style.textContent =
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    "{position:fixed;left:10px;right:10px;z-index:2147483645;pointer-events:auto;font:13px/1.4 system-ui,-apple-system,sans-serif;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__panel{background:#1a2332;color:#e7ecf3;border:1px solid #2d3a4f;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.45);overflow:hidden;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__head{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #2d3a4f;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__title{flex:1;font-weight:600;font-size:13px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__btn{border:0;border-radius:8px;padding:6px 10px;cursor:pointer;font:inherit;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__btn--ghost{background:transparent;color:#8b9bb4;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__btn--primary{background:#1fd18e;color:#062016;font-weight:600;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__btn--secondary{background:#243044;color:#e7ecf3;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__btn:disabled{opacity:.5;cursor:not-allowed;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__body{padding:10px;display:flex;flex-direction:column;gap:8px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__banner{color:#fca5a5;font-size:12px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__row{display:flex;align-items:stretch;gap:8px;overflow-x:auto;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__box{flex:1 1 220px;min-width:200px;border:1px solid #2d3a4f;border-radius:10px;background:#121a26;padding:8px;display:flex;flex-direction:column;gap:6px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__label{display:flex;align-items:center;gap:6px;color:#8b9bb4;font-size:12px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__pill{border:1px solid #2d3a4f;border-radius:999px;padding:1px 7px;font-size:11px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__ta{width:100%;min-height:72px;resize:vertical;box-sizing:border-box;border-radius:8px;border:1px solid #2d3a4f;background:#0f1419;color:#e7ecf3;padding:8px;font:inherit;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__err{color:#fca5a5;font-size:12px;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__actions{display:flex;gap:6px;flex-wrap:wrap;}" +
    "#" +
    OUTBOUND_CONFIRM_ROOT_ID +
    " .hx-oc__link{align-self:center;color:#8b9bb4;font-size:16px;padding:0 2px;flex:0 0 auto;}";
  document.documentElement.appendChild(style);
}

function wireOutboundConfirmPanel(root: HTMLElement): void {
  root.onclick = (e) => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    const act = t.closest("[data-hx-oc-act]") as HTMLElement | null;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    const type = act.getAttribute("data-hx-oc-act") || "";
    const bridge = hxConfirmBridge();
    if (type === "cancel" || type === "dismiss") {
      bridge.dismissOutboundTranslatePreview?.();
      return;
    }
    if (type === "send") {
      const ta = root.querySelector('[data-hx-oc-role="send"] textarea') as HTMLTextAreaElement | null;
      bridge.outboundConfirmAction?.({ type: "send", text: ta?.value || "" });
      return;
    }
    if (type === "to-verify") {
      const ta = root.querySelector('[data-hx-oc-role="send"] textarea') as HTMLTextAreaElement | null;
      bridge.outboundConfirmAction?.({ type: "to-verify", text: ta?.value || "" });
      return;
    }
    if (type === "to-send") {
      const ta = root.querySelector('[data-hx-oc-role="verify"] textarea') as HTMLTextAreaElement | null;
      bridge.outboundConfirmAction?.({ type: "to-send", text: ta?.value || "" });
    }
  };
  root.oninput = (e) => {
    const t = e.target as HTMLTextAreaElement | null;
    if (!t || t.tagName !== "TEXTAREA") return;
    const box = t.closest("[data-hx-oc-role]") as HTMLElement | null;
    const role = box?.getAttribute("data-hx-oc-role") || "";
    const bridge = hxConfirmBridge();
    if (role === "send") bridge.outboundConfirmAction?.({ type: "edit-send", text: t.value });
    if (role === "verify") bridge.outboundConfirmAction?.({ type: "edit-verify", text: t.value });
  };
}

function renderOutboundConfirmHtml(snap: OutboundConfirmOverlaySnap): string {
  const send = snap.send || { text: "", lang_label: "—", loading: false, error: null };
  const verify = snap.verify || { text: "", lang_label: "—", loading: false, error: null };
  const banner = snap.banner_error ? `<div class="hx-oc__banner">${escapeConfirmHtml(snap.banner_error)}</div>` : "";
  const sendDisabled = send.loading || send.sending || send.can_send === false || !String(send.text || "").trim();
  return (
    '<div class="hx-oc__panel" role="dialog" aria-label="确认发送翻译内容">' +
    '<div class="hx-oc__head"><div class="hx-oc__title">确认发送翻译内容</div>' +
    '<button type="button" class="hx-oc__btn hx-oc__btn--ghost" data-hx-oc-act="cancel">取消</button>' +
    '<button type="button" class="hx-oc__btn hx-oc__btn--ghost" data-hx-oc-act="dismiss" aria-label="关闭">✕</button></div>' +
    '<div class="hx-oc__body">' +
    banner +
    '<div class="hx-oc__row">' +
    '<section class="hx-oc__box" data-hx-oc-role="send"><div class="hx-oc__label">发送语<span class="hx-oc__pill">' +
    escapeConfirmHtml(send.lang_label) +
    "</span></div><textarea class=\"hx-oc__ta\" " +
    (send.loading || send.sending ? "disabled " : "") +
    ">" +
    escapeConfirmHtml(send.text) +
    "</textarea>" +
    (send.error ? '<div class="hx-oc__err">' + escapeConfirmHtml(send.error) + "</div>" : "") +
    '<div class="hx-oc__actions"><button type="button" class="hx-oc__btn hx-oc__btn--secondary" data-hx-oc-act="to-verify" ' +
    (send.loading || send.sending || !String(send.text || "").trim() ? "disabled" : "") +
    ">" +
    (send.loading ? "翻译中…" : "翻译为回译") +
    '</button><button type="button" class="hx-oc__btn hx-oc__btn--primary" data-hx-oc-act="send" ' +
    (sendDisabled ? "disabled" : "") +
    ">" +
    (send.sending ? "发送中…" : "发送") +
    "</button></div></section>" +
    '<div class="hx-oc__link" aria-hidden>⇄</div>' +
    '<section class="hx-oc__box" data-hx-oc-role="verify"><div class="hx-oc__label">回译校对<span class="hx-oc__pill">' +
    escapeConfirmHtml(verify.lang_label) +
    "</span></div><textarea class=\"hx-oc__ta\" " +
    (verify.loading || send.sending ? "disabled " : "") +
    ">" +
    escapeConfirmHtml(verify.text) +
    "</textarea>" +
    (verify.error ? '<div class="hx-oc__err">' + escapeConfirmHtml(verify.error) + "</div>" : "") +
    '<div class="hx-oc__actions"><button type="button" class="hx-oc__btn hx-oc__btn--secondary" data-hx-oc-act="to-send" ' +
    (verify.loading || send.sending || !String(verify.text || "").trim() ? "disabled" : "") +
    ">" +
    (verify.loading ? "翻译中…" : "翻译为发送语") +
    "</button></div></section>" +
    "</div></div></div>"
  );
}

function escapeConfirmHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function installOutboundComposeWatch(): void {
  const store = ensureSendGuardStore() as SendGuardStore & {
    outboundConfirmComposeHandler?: ((e: Event) => void) | null;
    outboundConfirmLastText?: string;
  };
  if (store.outboundConfirmComposeHandler) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const handler = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const text = readComposeText(getComposeEl()).trim();
        if (text === (store.outboundConfirmLastText || "")) return;
        store.outboundConfirmLastText = text;
        hxConfirmBridge().outboundComposeChanged?.({ text });
      } catch {
        /* */
      }
    }, 220);
  };
  store.outboundConfirmComposeHandler = handler;
  for (const ev of ["input", "compositionend", "keyup"]) {
    window.addEventListener(ev, handler, true);
  }
}

function removeOutboundComposeWatch(): void {
  const store = ensureSendGuardStore() as SendGuardStore & {
    outboundConfirmComposeHandler?: ((e: Event) => void) | null;
    outboundConfirmLastText?: string;
  };
  if (store.outboundConfirmComposeHandler) {
    for (const ev of ["input", "compositionend", "keyup"]) {
      window.removeEventListener(ev, store.outboundConfirmComposeHandler, true);
    }
    store.outboundConfirmComposeHandler = null;
  }
  store.outboundConfirmLastText = "";
}

/** 译发确认浮层：挂在原生输入框上方（不压缩 WebContentsView）。 */
export function mountOutboundConfirmOverlay(snap?: OutboundConfirmOverlaySnap): Record<string, unknown> {
  try {
    ensureOutboundConfirmStyle();
    removeOutboundConfirmDismissCatcher();
    let root = document.getElementById(OUTBOUND_CONFIRM_ROOT_ID) as HTMLElement | null;
    if (!root) {
      root = document.createElement("div");
      root.id = OUTBOUND_CONFIRM_ROOT_ID;
      root.setAttribute("data-hx-ui", "1");
      document.documentElement.appendChild(root);
      wireOutboundConfirmPanel(root);
    }
    const bottom = measureComposeBottomInset();
    root.style.bottom = bottom + "px";
    const payload: OutboundConfirmOverlaySnap = snap || {
      send: { text: "", lang_label: "—", loading: true, error: null, can_send: false },
      verify: { text: "", lang_label: "—", loading: true, error: null }
    };
    root.innerHTML = renderOutboundConfirmHtml(payload);

    // 透明点按层在浮层下方：点聊天区关闭；不盖住浮层与输入框
    const dismiss = document.createElement("div");
    dismiss.id = OUTBOUND_CONFIRM_DISMISS_ID;
    dismiss.setAttribute("data-hx-ui", "1");
    dismiss.setAttribute("aria-hidden", "true");
    dismiss.style.cssText =
      "position:fixed;left:0;right:0;top:0;bottom:" +
      bottom +
      "px;z-index:2147483640;background:transparent;";
    const onDown = (e: Event) => {
      try {
        e.preventDefault();
        e.stopPropagation();
        (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
      } catch {
        /* */
      }
      hxConfirmBridge().dismissOutboundTranslatePreview?.();
    };
    dismiss.addEventListener("pointerdown", onDown, true);
    dismiss.addEventListener("mousedown", onDown, true);
    document.documentElement.appendChild(dismiss);

    installOutboundComposeWatch();
    const store = ensureSendGuardStore() as SendGuardStore & { outboundConfirmLastText?: string };
    store.outboundConfirmLastText = readComposeText(getComposeEl()).trim();
    return { ok: true, bottom_inset_px: bottom };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function updateOutboundConfirmOverlay(snap: OutboundConfirmOverlaySnap): Record<string, unknown> {
  try {
    const root = document.getElementById(OUTBOUND_CONFIRM_ROOT_ID) as HTMLElement | null;
    if (!root) return mountOutboundConfirmOverlay(snap);
    const bottom = measureComposeBottomInset();
    root.style.bottom = bottom + "px";
    const sendTa = root.querySelector('[data-hx-oc-role="send"] textarea') as HTMLTextAreaElement | null;
    const verifyTa = root.querySelector('[data-hx-oc-role="verify"] textarea') as HTMLTextAreaElement | null;
    const active = document.activeElement;
    const keepSend = active === sendTa ? sendTa?.selectionStart : null;
    const keepVerify = active === verifyTa ? verifyTa?.selectionStart : null;
    root.innerHTML = renderOutboundConfirmHtml(snap);
    if (keepSend != null) {
      const ta = root.querySelector('[data-hx-oc-role="send"] textarea') as HTMLTextAreaElement | null;
      if (ta) {
        ta.focus();
        try {
          ta.setSelectionRange(keepSend, keepSend);
        } catch {
          /* */
        }
      }
    } else if (keepVerify != null) {
      const ta = root.querySelector('[data-hx-oc-role="verify"] textarea') as HTMLTextAreaElement | null;
      if (ta) {
        ta.focus();
        try {
          ta.setSelectionRange(keepVerify, keepVerify);
        } catch {
          /* */
        }
      }
    }
    const dismiss = document.getElementById(OUTBOUND_CONFIRM_DISMISS_ID);
    if (dismiss) dismiss.style.bottom = bottom + "px";
    return { ok: true, bottom_inset_px: bottom };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function unmountOutboundConfirmOverlay(): Record<string, unknown> {
  try {
    removeOutboundComposeWatch();
    removeOutboundConfirmDismissCatcher();
    const root = document.getElementById(OUTBOUND_CONFIRM_ROOT_ID);
    if (root && root.parentNode) root.parentNode.removeChild(root);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 译发确认会话：列表外点关闭 + 主题变更重绘。不监听原生输入改写确认框。 */
export function installOutboundConfirmSession(): Record<string, unknown> {
  try {
    installOutboundConfirmDismissCatcher(0);
    installOutboundConfirmThemeWatch();
    removeOutboundComposeWatch();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function uninstallOutboundConfirmSession(): Record<string, unknown> {
  try {
    removeOutboundComposeWatch();
    removeOutboundConfirmDismissCatcher();
    removeOutboundConfirmThemeWatch();
    unmountOutboundConfirmOverlay();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** @deprecated 保留给旧调用；新路径：点 #main 会话区外（如 #pane-side 列表）关闭译发确认。 */
export function installOutboundConfirmDismissCatcher(bottomReservePx = 0): Record<string, unknown> {
  try {
    removeOutboundConfirmDismissCatcher();
    void bottomReservePx;
    const w = window as unknown as {
      __hxOcDismissPtr?: ((e: Event) => void) | null;
    };
    const onDown = (e: Event) => {
      try {
        const target = e.target as Node | null;
        if (!target) return;
        const main = document.getElementById("main");
        if (main && main.contains(target)) return;
        const footer = document.querySelector("footer");
        if (footer && footer.contains(target)) return;
      } catch {
        /* */
      }
      hxConfirmBridge().dismissOutboundTranslatePreview?.();
    };
    w.__hxOcDismissPtr = onDown;
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("mousedown", onDown, true);
    return { ok: true, mode: "outside_main" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function removeOutboundConfirmDismissCatcher(): Record<string, unknown> {
  try {
    const w = window as unknown as {
      __hxOcDismissPtr?: ((e: Event) => void) | null;
    };
    const fn = w.__hxOcDismissPtr;
    if (fn) {
      document.removeEventListener("pointerdown", fn, true);
      document.removeEventListener("mousedown", fn, true);
      w.__hxOcDismissPtr = null;
    }
    const el = document.getElementById(OUTBOUND_CONFIRM_DISMISS_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 「译发」按钮：固定悬浮在 WA 发送按钮正上方（body + fixed），避免插入 footer 被重排乱跳。 */
function removeOutboundTranslateButton(): void {
  try {
    const store = ensureSendGuardStore() as SendGuardStore & { outboundBtnTimer?: ReturnType<typeof setInterval> | null };
    if (store.outboundBtnTimer) {
      clearInterval(store.outboundBtnTimer);
      store.outboundBtnTimer = null;
    }
    const el = document.getElementById("hx-outbound-translate-btn");
    if (el && el.parentNode) el.parentNode.removeChild(el);
  } catch {
    /* */
  }
}

function hxOutboundUiDark(): boolean {
  try {
    const compose =
      document.querySelector('[data-testid="conversation-compose-box-input"]') ||
      document.querySelector("footer") ||
      document.querySelector("#main footer");
    if (compose) {
      const c = getComputedStyle(compose as Element).backgroundColor;
      const m = String(c || "").match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
      if (m) {
        const L = 0.2126 * (+m[1] / 255) + 0.7152 * (+m[2] / 255) + 0.0722 * (+m[3] / 255);
        if (L >= 0.55) return false;
        if (L <= 0.35) return true;
      }
    }
  } catch {
    /* ignore */
  }
  try {
    // WA 原生主题以 body.dark 为准（html/data-theme 可能被 HX 残留）
    if (document.body) return document.body.classList.contains("dark");
  } catch {
    /* ignore */
  }
  try {
    const t = localStorage.getItem("hx_ui_theme");
    if (t === "light") return false;
    if (t === "dark") return true;
  } catch {
    /* ignore */
  }
  try {
    return document.documentElement?.classList?.contains("dark") || false;
  } catch {
    return true;
  }
}

function applyOutboundTranslateButtonBaseStyle(btn: HTMLElement): void {
  // 固定紧凑尺寸，避免 left+right 同时存在时被拉成通栏长条
  const dark = hxOutboundUiDark();
  btn.style.position = "fixed";
  btn.style.zIndex = "2147483000";
  btn.style.boxSizing = "border-box";
  btn.style.height = "30px";
  btn.style.minHeight = "30px";
  btn.style.maxHeight = "30px";
  btn.style.width = "auto";
  btn.style.minWidth = "72px";
  btn.style.maxWidth = "120px";
  btn.style.padding = "0 12px";
  btn.style.margin = "0";
  btn.style.borderRadius = "15px";
  // 浅色对齐配色卡主色 #16C47F；深色保持高对比绿胶囊
  btn.style.border = dark ? "1px solid #1f8f5f" : "1px solid #16c47f";
  btn.style.background = dark ? "#10241b" : "#e8f7f1";
  btn.style.color = dark ? "#9ff0c0" : "#0ba15f";
  btn.style.font = "12px/1 system-ui,-apple-system,sans-serif";
  btn.style.fontWeight = "600";
  btn.style.whiteSpace = "nowrap";
  btn.style.overflow = "hidden";
  btn.style.textOverflow = "ellipsis";
  btn.style.cursor = "pointer";
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.justifyContent = "center";
  btn.style.boxShadow = dark ? "0 4px 14px rgba(0,0,0,.35)" : "0 4px 12px rgba(29,33,41,.08)";
  btn.style.pointerEvents = "auto";
  btn.style.flex = "0 0 auto";
}

function positionOutboundTranslateButton(btn: HTMLElement): void {
  // 每次定位前清掉互斥属性，防止 left+right / top+bottom 同时生效把按钮拉长
  btn.style.left = "";
  btn.style.right = "";
  btn.style.top = "";
  btn.style.bottom = "";
  btn.style.transform = "";
  btn.style.width = "auto";

  const sendBtn = getSendButton();
  if (sendBtn && typeof (sendBtn as HTMLElement).getBoundingClientRect === "function") {
    const r = (sendBtn as HTMLElement).getBoundingClientRect();
    // 有效可见的发送钮（过滤掉 0x0 / 屏外）
    if (r.width >= 20 && r.height >= 20 && r.bottom > 0 && r.top < (window.innerHeight || 800)) {
      btn.style.left = Math.round(r.left + r.width / 2) + "px";
      btn.style.top = Math.round(r.top - 10) + "px";
      btn.style.transform = "translate(-50%, -100%)";
      btn.style.visibility = "visible";
      btn.style.opacity = "1";
      btn.style.pointerEvents = "auto";
      return;
    }
  }
  // 发送钮未就绪：先藏起来，避免错误兜底样式（通栏/错位）
  btn.style.visibility = "hidden";
  btn.style.opacity = "0";
  btn.style.pointerEvents = "none";
  btn.style.left = "0";
  btn.style.top = "0";
}

function ensureOutboundTranslateButton(store: SendGuardStore): void {
  // 产品：取消输入区「译发」按钮；改由发送手势 + 权限开关触发预览弹窗。
  void store;
  removeOutboundTranslateButton();
}

export function configureOutboundTranslationGuard(opts?: { enabled?: boolean; target_lang?: string; source_lang?: string }): Record<string, unknown> {
  const store = ensureSendGuardStore();
  // enabled=true：发送/Enter 拦截并打开译发预览弹窗；按钮已取消。
  store.outboundTranslationEnabled = opts?.enabled === true;
  store.outboundTranslationTargetLang = safeOutboundLangCode(opts?.target_lang, "en");
  store.outboundTranslationSourceLang = safeOutboundLangCode(opts?.source_lang, "auto");
  store.outboundTranslationRequests = [];
  store.outboundTranslationPendingHashes = [];
  updateGuardPill(store);
  ensureOutboundTranslateButton(store);
  return getSendGuardStatus();
}

function enqueueOutboundTranslationRequest(
  store: SendGuardStore,
  text: string
): { queued: boolean; reason: string; request_hash?: string } {
  const trimmed = (text || "").trim();
  if (!trimmed) return { queued: false, reason: "empty_text" };
  let red;
  try {
    red = redactText(trimmed);
  } catch {
    return { queued: false, reason: "redaction_error" };
  }
  if (red.totalRedactions > 0 || red.redacted !== trimmed) {
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { queued: false, reason: "unsafe_payload_rejected" };
  }
  const requestHash = outboundHash("msg_hash", red.redacted);
  if ((store.outboundTranslationPendingHashes || []).indexOf(requestHash) >= 0) {
    return { queued: false, reason: "request_already_pending", request_hash: requestHash };
  }
  store.outboundTranslationSeq = (store.outboundTranslationSeq || 0) + 1;
  if (!store.outboundTranslationRequests) store.outboundTranslationRequests = [];
  if (!store.outboundTranslationPendingHashes) store.outboundTranslationPendingHashes = [];
  store.outboundTranslationPendingHashes.push(requestHash);
  if (store.outboundTranslationPendingHashes.length > 40) store.outboundTranslationPendingHashes.shift();
  store.outboundTranslationRequestedCount = (store.outboundTranslationRequestedCount || 0) + 1;
  store.outboundTranslationRequests.push({
    id: store.outboundTranslationSeq,
    trace_id: "outbound_" + Date.now().toString(36) + "_" + store.outboundTranslationSeq,
    redacted_text: red.redacted,
    target_lang: store.outboundTranslationTargetLang || "en",
    source_lang: store.outboundTranslationSourceLang || "auto",
    conversation_fingerprint_hash: store.ctx?.conversation_fingerprint_hash || outboundHash("conv_hash", "wa:" + location.pathname),
    message_fingerprint_hash: requestHash,
    redacted_char_count: red.redacted.length,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  });
  if (store.outboundTranslationRequests.length > 20) store.outboundTranslationRequests.shift();
  return { queued: true, reason: "queued", request_hash: requestHash };
}

export function drainOutboundTranslationRequests(): SendGuardOutboundTranslationRequest[] {
  const store = ensureSendGuardStore();
  const out = store.outboundTranslationRequests ? store.outboundTranslationRequests.slice() : [];
  store.outboundTranslationRequests = [];
  return out;
}

function forgetOutboundPendingHash(store: SendGuardStore, requestHash?: string): void {
  if (!requestHash || !store.outboundTranslationPendingHashes) return;
  store.outboundTranslationPendingHashes = store.outboundTranslationPendingHashes.filter((h) => h !== requestHash);
}

export function markOutboundTranslationReady(translatedText: string, requestHash?: string): Record<string, unknown> {
  const store = ensureSendGuardStore();
  const trimmed = naturalizeOutboundChatTranslation(String(translatedText || ""), store.outboundTranslationTargetLang || "auto");
  forgetOutboundPendingHash(store, requestHash);
  if (!trimmed) {
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { ok: false, reason: "empty_translated_text", no_chat_text_logged: true, no_sensitive_value_logged: true };
  }
  const det = detectOutboundSensitiveTypes(trimmed);
  if (det.anyHit) {
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { ok: false, reason: "translated_text_unsafe", sensitive_types: det.hits.map((h) => h.type), no_chat_text_logged: true, no_sensitive_value_logged: true };
  }
  store.outboundTranslationReadyHash = hashStr(trimmed);
  store.outboundTranslationCompletedCount = (store.outboundTranslationCompletedCount || 0) + 1;
  return { ok: true, no_chat_text_logged: true, no_sensitive_value_logged: true };
}

export function sendOutboundTranslatedText(translatedText: string, requestHash?: string): Record<string, unknown> {
  const store = ensureSendGuardStore();
  const trimmed = naturalizeOutboundChatTranslation(String(translatedText || ""), store.outboundTranslationTargetLang || "auto");
  const ready = markOutboundTranslationReady(trimmed, requestHash);
  if (!ready || ready.ok === false) return ready;
  const composeEl = getComposeEl();
  if (!composeEl) {
    store.outboundTranslationReadyHash = null;
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { ok: false, reason: "no_compose", no_chat_text_logged: true, no_sensitive_value_logged: true };
  }
  try {
    (composeEl as HTMLElement).focus();
  } catch {
    /* */
  }
  let replaced = replaceComposeWithSafeText(composeEl, trimmed);
  let currentText = normalizeOutboundComposeText(readComposeText(composeEl));
  // Lexical 偶发首轮写不进：立刻再试一次
  if (!replaced || currentText !== trimmed) {
    replaced = replaceComposeWithSafeText(composeEl, trimmed);
    currentText = normalizeOutboundComposeText(readComposeText(composeEl));
  }
  if (!replaced || currentText !== trimmed) {
    // 保留 readyHash：主进程会走原生输入兜底，随后 Enter 必须仍能放行
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { ok: false, reason: "replace_failed", no_chat_text_logged: true, no_sensitive_value_logged: true };
  }
  const editMode = !!getEditConfirmButton();
  const sendBtn = getComposeSubmitButton();
  if (!sendBtn) {
    store.outboundTranslationReadyHash = null;
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { ok: false, reason: "send_button_missing", no_chat_text_logged: true, no_sensitive_value_logged: true };
  }
  try {
    (sendBtn as HTMLElement).click();
  } catch {
    store.outboundTranslationReadyHash = null;
    store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
    return { ok: false, reason: "send_click_failed", no_chat_text_logged: true, no_sensitive_value_logged: true };
  }
  return {
    ok: true,
    replaced: true,
    send_clicked: true,
    edit_mode: editMode,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
}

export function markOutboundTranslationFailed(requestHash?: string, reason = "provider_failed"): Record<string, unknown> {
  const store = ensureSendGuardStore();
  forgetOutboundPendingHash(store, requestHash);
  store.outboundTranslationFailedCount = (store.outboundTranslationFailedCount || 0) + 1;
  return { ok: true, reason, no_chat_text_logged: true, no_sensitive_value_logged: true };
}

/* ----------------------- 占位符发送结算（含真机延迟兜底重试） ----------------------- */
function finalizeSendOutcome(store: SendGuardStore, det: OutboundDetection, composeEl: Element, replaced: boolean, triggerText?: string): void {
  if (!replaced) {
    enqueueNativeReplacementRequest(store, "replace_and_send_placeholder", "replace_failed_native_requested");
    store.blockedNoSendCount = (store.blockedNoSendCount || 0) + 1;
    recordSendGuardEvent(
      store,
      buildSendGuardMetadata(
        det,
        { action_type: "SEND_GUARD_BLOCKED_NO_SEND", sent_to_platform: false, sent_payload_safe: true, reason_code: "replace_failed" },
        store,
        triggerText
      )
    );
    return;
  }
  if (!store.autoSendPlaceholder) {
    store.blockedNoSendCount = (store.blockedNoSendCount || 0) + 1;
    recordSendGuardEvent(
      store,
      buildSendGuardMetadata(
        det,
        { action_type: "SEND_GUARD_BLOCKED_NO_SEND", sent_to_platform: false, sent_payload_safe: true, reason_code: "auto_send_disabled" },
        store,
        triggerText
      )
    );
    return;
  }
  const recordSent = (deferred: boolean): void => {
    store.placeholderSentCount = (store.placeholderSentCount || 0) + 1;
    recordSendGuardEvent(
      store,
      buildSendGuardMetadata(
        det,
        {
          action_type: "SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER",
          sent_to_platform: true,
          sent_payload_safe: true,
          reason_code: deferred ? "replaced_and_sent_placeholder_deferred" : "replaced_and_sent_placeholder"
        },
        store,
        triggerText
      )
    );
  };
  const recordBlocked = (reason: string): void => {
    enqueueNativeReplacementRequest(store, "replace_and_send_placeholder", reason + "_native_requested");
    store.blockedNoSendCount = (store.blockedNoSendCount || 0) + 1;
    recordSendGuardEvent(
      store,
      buildSendGuardMetadata(
        det,
        { action_type: "SEND_GUARD_BLOCKED_NO_SEND", sent_to_platform: false, sent_payload_safe: true, reason_code: reason },
        store,
        triggerText
      )
    );
  };
  const isLexical = composeLooksLexical(composeEl);
  if (!isLexical) {
    const first = triggerSafePlaceholderSend(composeEl, getComposeSubmitButton());
    if (first.sent) {
      recordSent(false);
      return;
    }
  }
  // 发送按钮可能在 React 处理输入前暂不可用 → 有界延迟重试（每次重过硬门禁）。真机用，jsdom 同步即成功。
  let tries = 0;
  const retry = (): void => {
    tries++;
    const r = triggerSafePlaceholderSend(composeEl, getComposeSubmitButton());
    if (r.sent) {
      recordSent(true);
      return;
    }
    if (tries < 3) {
      try {
        store.retryTimer = setTimeout(retry, 70);
      } catch {
        recordBlocked(r.reason);
      }
      return;
    }
    recordBlocked(r.reason);
  };
  try {
    store.retryTimer = setTimeout(retry, isLexical ? 180 : 70);
  } catch {
    recordBlocked(isLexical ? "lexical_deferred_send_timer_failed" : "send_retry_timer_failed");
  }
}

function finalizePolicyReplaceOutcome(store: SendGuardStore, policy: SendGuardPolicyEval, composeEl: Element, replaced: boolean): void {
  if (!replaced) {
    enqueueNativeReplacementRequest(store, "replace_and_send_placeholder", "policy_replace_failed_native_requested");
    store.blockedNoSendCount = (store.blockedNoSendCount || 0) + 1;
    recordSendGuardPolicyEvent(
      store,
      policy,
      { action_type: "DLP_POLICY_BLOCKED_NO_SEND", sent_to_platform: false, sent_payload_safe: true, reason_code: "policy_replace_failed" },
      false
    );
    return;
  }
  store.policyReplaceCount = (store.policyReplaceCount || 0) + 1;
  if (!store.autoSendPlaceholder) {
    store.blockedNoSendCount = (store.blockedNoSendCount || 0) + 1;
    recordSendGuardPolicyEvent(
      store,
      policy,
      { action_type: "DLP_POLICY_INPUT_SANITIZED_TO_PLACEHOLDER", sent_to_platform: false, sent_payload_safe: true, reason_code: "policy_auto_send_disabled" },
      true
    );
    return;
  }
  const recordSent = (deferred: boolean): void => {
    store.placeholderSentCount = (store.placeholderSentCount || 0) + 1;
    recordSendGuardPolicyEvent(
      store,
      policy,
      {
        action_type: "DLP_POLICY_REPLACED_AND_SENT_PLACEHOLDER",
        sent_to_platform: true,
        sent_payload_safe: true,
        reason_code: deferred ? "policy_replaced_and_sent_placeholder_deferred" : "policy_replaced_and_sent_placeholder"
      },
      false
    );
  };
  const recordBlocked = (reason: string): void => {
    enqueueNativeReplacementRequest(store, "replace_and_send_placeholder", reason + "_native_requested");
    store.blockedNoSendCount = (store.blockedNoSendCount || 0) + 1;
    recordSendGuardPolicyEvent(
      store,
      policy,
      { action_type: "DLP_POLICY_BLOCKED_NO_SEND", sent_to_platform: false, sent_payload_safe: true, reason_code: reason },
      false
    );
  };
  const isLexical = composeLooksLexical(composeEl);
  if (!isLexical) {
    const first = triggerSafePlaceholderSend(composeEl, getComposeSubmitButton());
    if (first.sent) {
      recordSent(false);
      return;
    }
  }
  let tries = 0;
  const retry = (): void => {
    tries++;
    const r = triggerSafePlaceholderSend(composeEl, getComposeSubmitButton());
    if (r.sent) {
      recordSent(true);
      return;
    }
    if (tries < 3) {
      try {
        store.retryTimer = setTimeout(retry, 70);
      } catch {
        recordBlocked(r.reason);
      }
      return;
    }
    recordBlocked(r.reason);
  };
  try {
    store.retryTimer = setTimeout(retry, isLexical ? 180 : 70);
  } catch {
    recordBlocked(isLexical ? "policy_lexical_deferred_send_timer_failed" : "policy_send_retry_timer_failed");
  }
}

/** 与 renderer `looksLikeTargetLanguage(..., "en")` 对齐：输入已是英文则不弹译发确认。 */
export function looksLikeEnglishCompose(text: string): boolean {
  const sample = String(text || "").replace(/\s+/g, "");
  if (!sample) return false;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  return latin / sample.length >= 0.55 && cjk / sample.length < 0.12;
}

/** 译发确认：正文含汉字（CJK）才拦截；纯数字/符号/英文等直发。 */
export function looksLikeChineseCompose(text: string): boolean {
  const sample = String(text || "").replace(/\s+/g, "");
  if (!sample) return false;
  // 基本汉字 + 扩展 A/B 常用区 + 兼容汉字（覆盖 Windows IME 偶发落点）
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(sample);
}

/**
 * Windows 中文 IME：组字中 Enter 用于上屏，不能当发送。
 * 组字结束后的发送 Enter：部分 Windows Chromium 仍报 keyCode===229 / key=Process，
 * 但 code==="Enter" 且非 composing —— 必须当作发送（绝不能单靠 keyCode 229 否决）。
 */
export function isOutboundSendEnterKey(ke: KeyboardEvent): boolean {
  if (ke.shiftKey) return false;
  if (ke.isComposing) return false;
  try {
    const store = ensureSendGuardStore();
    if (store.imeComposing) return false;
  } catch {
    /* */
  }
  if (ke.key === "Enter" || ke.code === "Enter") return true;
  const which = (ke as KeyboardEvent & { which?: number }).which;
  return ke.keyCode === 13 || which === 13;
}

/** 事件目标是否点在发送按钮上（供 pointerdown/mousedown 提前拦截，避免 Windows 上 click 前已发出）。 */
function sendButtonFromEventTarget(t: Element | null): Element | null {
  if (!t || !t.closest) return null;
  try {
    if (t.closest("[data-hx-ui]")) return null;
    return t.closest(SEND_SELECTORS.join(","));
  } catch {
    return null;
  }
}

/* ----------------------- 发送拦截核心 ----------------------- */
/** 权限开启时：拦截发送手势，打开译发预览弹窗（确认发送后由 readyHash 放行一次）。 */
function tryInterceptOutboundTranslatePreview(
  store: SendGuardStore,
  e: Event,
  text: string,
  trace: SendGuardTraceEntry
): boolean {
  if (!store.outboundTranslationEnabled) return false;
  if (store.dlpSafeSendUntil && Date.now() < store.dlpSafeSendUntil) return false;
  const trimmedText = (text || "").trim();
  if (!trimmedText) return false;
  if (trimmedText === (store.placeholder || SEND_GUARD_PLACEHOLDER)) return false;
  // 仅含中文时弹译发确认；纯数字/符号/英文等直发
  if (!looksLikeChineseCompose(trimmedText)) {
    try {
      hxConfirmBridge().dismissOutboundTranslatePreview?.();
    } catch {
      /* */
    }
    trace.outcome = looksLikeEnglishCompose(trimmedText)
      ? "outbound_english_passthrough"
      : "outbound_non_chinese_passthrough";
    return false;
  }
  if (outboundReadyHashMatches(store, trimmedText)) {
    store.outboundTranslationReadyHash = null;
    return false;
  }
  try {
    e.preventDefault();
  } catch {
    /* */
  }
  try {
    e.stopPropagation();
  } catch {
    /* */
  }
  try {
    if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
      (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
    }
  } catch {
    /* */
  }
  const now = Date.now();
  const inCooldown = !!(store.outboundPreviewCooldownUntil && now < store.outboundPreviewCooldownUntil);
  if (!inCooldown) {
    store.outboundPreviewCooldownUntil = now + 800;
    try {
      const bridge = (
        window as unknown as {
          hxWaBridge?: {
            requestOutboundTranslate?: (t?: string) => void;
          };
        }
      ).hxWaBridge;
      if (bridge && typeof bridge.requestOutboundTranslate === "function") {
        bridge.requestOutboundTranslate(trimmedText);
      }
    } catch {
      /* */
    }
  }
  store.lastGestureBlocked = true;
  trace.blocked = true;
  trace.outcome = inCooldown ? "outbound_translation_preview_cooldown" : "outbound_translation_preview_requested";
  pushTrace(store, trace);
  return true;
}

/** 该事件是否「发送触发」，并返回触发它的 compose 编辑器（找不到则 null）。 */
function classifySendGesture(e: Event): { isSend: boolean; compose: Element | null } {
  // 同一动作会依次产生 keydown/keypress/beforeinput 或 pointerdown/mousedown/click。
  // 普通发送：keydown(Enter) + pointerdown/mousedown/click(发送钮)。
  // Windows 上 WA/Chromium 可能在 pointerdown 就提交，仅拦 click 会漏弹译发框。
  // 编辑确认勾选：WhatsApp 可能在 pointerdown/mousedown 就提交，需提前拦截。
  if (e.type === "keypress") {
    return { isSend: false, compose: null };
  }
  if (e.type === "pointerdown" || e.type === "mousedown") {
    const t = e.target as Element | null;
    if (editConfirmFromEventTarget(t)) return { isSend: true, compose: getComposeEl() };
    if (sendButtonFromEventTarget(t)) return { isSend: true, compose: getComposeEl() };
    // Windows：WA 可能在 pointerdown 就提交；SEND_SELECTORS 未命中时用 footer 内按钮兜底（与 click 一致）
    try {
      if (t && t.closest && !t.closest("[data-hx-ui]")) {
        const inFooter = t.closest("footer");
        const onEditable = t.closest('[contenteditable="true"]');
        const btnish = t.closest('button,[role="button"],[data-icon],span[data-icon]');
        if (inFooter && btnish && !onEditable) return { isSend: true, compose: getComposeEl() };
      }
    } catch {
      /* */
    }
    return { isSend: false, compose: null };
  }
  if (e.type === "keydown" || e.type === "keyup") {
    const ke = e as KeyboardEvent;
    // Windows IME：组字中 Enter 不上送；组字后 key 可能是 Process，需用 code===Enter
    // keyup：部分 Windows IME 仅在 keyup 暴露真正发送 Enter
    if (!isOutboundSendEnterKey(ke)) return { isSend: false, compose: null };
    return { isSend: true, compose: composerFromEvent(e) };
  }
  // 某些 Lexical 版本不派发可拦截的 keydown，只派发 beforeinput；保留此安全兜底。
  if (e.type === "beforeinput") {
    const inputType = (e as InputEvent).inputType || "";
    return inputType === "insertParagraph" || inputType === "insertLineBreak"
      ? { isSend: true, compose: composerFromEvent(e) }
      : { isSend: false, compose: null };
  }
  // click：明确发送按钮 / 编辑确认勾选，或 footer 内任意按钮/图标（排除输入框本身）。
  const t = e.target as Element | null;
  let onSend: Element | null = null;
  let onEditConfirm: Element | null = null;
  let inFooter: Element | null = null;
  let onEditable: Element | null = null;
  let btnish: Element | null = null;
  try {
    if (t && t.closest && t.closest("[data-hx-ui]")) return { isSend: false, compose: null };
    onEditConfirm = editConfirmFromEventTarget(t);
    onSend = t && t.closest ? t.closest(SEND_SELECTORS.join(",")) : null;
    inFooter = t && t.closest ? t.closest("footer") : null;
    onEditable = t && t.closest ? t.closest('[contenteditable="true"]') : null;
    btnish = t && t.closest ? t.closest('button,[role="button"],[data-icon],span[data-icon]') : null;
  } catch {
    /* */
  }
  if (onEditConfirm) return { isSend: true, compose: getComposeEl() };
  if (onSend) return { isSend: true, compose: getComposeEl() };
  if (inFooter && btnish && !onEditable) return { isSend: true, compose: getComposeEl() };
  return { isSend: false, compose: null };
}

/** 页面内药丸已迁至桌面「工具与安全」栏；此处仅清理历史残留节点。 */
function updateGuardPill(store: SendGuardStore): void {
  try {
    if (typeof document === "undefined" || !document.body) return;
    const pill = document.getElementById("hx-send-guard-pill");
    if (pill && pill.parentNode) pill.parentNode.removeChild(pill);
    void store;
  } catch {
    /* 药丸异常不影响守卫 */
  }
}

function pushTrace(store: SendGuardStore, entry: SendGuardTraceEntry): void {
  if (!store.trace) store.trace = [];
  store.trace.push(entry);
  if (store.trace.length > 40) store.trace.shift();
  updateGuardPill(store);
}

function tryRecentWindowAtSend(composeText: string): { hit: boolean; blocked: boolean; reason_code: string } {
  try {
    const fn = (
      window as unknown as {
        __hxRecentDlpCheckAtSend?: (t: string) => { hit?: boolean; blocked?: boolean; reason_code?: string };
      }
    ).__hxRecentDlpCheckAtSend;
    if (typeof fn === "function") {
      const r = fn(composeText);
      return {
        hit: !!(r && r.hit),
        blocked: !!(r && r.blocked),
        reason_code: (r && r.reason_code) || "recent10_send"
      };
    }
  } catch {
    /* recent dlp 未注入时放行 */
  }
  return { hit: false, blocked: false, reason_code: "recent_dlp_unavailable" };
}

export function handleSendAttempt(e: Event): void {
  const store = ensureSendGuardStore();
  if (!store.enabled) return;

  let g: { isSend: boolean; compose: Element | null };
  try {
    g = classifySendGesture(e);
  } catch {
    g = { isSend: false, compose: null };
  }
  if (!g.isSend) return;

  store.sendGestureCount = (store.sendGestureCount || 0) + 1;
  store.lastGestureType = e.type;
  store.lastGestureBlocked = false;

  const composeInfo = findComposeWithSelector();
  const sendInfo = findSendWithSelector();
  const composeEl = g.compose;
  const trace: SendGuardTraceEntry = {
    t: new Date().toISOString(),
    type: e.type,
    enabled: !!store.enabled,
    compose_found: !!composeEl,
    compose_selector: composeInfo.selector,
    text_len: 0,
    detected: false,
    types: [],
    blocked: false,
    replaced: false,
    replaced_to_placeholder: false,
    send_button_found: !!sendInfo.el,
    send_selector: sendInfo.selector,
    outcome: ""
  };

  if (!composeEl) {
    // selector 失效 / 找不到编辑器：不静默——记诊断（platform-dom-adapter）。无法读取则不判定敏感，不强拦正常发送。
    store.gestureNoComposeCount = (store.gestureNoComposeCount || 0) + 1;
    trace.outcome = "no_compose_found";
    pushTrace(store, trace);
    return;
  }

  // Windows IME：组字未完成就点发送时，innerText 可能仍无汉字；先拦住并等上屏后再开译发
  if (
    store.imeComposing &&
    store.outboundTranslationEnabled &&
    (e.type === "pointerdown" || e.type === "mousedown" || e.type === "click")
  ) {
    try {
      e.preventDefault();
      e.stopPropagation();
      if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
        (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
      }
    } catch {
      /* */
    }
    const finish = (): void => {
      try {
        const t = (readComposeText(getComposeEl()) || "").trim();
        if (!t || !looksLikeChineseCompose(t)) return;
        const bridge = (
          window as unknown as { hxWaBridge?: { requestOutboundTranslate?: (text?: string) => void } }
        ).hxWaBridge;
        bridge?.requestOutboundTranslate?.(t);
      } catch {
        /* */
      }
    };
    const onEnd = (): void => {
      try {
        window.removeEventListener("compositionend", onEnd, true);
      } catch {
        /* */
      }
      window.setTimeout(finish, 30);
    };
    try {
      window.addEventListener("compositionend", onEnd, true);
    } catch {
      /* */
    }
    window.setTimeout(() => {
      try {
        window.removeEventListener("compositionend", onEnd, true);
      } catch {
        /* */
      }
      finish();
    }, 600);
    store.lastGestureBlocked = true;
    trace.blocked = true;
    trace.outcome = "outbound_wait_ime_commit";
    pushTrace(store, trace);
    return;
  }

  const text = readComposeText(composeEl);
  trace.text_len = text ? text.length : 0;
  const trimmedNow = normalizeOutboundComposeText(text);
  if (isDlpSafeSendText(store, trimmedNow)) {
    consumeDlpSafeSend(store);
    trace.outcome = "dlp_safe_send_passthrough";
    pushTrace(store, trace);
    return;
  }
  if (store.nativeRequestPending || (store.dlpSafeSendUntil && Date.now() < store.dlpSafeSendUntil)) {
    try {
      e.preventDefault();
      e.stopPropagation();
      if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
        (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
      }
    } catch {
      /* */
    }
    trace.blocked = true;
    trace.outcome = "dlp_native_replace_in_flight";
    pushTrace(store, trace);
    return;
  }

  // 中文且需译发确认：优先弹译发框，暂不跑 recent10 / AI（确认发送时再检）
  if (tryInterceptOutboundTranslatePreview(store, e, text, trace)) return;

  // 最近10条长数字：发送时评估（当前草稿 + 已发出最近 N 条）→ 命中则阻止发送并由 recent-dlp 锁定/报警
  const recentAtSend = tryRecentWindowAtSend(text);
  if (recentAtSend.hit && recentAtSend.blocked) {
    try {
      e.preventDefault();
      e.stopPropagation();
      if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
        (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
      }
    } catch {
      /* */
    }
    store.blockedCount = (store.blockedCount || 0) + 1;
    store.gestureBlockedCount = (store.gestureBlockedCount || 0) + 1;
    store.lastGestureBlocked = true;
    store.lastBlockedAt = new Date().toISOString();
    trace.blocked = true;
    trace.detected = true;
    trace.types = ["RECENT_10_WINDOW"];
    trace.outcome = "recent10_send_blocked";
    pushTrace(store, trace);
    return;
  }

  const policy = evaluateSendGuardPolicies(text, "outgoing", store);
  let policyAlertBuiltinBlock = false;
  if (policy.matched) {
    trace.detected = true;
    trace.types = policy.sensitive_types.slice();
    if (policy.action === "alert_only") {
      recordSendGuardPolicyEvent(
        store,
        policy,
        { action_type: "DLP_POLICY_LEVEL3_ALERT_ONLY", sent_to_platform: "passthrough", sent_payload_safe: true, reason_code: policy.reason_code },
        false,
        text
      );
      const builtinAfterL3 = detectOutboundSensitiveTypes(text);
      if (!builtinAfterL3.anyHit) {
        if (tryInterceptOutboundTranslatePreview(store, e, text, trace)) return;
        trace.outcome = "policy_alert_only_passthrough";
        pushTrace(store, trace);
        return;
      }
      policyAlertBuiltinBlock = true;
      trace.types = builtinAfterL3.hits.map((h) => h.type);
    } else {
      try {
        e.preventDefault();
        e.stopPropagation();
        if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
          (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
        }
      } catch {
        /* */
      }
      store.blockedCount = (store.blockedCount || 0) + 1;
      store.gestureBlockedCount = (store.gestureBlockedCount || 0) + 1;
      store.lastGestureBlocked = true;
      store.lastBlockedAt = new Date().toISOString();
      trace.blocked = true;
      if (policy.action === "lock_chat") {
        activatePolicyLock(store, policy, text);
        trace.outcome = "policy_level1_locked";
        pushTrace(store, trace);
        return;
      }
      const placeholder = resolvePolicyPlaceholder(store, policy);
      let safeText = placeholder;
      let reasonCode = "policy_placeholder_native_requested";
      if (keywordOnlyPolicyReplace(policy) && policy.matched_keywords.length > 0) {
        const masked = replaceMatchedKeywordsWithMask(text, policy.matched_keywords, placeholder);
        if (masked && masked !== text && !detectOutboundSensitiveTypes(masked).anyHit) {
          safeText = masked;
          reasonCode = "policy_keyword_mask_native_requested";
        }
      }
      scheduleWaLevel2ReplaceAndSend(store, text, safeText, reasonCode);
      trace.replaced = true;
      trace.replaced_to_placeholder = safeText === placeholder;
      trace.outcome = reasonCode;
      pushTrace(store, trace);
      recordSendGuardPolicyEvent(
        store,
        policy,
        {
          action_type: "DLP_POLICY_REPLACEMENT_REQUESTED",
          sent_to_platform: false,
          sent_payload_safe: true,
          reason_code: reasonCode
        },
        false,
        text
      );
      return;
    }
  }
  if ((store.policyRules || []).length > 0 && !policyAlertBuiltinBlock) {
    const trimmedText = (text || "").trim();
    if (trimmedText && store.keywordMaskedReadyHash === hashStr(trimmedText)) {
      store.keywordMaskedReadyHash = null;
      trace.outcome = "policy_keyword_mask_ready_passthrough";
      pushTrace(store, trace);
      return;
    }
    if (tryInterceptOutboundTranslatePreview(store, e, text, trace)) return;
    trace.outcome = "configured_policy_no_match_passthrough";
    pushTrace(store, trace);
    return;
  }
  const det = detectOutboundSensitiveTypes(text);
  trace.detected = det.anyHit;
  trace.types = det.hits.map((h) => h.type);
  if (!det.anyHit) {
    const trimmedText = (text || "").trim();
    if (trimmedText && store.keywordMaskedReadyHash === hashStr(trimmedText)) {
      store.keywordMaskedReadyHash = null;
      trace.outcome = "policy_keyword_mask_ready_passthrough";
      pushTrace(store, trace);
      return;
    }
    if (trimmedText && trimmedText === store.placeholder) {
      trace.outcome = "placeholder_passthrough";
      pushTrace(store, trace);
      return;
    }
    if (trimmedText && outboundReadyHashMatches(store, trimmedText)) {
      store.outboundTranslationReadyHash = null;
      trace.outcome = "outbound_translation_ready_passthrough";
      pushTrace(store, trace);
      return;
    }
    if (tryInterceptOutboundTranslatePreview(store, e, text, trace)) return;
    trace.outcome = "no_sensitive_passthrough";
    pushTrace(store, trace);
    return;
  }

  // 命中敏感 → 拦死原文（window 捕获阶段，尽量先于 WhatsApp/React 处理）
  try {
    e.preventDefault();
    e.stopPropagation();
    if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
      (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
    }
  } catch {
    /* 即便阻断调用异常也继续走替换 */
  }
  store.blockedCount = (store.blockedCount || 0) + 1;
  store.gestureBlockedCount = (store.gestureBlockedCount || 0) + 1;
  store.lastGestureBlocked = true;
  store.lastBlockedAt = new Date().toISOString();
  trace.blocked = true;
  if (det.maxSeverity === "high" || det.maxSeverity === "critical") {
    store.highRiskAttemptCount = (store.highRiskAttemptCount || 0) + 1;
  }

  // 替换 compose 为占位符 → 二次校验后（产品授权）自动发占位符
  enqueueArchiveDraft(text, store.placeholder || SEND_GUARD_PLACEHOLDER, "builtin_placeholder_requested");
  const replaced = replaceComposeWithPlaceholder(composeEl);
  trace.replaced = replaced;
  trace.replaced_to_placeholder = composeIsPlaceholderOnly(composeEl);
  if (replaced) {
    trace.outcome = "blocked_and_replaced";
    pushTrace(store, trace);
    finalizeSendOutcome(store, det, composeEl, true, text);
    return;
  }
  // 同步替换未达「只剩占位符」（Lexical 可能在 keydown 分发中重置选区）→ 脱离当前事件分发，下一 tick 重试。
  trace.outcome = "blocked_replace_deferred";
  pushTrace(store, trace);
  let tries = 0;
  const retryReplace = (): void => {
    tries++;
    const ok = replaceComposeWithPlaceholder(composeEl);
    if (ok || tries >= 3) {
      pushTrace(store, {
        ...trace,
        t: new Date().toISOString(),
        replaced: ok,
        replaced_to_placeholder: composeIsPlaceholderOnly(composeEl),
        outcome: ok ? "deferred_replaced" : "deferred_replace_failed"
      });
      finalizeSendOutcome(store, det, composeEl, ok, text);
      return;
    }
    try {
      store.retryTimer = setTimeout(retryReplace, 50);
    } catch {
      finalizeSendOutcome(store, det, composeEl, false, text);
    }
  };
  try {
    store.retryTimer = setTimeout(retryReplace, 0);
  } catch {
    finalizeSendOutcome(store, det, composeEl, replaced, text);
  }
}

/** drain 决策轨迹（metadata-only，无原文）→ 主进程打印到终端，真机定位失败层。 */
export function drainSendGuardTrace(): SendGuardTraceEntry[] {
  const store = ensureSendGuardStore();
  const out = store.trace ? store.trace.slice() : [];
  store.trace = [];
  return out;
}

/**
 * 整条消毒核心：compose 含任意敏感 → 整条替换为单个占位符。供 input / paste-deferred 共用。
 * 失败用 failedContentHash 断路防多个🔒；内容变化或清空则解除。绝不记录原文。
 */
function sanitizeComposer(store: SendGuardStore, el: Element | null, source: string): void {
  if (!el || store.sanitizing) return;
  const text = readComposeText(el);
  if (!text || !text.trim()) {
    store.failedContentHash = null;
    return;
  }
  const trimmed = text.trim();
  if (store.keywordMaskedReadyHash && store.keywordMaskedReadyHash === hashStr(trimmed)) {
    // 二级关键词文内掩码结果（如“我要🔒🔒100”）允许保留到下一次安全发送；
    // 不触发旧的“混有占位符就整条归一为单个 🔒”兜底。
    return;
  }
  if (trimmed.indexOf(store.placeholder) >= 0 && trimmed !== store.placeholder) {
    store.sanitizing = true;
    let normalized = false;
    try {
      normalized = replaceComposeWithPlaceholder(el);
    } catch {
      normalized = false;
    }
    store.sanitizing = false;
    if (normalized) store.placeholderInputBlockUntil = Date.now() + 1200;
    if (!normalized) {
      enqueueNativeReplacementRequest(store, "replace_placeholder", source + "_placeholder_normalize_failed_native_requested");
    }
    pushTrace(store, {
      t: new Date().toISOString(),
      type: source,
      enabled: true,
      compose_found: true,
      compose_selector: findComposeWithSelector().selector,
      text_len: text.length,
      detected: false,
      types: [],
      blocked: true,
      replaced: normalized,
      replaced_to_placeholder: composeIsPlaceholderOnly(el),
      send_button_found: !!getSendButton(),
      send_selector: findSendWithSelector().selector,
      outcome: normalized ? source + "_placeholder_normalized" : source + "_placeholder_normalize_failed"
    });
    return;
  }
  const policy = evaluateSendGuardPolicies(text, "outgoing", store);
  if (policy.matched) {
    if (keywordOnlyPolicyReplace(policy)) {
      // 关键词二级规则按“点击发送时再替换并发送”执行，输入阶段不做整条占位符替换。
      return;
    }
    const inputPhase = source === "input" || source === "compositionend" || source.startsWith("paste");
    // 与 TG 一致：一级锁定 / 二级替换仅在发送手势执行；输入阶段仅允许三级报警记录
    if (inputPhase && policy.action !== "alert_only") {
      return;
    }
    if (policy.action === "alert_only") {
      // 三级规则仅在发送手势时记报警（与 TG 一致），输入阶段不写入。
      return;
    }
    if (policy.action === "lock_chat") {
      activatePolicyLock(store, policy);
      pushTrace(store, {
        t: new Date().toISOString(),
        type: source,
        enabled: true,
        compose_found: true,
        compose_selector: findComposeWithSelector().selector,
        text_len: text.length,
        detected: true,
        types: policy.sensitive_types.slice(),
        blocked: true,
        replaced: false,
        replaced_to_placeholder: composeIsPlaceholderOnly(el),
        send_button_found: !!getSendButton(),
        send_selector: findSendWithSelector().selector,
        outcome: source + "_policy_level1_locked"
      });
      return;
    }
    resolvePolicyPlaceholder(store, policy);
    enqueueArchiveDraft(text, store.placeholder, source + "_policy_placeholder_requested");
    store.sanitizing = true;
    let ok = false;
    try {
      ok = replaceComposeWithPlaceholder(el);
    } catch {
      ok = false;
    }
    store.sanitizing = false;
    store.inputSanitizedCount = (store.inputSanitizedCount || 0) + 1;
    if (ok) {
      store.placeholderInputBlockUntil = Date.now() + 1200;
      store.policyReplaceCount = (store.policyReplaceCount || 0) + 1;
    } else {
      enqueueNativeReplacementRequest(store, "replace_placeholder", source + "_policy_sanitize_failed_native_requested");
    }
    recordSendGuardPolicyEvent(
      store,
      policy,
      {
        action_type: ok ? "DLP_POLICY_INPUT_SANITIZED_TO_PLACEHOLDER" : "DLP_POLICY_INPUT_SANITIZE_FAILED",
        sent_to_platform: false,
        sent_payload_safe: true,
        reason_code: ok ? source + "_policy_sanitized_to_placeholder" : source + "_policy_sanitize_failed"
      },
      true,
      text
    );
    pushTrace(store, {
      t: new Date().toISOString(),
      type: source,
      enabled: true,
      compose_found: true,
      compose_selector: findComposeWithSelector().selector,
      text_len: text.length,
      detected: true,
      types: policy.sensitive_types.slice(),
      blocked: true,
      replaced: ok,
      replaced_to_placeholder: composeIsPlaceholderOnly(el),
      send_button_found: !!getSendButton(),
      send_selector: findSendWithSelector().selector,
      outcome: ok ? source + "_policy_sanitized_to_placeholder" : source + "_policy_sanitize_failed"
    });
    return;
  }
  // 已加载可配置规则时，以后台启用状态为唯一依据。未命中即放行，
  // 不再继续执行旧的硬编码 PHONE/EMAIL 检测，否则后台“停用”不会生效。
  if ((store.policyRules || []).length > 0) {
    store.failedContentHash = null;
    return;
  }
  let det;
  try {
    det = detectOutboundSensitiveTypes(text);
  } catch {
    return;
  }
  if (!det.anyHit) {
    store.failedContentHash = null;
    return; // 普通内容不动
  }
  if (store.failedContentHash === det.attempted_message_hash) return; // 同段失败内容不反复尝试（防多个🔒）
  enqueueArchiveDraft(text, store.placeholder || SEND_GUARD_PLACEHOLDER, source + "_placeholder_requested");
  store.sanitizing = true;
  let ok = false;
  try {
    ok = replaceComposeWithPlaceholder(el);
  } catch {
    ok = false;
  }
  store.sanitizing = false;
  store.failedContentHash = ok ? null : det.attempted_message_hash;
  store.inputSanitizedCount = (store.inputSanitizedCount || 0) + 1;
  if (ok) store.placeholderInputBlockUntil = Date.now() + 1200;
  if (!ok) {
    enqueueNativeReplacementRequest(store, "replace_placeholder", source + "_sanitize_failed_native_requested");
  }
  recordSendGuardEvent(
    store,
    buildSendGuardMetadata(
      det,
      {
        action_type: ok ? "SEND_GUARD_INPUT_SANITIZED_TO_PLACEHOLDER" : "SEND_GUARD_INPUT_SANITIZE_FAILED",
        sent_to_platform: false,
        sent_payload_safe: true,
        reason_code: ok ? source + "_sanitized_to_placeholder" : source + "_sanitize_failed"
      },
      store,
      text
    )
  );
  pushTrace(store, {
    t: new Date().toISOString(),
    type: source,
    enabled: true,
    compose_found: true,
    compose_selector: findComposeWithSelector().selector,
    text_len: text.length,
    detected: true,
    types: det.hits.map((h) => h.type),
    blocked: true,
    replaced: ok,
    replaced_to_placeholder: composeIsPlaceholderOnly(el),
    send_button_found: !!getSendButton(),
    send_selector: findSendWithSelector().selector,
    outcome: ok ? source + "_sanitized_to_placeholder" : source + "_sanitize_failed"
  });
}

/**
 * paste：记 metadata 预警，并**延迟多拍重扫整条消毒**。
 * Lexical 对 paste 异步插入，input 事件读到的可能是旧值/漏掉 → 0/80/250ms 各扫一次，
 * 确保粘贴进来的敏感内容（连同整条）在任何发送前被整体替换为单个 🔒。绝不记录原文。
 */
export function handlePaste(e: Event): void {
  const store = ensureSendGuardStore();
  if (!store.enabled) return;
  try {
    const dt = (e as ClipboardEvent).clipboardData;
    const text = dt && dt.getData ? dt.getData("text/plain") || dt.getData("text") : "";
    if (text) {
      const det = detectOutboundSensitiveTypes(text);
      if (det.anyHit) {
        store.pasteWarnedCount = (store.pasteWarnedCount || 0) + 1;
        recordSendGuardEvent(
          store,
          buildSendGuardMetadata(
            det,
            { action_type: "SEND_GUARD_PASTE_WARNED", sent_to_platform: false, sent_payload_safe: true, reason_code: "paste_warned" },
            store
          )
        );
      }
    }
  } catch {
    /* 守卫不抛错、不记录原文 */
  }
  // 关键：粘贴后多拍重扫整条（Lexical 异步插入；input 可能漏）。
  if (store.autoSanitizeInput) {
    for (const delay of [0, 80, 250]) {
      try {
        setTimeout(() => {
          try {
            sanitizeComposer(ensureSendGuardStore(), getComposeEl(), "paste");
          } catch {
            /* */
          }
        }, delay);
      } catch {
        /* */
      }
    }
  }
}

/**
 * 边输入边消毒（race-immune 核心修复）。WhatsApp/Lexical 的 keydown 发送处理器先于我们运行，
 * preventDefault 拦不住已发出的原文（真机实测：拦截计数+1 但原文仍外发）。
 * 对策：在 input 阶段，只要 compose 含敏感就整体替换为占位符 —— 后续任何 Enter/点发送时盒子里只剩占位符。
 */
export function handleComposerInput(e: Event): void {
  const store = ensureSendGuardStore();
  if (!store.enabled || !store.autoSanitizeInput) return;
  if (store.sanitizing) return; // 防重入（替换会再触发 input）
  let el: Element | null = null;
  try {
    el = composerFromEvent(e);
  } catch {
    el = null;
  }
  const run = (): void => {
    try {
      sanitizeComposer(ensureSendGuardStore(), el && document.contains(el) ? el : getComposeEl(), "input");
    } catch {
      /* 守卫不抛错 */
    }
  };
  try {
    setTimeout(run, 0);
  } catch {
    run();
  }
}

function dispatchSendGuardEvent(e: Event): void {
  if (blockPolicyLockedEvent(e)) {
    return;
  }
  if (e.type === "compositionstart") {
    try {
      ensureSendGuardStore().imeComposing = true;
    } catch {
      /* */
    }
    return;
  }
  if (e.type === "compositionend") {
    try {
      // 部分 IME 在 compositionend 同帧仍派发 Enter；短延迟后再清标记
      const store = ensureSendGuardStore();
      store.imeComposing = false;
      window.setTimeout(() => {
        try {
          ensureSendGuardStore().imeComposing = false;
        } catch {
          /* */
        }
      }, 50);
    } catch {
      /* */
    }
    return;
  }
  if (e.type === "input") {
    handleComposerInput(e);
    return;
  }
  if (e.type === "paste") {
    handlePaste(e);
    return;
  }
  if (e.type === "beforeinput" && blockPostPlaceholderInput(e)) {
    return;
  }
  handleSendAttempt(e);
}

/* ----------------------- 发送后兜底 watcher ----------------------- */
export function startPostSendWatcher(): boolean {
  const store = ensureSendGuardStore();
  if (store.watcherObserver) return true;
  if (typeof MutationObserver === "undefined") return false;
  const main = document.querySelector("#main") || document.body;
  if (!main) return false;
  store.watchedOutgoing = store.watchedOutgoing || new WeakSet<Element>();
  const obs = new MutationObserver((muts: MutationRecord[]): void => {
    try {
      for (const m of muts) {
        m.addedNodes.forEach((n: Node): void => {
          if (n.nodeType !== 1) return;
          const el = n as Element;
          const outs: Element[] =
            el.matches && el.matches(".message-out")
              ? [el]
              : el.querySelectorAll
                ? Array.prototype.slice.call(el.querySelectorAll(".message-out"))
                : [];
          for (const o of outs) {
            if (store.watchedOutgoing!.has(o)) continue;
            store.watchedOutgoing!.add(o);
            const det = detectOutboundSensitiveTypes((o as HTMLElement).innerText || o.textContent || "");
            if (det.anyHit) {
              store.postSendLeakCount = (store.postSendLeakCount || 0) + 1;
              recordSendGuardEvent(
                store,
                buildSendGuardMetadata(
                  det,
                  {
                    action_type: "SEND_GUARD_POST_SEND_LEAK_DETECTED",
                    sent_to_platform: "unknown_or_true",
                    sent_payload_safe: false,
                    reason_code: "post_send_leak_detected"
                  },
                  store
                )
              );
            }
          }
        });
      }
    } catch {
      /* watcher 不抛错、不记录原文、不做撤回/删除/点击 */
    }
  });
  obs.observe(main, { childList: true, subtree: true });
  store.watcherObserver = obs;
  return true;
}

export function stopPostSendWatcher(): void {
  const store = ensureSendGuardStore();
  if (store.watcherObserver) {
    try {
      store.watcherObserver.disconnect();
    } catch {
      /* */
    }
    store.watcherObserver = null;
  }
}

/* ----------------------- 安装 / 卸载 / 状态 / 诊断 ----------------------- */
export function installSendGuard(opts?: { placeholder?: string; autoSendPlaceholder?: boolean; ctx?: SendGuardCtx; policyRules?: SendGuardPolicyRule[] }): Record<string, unknown> {
  const store = ensureSendGuardStore();
  if (opts && opts.placeholder) store.placeholder = String(opts.placeholder);
  if (!store.placeholder) store.placeholder = "🔒";
  store.autoSendPlaceholder = !opts || opts.autoSendPlaceholder !== false; // 默认 true（产品负责人 M3.9 授权）
  store.ctx = (opts && opts.ctx) || store.ctx || {};
  if (opts && Array.isArray(opts.policyRules)) {
    store.policyRules = opts.policyRules.slice(0, 200);
  }
  store.enabled = true;
  if (!store.installed) {
    // 挂到 window 捕获阶段（传播链最顶层，尽量先于 WhatsApp/React/document 的处理器）。
    const handler = (e: Event): void => dispatchSendGuardEvent(e);
    store.handlers = {};
    store.boundEvents = [];
    for (const ev of SEND_GUARD_EVENTS) {
      window.addEventListener(ev, handler, true);
      store.handlers[ev] = handler;
      store.boundEvents.push(ev);
    }
    store.listenerTarget = "window";
    store.installed = true;
  }
  startPostSendWatcher();
  updatePolicyLockOverlay(store);
  updateGuardPill(store); // 显示实时状态药丸
  ensureOutboundTranslateButton(store);
  return getSendGuardDiagnostics();
}

export function uninstallSendGuard(): Record<string, unknown> {
  const store = ensureSendGuardStore();
  store.enabled = false;
  store.policyLocked = false;
  store.policyLockReason = null;
  store.policyLockRuleIds = [];
  store.policyLockLevel = null;
  for (const ev of store.boundEvents || []) {
    const h = store.handlers ? store.handlers[ev] : null;
    if (h) window.removeEventListener(ev, h, true);
  }
  store.handlers = {};
  store.boundEvents = [];
  store.installed = false;
  stopPostSendWatcher();
  updatePolicyLockOverlay(store);
  updateGuardPill(store); // enabled=false → 移除药丸
  removeOutboundTranslateButton();
  return getSendGuardStatus();
}

export function installSendGuardPolicyRules(rules: SendGuardPolicyRule[]): Record<string, unknown> {
  const store = ensureSendGuardStore();
  store.policyRules = Array.isArray(rules) ? rules.slice(0, 200) : [];
  store.policyLocked = false;
  store.policyLockReason = null;
  store.policyLockRuleIds = [];
  store.policyLockLevel = null;
  updatePolicyLockOverlay(store);
  updateGuardPill(store);
  return getSendGuardStatus();
}

export function getSendGuardStatus(): Record<string, unknown> {
  const store = ensureSendGuardStore();
  return {
    enabled: !!store.enabled,
    installed: !!store.installed,
    version: store.version,
    mode: "replace_with_placeholder",
    placeholder: store.placeholder,
    auto_send_placeholder: !!store.autoSendPlaceholder,
    blocked_count: store.blockedCount || 0,
    placeholder_sent_count: store.placeholderSentCount || 0,
    blocked_no_send_count: store.blockedNoSendCount || 0,
    input_sanitized_count: store.inputSanitizedCount || 0,
    send_gesture_count: store.sendGestureCount || 0,
    high_risk_attempt_count: store.highRiskAttemptCount || 0,
    paste_warned_count: store.pasteWarnedCount || 0,
    post_send_leak_count: store.postSendLeakCount || 0,
    last_blocked_at: store.lastBlockedAt || null,
    pending_alert_count: store.pendingAlertCount || 0,
    buffered_event_count: store.events ? store.events.length : 0,
    native_request_count: store.nativeRequests ? store.nativeRequests.length : 0,
    native_request_pending: !!store.nativeRequestPending,
    policy_rule_count: store.policyRules ? store.policyRules.length : 0,
    policy_locked: !!store.policyLocked,
    policy_lock_reason: store.policyLockReason || null,
    policy_lock_rule_ids: store.policyLockRuleIds || [],
    policy_lock_level: store.policyLockLevel || null,
    policy_alert_count: store.policyAlertCount || 0,
    policy_replace_count: store.policyReplaceCount || 0,
    policy_lock_count: store.policyLockCount || 0,
    outbound_translation_enabled: !!store.outboundTranslationEnabled,
    outbound_translation_target_lang: store.outboundTranslationTargetLang || "en",
    outbound_translation_source_lang: store.outboundTranslationSourceLang || "auto",
    outbound_translation_pending_count: store.outboundTranslationRequests ? store.outboundTranslationRequests.length : 0,
    outbound_translation_requested_count: store.outboundTranslationRequestedCount || 0,
    outbound_translation_completed_count: store.outboundTranslationCompletedCount || 0,
    outbound_translation_failed_count: store.outboundTranslationFailedCount || 0,
    backend_alert_status: (store.pendingAlertCount || 0) > 0 ? "pending" : "synced",
    post_send_watcher_running: !!store.watcherObserver,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    evidence_scope: "json_only"
  };
}

/**
 * 三层诊断（只读，无原文）：用于真机判断「原文为何仍被发出」。
 *  L1 命中：compose / send 按钮是否被某 selector 命中。
 *  L2 时序：守卫是否装上、监听挂哪、绑了哪些事件、是否见过发送手势/拦截。
 *  L3 读取：当前 compose 是否有非空内容、是否检出敏感（只回 anyHit/types，绝无原文）。
 */
export function getSendGuardDiagnostics(): Record<string, unknown> {
  const store = ensureSendGuardStore();
  const compose = findComposeWithSelector();
  const send = findSendWithSelector();
  let composeHasText = false;
  let composeDetectsSensitive = false;
  let composeSensitiveTypes: string[] = [];
  if (compose.el) {
    const det = detectOutboundSensitiveTypes(readComposeText(compose.el));
    composeHasText = readComposeText(compose.el).trim().length > 0;
    composeDetectsSensitive = det.anyHit;
    composeSensitiveTypes = det.hits.map((h) => h.type);
  }
  return {
    ...getSendGuardStatus(),
    layer1_match: {
      compose_found: !!compose.el,
      compose_selector_hit: compose.selector,
      send_button_found: !!send.el,
      send_selector_hit: send.selector,
      compose_selectors_tried: COMPOSE_SELECTORS,
      send_selectors_tried: SEND_SELECTORS.concat(EDIT_CONFIRM_SELECTORS)
    },
    layer2_timing: {
      listener_target: store.listenerTarget,
      bound_events: store.boundEvents || [],
      send_gesture_count: store.sendGestureCount || 0,
      gesture_blocked_count: store.gestureBlockedCount || 0,
      gesture_no_compose_count: store.gestureNoComposeCount || 0,
      last_gesture_type: store.lastGestureType,
      last_gesture_blocked: !!store.lastGestureBlocked
    },
    layer3_read: {
      compose_has_text: composeHasText,
      compose_detects_sensitive: composeDetectsSensitive,
      compose_sensitive_types: composeSensitiveTypes // 仅类型名，无原文
    },
    recent_gesture_trace: (store.trace || []).slice(-12), // 最近发送手势决策（metadata-only）
    active_element_is_editable: (() => {
      try {
        const ae = document.activeElement as Element | null;
        return !!(ae && ae.closest && ae.closest('[contenteditable="true"]'));
      } catch {
        return false;
      }
    })(),
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    evidence_scope: "json_only"
  };
}

/* ----------------------------- 注入构建器（在主进程运行，串成自包含闭包） ----------------------------- */
function buildSendGuardDefs(): string {
  const raw = [
    buildRedactTextInjectionSource(),
    "var hashStr=" + hashStr.toString() + ";",
    "var SEND_GUARD_PLACEHOLDER=" + JSON.stringify(SEND_GUARD_PLACEHOLDER) + ";",
    "var COMPOSE_SELECTORS=" + JSON.stringify(COMPOSE_SELECTORS) + ";",
    "var SEND_SELECTORS=" + JSON.stringify(SEND_SELECTORS) + ";",
    "var EDIT_CONFIRM_ICON_SELECTORS=" + JSON.stringify(EDIT_CONFIRM_ICON_SELECTORS) + ";",
    "var EDIT_CONFIRM_ARIA_SELECTORS=" + JSON.stringify(EDIT_CONFIRM_ARIA_SELECTORS) + ";",
    "var EDIT_CONFIRM_SELECTORS=" + JSON.stringify(EDIT_CONFIRM_SELECTORS) + ";",
    "var MESSAGE_BUBBLE_SEL=" + JSON.stringify(MESSAGE_BUBBLE_SEL) + ";",
    "var SEND_GUARD_EVENTS=" + JSON.stringify(SEND_GUARD_EVENTS) + ";",
    "var ensureSendGuardStore=" + ensureSendGuardStore.toString() + ";",
    "var detectOutboundSensitiveTypes=" + detectOutboundSensitiveTypes.toString() + ";",
    "var findComposeWithSelector=" + findComposeWithSelector.toString() + ";",
    "var getWaEditMessageDialog=" + getWaEditMessageDialog.toString() + ";",
    "var getEditDialogComposeEl=" + getEditDialogComposeEl.toString() + ";",
    "var getComposeEl=" + getComposeEl.toString() + ";",
    "var isMessageComposer=" + isMessageComposer.toString() + ";",
    "var composerFromEvent=" + composerFromEvent.toString() + ";",
    "var findSendWithSelector=" + findSendWithSelector.toString() + ";",
    "var getSendButton=" + getSendButton.toString() + ";",
    "var resolveClickableControl=" + resolveClickableControl.toString() + ";",
    "var isInsideMessageBubble=" + isInsideMessageBubble.toString() + ";",
    "var isEditConfirmIconName=" + isEditConfirmIconName.toString() + ";",
    "var looksLikeEditConfirmControl=" + looksLikeEditConfirmControl.toString() + ";",
    "var findEditConfirmInRoot=" + findEditConfirmInRoot.toString() + ";",
    "var findEditConfirmWithSelector=" + findEditConfirmWithSelector.toString() + ";",
    "var getEditConfirmButton=" + getEditConfirmButton.toString() + ";",
    "var isWaMessageEditMode=" + isWaMessageEditMode.toString() + ";",
    "var getComposeSubmitButton=" + getComposeSubmitButton.toString() + ";",
    "var editConfirmFromEventTarget=" + editConfirmFromEventTarget.toString() + ";",
    "var readComposeText=" + readComposeText.toString() + ";",
    "var normalizeOutboundComposeText=" + normalizeOutboundComposeText.toString() + ";",
    "var composeIsPlaceholderOnly=" + composeIsPlaceholderOnly.toString() + ";",
    "var composeLooksLexical=" + composeLooksLexical.toString() + ";",
    "var replaceComposeWithPlaceholder=" + replaceComposeWithPlaceholder.toString() + ";",
    "var replaceComposeWithSafeText=" + replaceComposeWithSafeText.toString() + ";",
    "var triggerSafePlaceholderSend=" + triggerSafePlaceholderSend.toString() + ";",
    "var buildSendGuardMetadata=" + buildSendGuardMetadata.toString() + ";",
    "var recordSendGuardEvent=" + recordSendGuardEvent.toString() + ";",
    "var POLICY_LEVEL_RANK=" + JSON.stringify(POLICY_LEVEL_RANK) + ";",
    "var POLICY_LEVEL_ACTION=" + JSON.stringify(POLICY_LEVEL_ACTION) + ";",
    "var policyScopeMatches=" + policyScopeMatches.toString() + ";",
    "var uniqPolicyKeywords=" + uniqPolicyKeywords.toString() + ";",
    "var escapeRegExpLiteral=" + escapeRegExpLiteral.toString() + ";",
    "var replaceMatchedKeywordsWithMask=" + replaceMatchedKeywordsWithMask.toString() + ";",
    "var keywordOnlyPolicyReplace=" + keywordOnlyPolicyReplace.toString() + ";",
    "var resolvePolicyPlaceholder=" + resolvePolicyPlaceholder.toString() + ";",
    "var markDlpSafeSend=" + markDlpSafeSend.toString() + ";",
    "var isDlpSafeSendText=" + isDlpSafeSendText.toString() + ";",
    "var consumeDlpSafeSend=" + consumeDlpSafeSend.toString() + ";",
    "var requestWaNativeReplaceAndSend=" + requestWaNativeReplaceAndSend.toString() + ";",
    "var scheduleWaLevel2ReplaceAndSend=" + scheduleWaLevel2ReplaceAndSend.toString() + ";",
    "var evaluateSendGuardPolicies=" + evaluateSendGuardPolicies.toString() + ";",
    "var buildSendGuardPolicyMetadata=" + buildSendGuardPolicyMetadata.toString() + ";",
    "var recordSendGuardPolicyEvent=" + recordSendGuardPolicyEvent.toString() + ";",
    "var setComposerPolicyLocked=" + setComposerPolicyLocked.toString() + ";",
    "var updatePolicyLockOverlay=" + updatePolicyLockOverlay.toString() + ";",
    "var activatePolicyLock=" + activatePolicyLock.toString() + ";",
    "var unlockPolicyLock=" + unlockPolicyLock.toString() + ";",
    "var evaluateTtsOutboundText=" + evaluateTtsOutboundText.toString() + ";",
    "var restorePolicySessionLockFromRemote=" + restorePolicySessionLockFromRemote.toString() + ";",
    "var blockPolicyLockedEvent=" + blockPolicyLockedEvent.toString() + ";",
    "var drainSendGuardEvents=" + drainSendGuardEvents.toString() + ";",
    "var enqueueNativeReplacementRequest=" + enqueueNativeReplacementRequest.toString() + ";",
    "var drainSendGuardNativeRequests=" + drainSendGuardNativeRequests.toString() + ";",
    "var enqueueArchiveDraft=" + enqueueArchiveDraft.toString() + ";",
    "var drainSendGuardArchiveDrafts=" + drainSendGuardArchiveDrafts.toString() + ";",
    "var safeOutboundLangCode=" + safeOutboundLangCode.toString() + ";",
    "var outboundHash=" + outboundHash.toString() + ";",
    "var stripWrappingQuotePair=" + stripWrappingQuotePair.toString() + ";",
    "var applyEnglishChatContractions=" + applyEnglishChatContractions.toString() + ";",
    "var isAsciiChatText=" + isAsciiChatText.toString() + ";",
    "var naturalizeOutboundChatTranslation=" + naturalizeOutboundChatTranslation.toString() + ";",
    "var outboundReadyHashMatches=" + outboundReadyHashMatches.toString() + ";",
    "var hxConfirmBridge=" + hxConfirmBridge.toString() + ";",
    "var installOutboundConfirmThemeWatch=" + installOutboundConfirmThemeWatch.toString() + ";",
    "var removeOutboundConfirmThemeWatch=" + removeOutboundConfirmThemeWatch.toString() + ";",
    "var measureComposeBottomInset=" + measureComposeBottomInset.toString() + ";",
    "var ensureOutboundConfirmStyle=" + ensureOutboundConfirmStyle.toString() + ";",
    "var wireOutboundConfirmPanel=" + wireOutboundConfirmPanel.toString() + ";",
    "var renderOutboundConfirmHtml=" + renderOutboundConfirmHtml.toString() + ";",
    "var escapeConfirmHtml=" + escapeConfirmHtml.toString() + ";",
    "var installOutboundComposeWatch=" + installOutboundComposeWatch.toString() + ";",
    "var removeOutboundComposeWatch=" + removeOutboundComposeWatch.toString() + ";",
    "var mountOutboundConfirmOverlay=" + mountOutboundConfirmOverlay.toString() + ";",
    "var updateOutboundConfirmOverlay=" + updateOutboundConfirmOverlay.toString() + ";",
    "var unmountOutboundConfirmOverlay=" + unmountOutboundConfirmOverlay.toString() + ";",
    "var installOutboundConfirmSession=" + installOutboundConfirmSession.toString() + ";",
    "var uninstallOutboundConfirmSession=" + uninstallOutboundConfirmSession.toString() + ";",
    "var installOutboundConfirmDismissCatcher=" + installOutboundConfirmDismissCatcher.toString() + ";",
    "var removeOutboundConfirmDismissCatcher=" + removeOutboundConfirmDismissCatcher.toString() + ";",
    "var removeOutboundTranslateButton=" + removeOutboundTranslateButton.toString() + ";",
    "var hxOutboundUiDark=" + hxOutboundUiDark.toString() + ";",
    "var looksLikeEnglishCompose=" + looksLikeEnglishCompose.toString() + ";",
    "var looksLikeChineseCompose=" + looksLikeChineseCompose.toString() + ";",
    "var isOutboundSendEnterKey=" + isOutboundSendEnterKey.toString() + ";",
    "var sendButtonFromEventTarget=" + sendButtonFromEventTarget.toString() + ";",
    "var tryInterceptOutboundTranslatePreview=" + tryInterceptOutboundTranslatePreview.toString() + ";",
    "var applyOutboundTranslateButtonBaseStyle=" + applyOutboundTranslateButtonBaseStyle.toString() + ";",
    "var positionOutboundTranslateButton=" + positionOutboundTranslateButton.toString() + ";",
    "var ensureOutboundTranslateButton=" + ensureOutboundTranslateButton.toString() + ";",
    "var configureOutboundTranslationGuard=" + configureOutboundTranslationGuard.toString() + ";",
    "var enqueueOutboundTranslationRequest=" + enqueueOutboundTranslationRequest.toString() + ";",
    "var drainOutboundTranslationRequests=" + drainOutboundTranslationRequests.toString() + ";",
    "var forgetOutboundPendingHash=" + forgetOutboundPendingHash.toString() + ";",
    "var markOutboundTranslationReady=" + markOutboundTranslationReady.toString() + ";",
    "var sendOutboundTranslatedText=" + sendOutboundTranslatedText.toString() + ";",
    "var markOutboundTranslationFailed=" + markOutboundTranslationFailed.toString() + ";",
    "var blockPostPlaceholderInput=" + blockPostPlaceholderInput.toString() + ";",
    "var drainSendGuardTrace=" + drainSendGuardTrace.toString() + ";",
    "var updateGuardPill=" + updateGuardPill.toString() + ";",
    "var pushTrace=" + pushTrace.toString() + ";",
    "var tryRecentWindowAtSend=" + tryRecentWindowAtSend.toString() + ";",
    "var finalizeSendOutcome=" + finalizeSendOutcome.toString() + ";",
    "var finalizePolicyReplaceOutcome=" + finalizePolicyReplaceOutcome.toString() + ";",
    "var classifySendGesture=" + classifySendGesture.toString() + ";",
    "var handleSendAttempt=" + handleSendAttempt.toString() + ";",
    "var sanitizeComposer=" + sanitizeComposer.toString() + ";",
    "var handleComposerInput=" + handleComposerInput.toString() + ";",
    "var handlePaste=" + handlePaste.toString() + ";",
    "var dispatchSendGuardEvent=" + dispatchSendGuardEvent.toString() + ";",
    "var startPostSendWatcher=" + startPostSendWatcher.toString() + ";",
    "var stopPostSendWatcher=" + stopPostSendWatcher.toString() + ";",
    "var installSendGuard=" + installSendGuard.toString() + ";",
    "var uninstallSendGuard=" + uninstallSendGuard.toString() + ";",
    "var installSendGuardPolicyRules=" + installSendGuardPolicyRules.toString() + ";",
    "var getSendGuardStatus=" + getSendGuardStatus.toString() + ";",
    "var getSendGuardDiagnostics=" + getSendGuardDiagnostics.toString() + ";",
    // CommonJS namespace 别名（让 (0, ns.fn) 解析）
    "var redaction_js_1={redactText:redactText};",
    "var wa_visible_redaction_js_1={hashStr:hashStr};"
  ].join("\n");
  return localizeInjectionSource(raw);
}

export function buildSendGuardPolicyUnlockInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn unlockPolicyLock();})()";
}

export function buildSendGuardPolicyRestoreLockInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn restorePolicySessionLockFromRemote();})()";
}

export function buildSendGuardEnableInjection(opts?: { placeholder?: string; autoSendPlaceholder?: boolean; ctx?: SendGuardCtx; policyRules?: SendGuardPolicyRule[] }): string {
  const arg = JSON.stringify(opts || {});
  return "(function(){" + buildSendGuardDefs() + "\nreturn installSendGuard(" + arg + ");})()";
}

export function buildSendGuardDisableInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn uninstallSendGuard();})()";
}

export function buildSendGuardPolicyInstallInjection(rules: SendGuardPolicyRule[]): string {
  const arg = JSON.stringify(Array.isArray(rules) ? rules : []);
  return "(function(){" + buildSendGuardDefs() + "\nreturn installSendGuardPolicyRules(" + arg + ");})()";
}

export function buildSendGuardStatusInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn getSendGuardStatus();})()";
}

export function buildTtsOutboundPreflightInjection(text: string): string {
  return (
    "(function(){" +
    buildSendGuardDefs() +
    "\nreturn evaluateTtsOutboundText(" +
    JSON.stringify(String(text || "")) +
    ");})()"
  );
}

export function buildSendGuardDiagInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn getSendGuardDiagnostics();})()";
}

export function buildSendGuardTraceDrainInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn drainSendGuardTrace();})()";
}

export function buildSendGuardDrainInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn drainSendGuardEvents();})()";
}

export function buildSendGuardNativeRequestDrainInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn drainSendGuardNativeRequests();})()";
}

export function buildSendGuardArchiveDraftDrainInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn drainSendGuardArchiveDrafts();})()";
}

export function buildOutboundTranslationConfigInjection(opts: { enabled?: boolean; target_lang?: string; source_lang?: string }): string {
  const arg = JSON.stringify(opts || {});
  return "(function(){" + buildSendGuardDefs() + "\nreturn configureOutboundTranslationGuard(" + arg + ");})()";
}

export function buildOutboundTranslationRequestDrainInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn drainOutboundTranslationRequests();})()";
}

export function buildOutboundTranslationReadyInjection(translatedText: string, requestHash?: string): string {
  const textArg = JSON.stringify(translatedText || "");
  const hashArg = JSON.stringify(requestHash || "");
  return "(function(){" + buildSendGuardDefs() + "\nreturn markOutboundTranslationReady(" + textArg + "," + hashArg + ");})()";
}

export function buildOutboundTranslationSendInjection(translatedText: string, requestHash?: string): string {
  const textArg = JSON.stringify(translatedText || "");
  const hashArg = JSON.stringify(requestHash || "");
  return "(function(){" + buildSendGuardDefs() + "\nreturn sendOutboundTranslatedText(" + textArg + "," + hashArg + ");})()";
}

export function buildOutboundTranslationFailedInjection(requestHash?: string, reason?: string): string {
  const hashArg = JSON.stringify(requestHash || "");
  const reasonArg = JSON.stringify(reason || "provider_failed");
  return "(function(){" + buildSendGuardDefs() + "\nreturn markOutboundTranslationFailed(" + hashArg + "," + reasonArg + ");})()";
}

export function buildOutboundConfirmDismissInstallInjection(bottomReservePx = 0): string {
  return (
    "(function(){" +
    buildSendGuardDefs() +
    "\nreturn installOutboundConfirmDismissCatcher(" +
    JSON.stringify(Math.max(0, Math.round(bottomReservePx || 0))) +
    ");})()"
  );
}

export function buildOutboundConfirmDismissRemoveInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn removeOutboundConfirmDismissCatcher();})()";
}

export function buildOutboundConfirmMountInjection(snap?: OutboundConfirmOverlaySnap): string {
  return (
    "(function(){" +
    buildSendGuardDefs() +
    "\nreturn mountOutboundConfirmOverlay(" +
    JSON.stringify(snap || null) +
    ");})()"
  );
}

export function buildOutboundConfirmUpdateInjection(snap: OutboundConfirmOverlaySnap): string {
  return (
    "(function(){" + buildSendGuardDefs() + "\nreturn updateOutboundConfirmOverlay(" + JSON.stringify(snap) + ");})()"
  );
}

export function buildOutboundConfirmUnmountInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn unmountOutboundConfirmOverlay();})()";
}

export function buildOutboundConfirmSessionInstallInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn installOutboundConfirmSession();})()";
}

export function buildOutboundConfirmSessionUninstallInjection(): string {
  return "(function(){" + buildSendGuardDefs() + "\nreturn uninstallOutboundConfirmSession();})()";
}
