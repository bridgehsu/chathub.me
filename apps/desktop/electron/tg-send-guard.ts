/**
 * Telegram Phase 2 — Send Guard + 出站译发预览（权限开启时拦截发送）。
 * 红线：敏感出站拦截；原文不进日志；译发走预览弹窗后写回输入框（可点发送）。
 * 对齐 WA：策略引擎评估 + metadata 事件队列（主进程 drain → audit / dlp alerts）。
 * 自包含 Function.toString 注入。
 */
import { buildRedactTextInjectionSource } from "./redaction.js";
import { hashStr } from "./wa-visible-redaction.js";
import {
  detectOutboundSensitiveTypes,
  SEND_GUARD_PLACEHOLDER,
  type SendGuardPolicyRule
} from "./wa-send-guard.js";
import type { DlpPolicy } from "./dlp-policy-engine.js";
import { TG_COMPOSE_SELS, TG_SEND_SELS } from "./tg-adapter.js";

export const TG_SEND_GUARD_VERSION = "tg-send-guard-2.1.6";

/**
 * 必须在本文件内定义（勿 import）：注入用 Function.toString()，
 * CJS 编译后的 import 调用会变成 `wa_send_guard_js_1.xxx`，页面里会 ReferenceError。
 * 启发式与 WA / renderer `looksLikeTargetLanguage` 对齐。
 */
function looksLikeEnglishCompose(text: string): boolean {
  const sample = String(text || "").replace(/\s+/g, "");
  if (!sample) return false;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  return latin / sample.length >= 0.55 && cjk / sample.length < 0.12;
}

/** 译发确认：正文含汉字才拦截；纯数字/符号/英文等直发。 */
function looksLikeChineseCompose(text: string): boolean {
  const sample = String(text || "").replace(/\s+/g, "");
  if (!sample) return false;
  // 基本汉字 + 扩展 A + 兼容汉字（覆盖 Windows IME 偶发落点）
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(sample);
}

/**
 * Windows 中文 IME：组字中 Enter 用于上屏，不能当发送。
 * 组字结束后的发送 Enter：部分 Windows Chromium 仍报 keyCode===229 / key=Process，
 * 但 code==="Enter" 且非 composing —— 必须当作发送（绝不能单靠 keyCode 229 否决）。
 */
function isOutboundSendEnterKey(ke: KeyboardEvent): boolean {
  if (ke.shiftKey) return false;
  if (ke.isComposing) return false;
  try {
    const store = ensureTgSendGuardStore();
    if (store.imeComposing) return false;
  } catch {
    /* */
  }
  if (ke.key === "Enter" || ke.code === "Enter") return true;
  const which = (ke as KeyboardEvent & { which?: number }).which;
  return ke.keyCode === 13 || which === 13;
}

type TgSendGuardCtx = {
  user_id?: string;
  role?: string;
  tenant_id?: string;
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
};

type TgSendGuardEvent = {
  platform: string;
  tenant_id: string;
  user_id: string;
  role: string;
  account_env_id: string;
  conversation_fingerprint_hash: string;
  action_type: string;
  reason_code: string;
  severity: string;
  policy_rule_ids?: string[];
  policy_levels?: string[];
  policy_action?: string;
  policy_counts?: Record<string, number>;
  sensitive_types?: string[];
  sensitive_counts?: Record<string, number>;
  risk_hash?: string;
  attempted_message_hash?: string;
  trigger_text?: string;
  no_chat_text_logged: boolean;
  no_sensitive_value_logged: true;
  timestamp: string;
};

type TgSendGuardStore = {
  enabled: boolean;
  version: string;
  placeholder: string;
  blockedCount: number;
  targetLang: string;
  sourceLang: string;
  /** 子账号翻译权限：开启时发送拦截并弹译发预览 */
  outboundTranslationEnabled: boolean;
  handler: ((e: Event) => void) | null;
  btnTimer: ReturnType<typeof setInterval> | null;
  ctx: TgSendGuardCtx;
  policyRules: DlpPolicy[];
  events: TgSendGuardEvent[];
  pendingAlertCount: number;
  /** 已脱敏/占位文本指纹：放行一次自动发送，避免二次拦截 */
  safeSendHash: string | null;
  /** 素材库 DOM 回退直发：短时放行，避免中文触发译发确认 */
  materialPassthroughUntil: number;
  materialPassthroughText: string;
  /** Windows IME composition 跟踪 */
  imeComposing: boolean;
  /** L3 等仅报警事件去重（同 risk+action 不重复刷） */
  policyEventDedup: string[];
};

function ensureTgSendGuardStore(): TgSendGuardStore {
  const w = window as unknown as { __hxTgSendGuard?: TgSendGuardStore };
  if (!w.__hxTgSendGuard) {
    w.__hxTgSendGuard = {
      enabled: false,
      version: TG_SEND_GUARD_VERSION,
      placeholder: SEND_GUARD_PLACEHOLDER,
      blockedCount: 0,
      targetLang: "en",
      sourceLang: "auto",
      outboundTranslationEnabled: false,
      handler: null,
      btnTimer: null,
      ctx: {},
      policyRules: [],
      events: [],
      pendingAlertCount: 0,
      safeSendHash: null,
      materialPassthroughUntil: 0,
      materialPassthroughText: "",
      imeComposing: false,
      policyEventDedup: []
    };
  }
  if (!Array.isArray(w.__hxTgSendGuard.policyEventDedup)) w.__hxTgSendGuard.policyEventDedup = [];
  if (typeof w.__hxTgSendGuard.materialPassthroughUntil !== "number") {
    w.__hxTgSendGuard.materialPassthroughUntil = 0;
  }
  if (typeof w.__hxTgSendGuard.materialPassthroughText !== "string") {
    w.__hxTgSendGuard.materialPassthroughText = "";
  }
  if (typeof w.__hxTgSendGuard.imeComposing !== "boolean") {
    w.__hxTgSendGuard.imeComposing = false;
  }  if (typeof w.__hxTgSendGuard.outboundTranslationEnabled !== "boolean") {
    w.__hxTgSendGuard.outboundTranslationEnabled = false;
  }
  return w.__hxTgSendGuard;
}

function sendGuardPolicyToDlp(rule: SendGuardPolicyRule): DlpPolicy {
  return {
    id: rule.id,
    name: rule.name,
    level: rule.level,
    rule_type: (rule.rule_type as DlpPolicy["rule_type"]) || "CUSTOM",
    enabled: rule.enabled !== false,
    priority: rule.priority || 0,
    conditions: rule.conditions || {},
    actions: rule.actions || [],
    placeholder: rule.placeholder,
    applies_to_roles: rule.applies_to_roles,
    applies_to_platforms: rule.applies_to_platforms,
    scan_direction: (rule.scan_direction as DlpPolicy["scan_direction"]) || "outgoing"
  };
}

function recordTgSendGuardEvent(store: TgSendGuardStore, meta: TgSendGuardEvent, dedup = false): boolean {
  if (dedup) {
    const key = String(meta.risk_hash || "") + "|" + String(meta.attempted_message_hash || "") + "|" + meta.action_type;
    if (!store.policyEventDedup) store.policyEventDedup = [];
    if (store.policyEventDedup.indexOf(key) >= 0) return false;
    store.policyEventDedup.push(key);
    if (store.policyEventDedup.length > 100) store.policyEventDedup.shift();
  }
  if (!store.events) store.events = [];
  store.events.push(meta);
  if (store.events.length > 500) store.events.shift();
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
  return true;
}

function notifyTgSendGuardEventsPending(): void {
  try {
    const bridge = (window as unknown as { hxTgBridge?: { notifySendGuardEvents?: () => void } }).hxTgBridge;
    bridge?.notifySendGuardEvents?.();
  } catch {
    /* */
  }
}

export function drainTgSendGuardEvents(): TgSendGuardEvent[] {
  const store = ensureTgSendGuardStore();
  const out = store.events ? store.events.slice() : [];
  store.events = [];
  store.pendingAlertCount = 0;
  return out;
}

function buildTgSendGuardEvent(
  store: TgSendGuardStore,
  partial: Partial<TgSendGuardEvent> & { action_type: string; reason_code: string },
  triggerText?: string
): TgSendGuardEvent {
  const ctx = store.ctx || {};
  const snippet = (triggerText ?? readTgComposeText()).trim().slice(0, 4096);
  return {
    platform: "telegram",
    tenant_id: ctx.tenant_id || "unknown",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash: ctx.conversation_fingerprint_hash || hashStr("tg-send|unknown"),
    severity: partial.severity || "high",
    policy_rule_ids: partial.policy_rule_ids,
    policy_levels: partial.policy_levels,
    policy_action: partial.policy_action,
    policy_counts: partial.policy_counts,
    sensitive_types: partial.sensitive_types,
    sensitive_counts: partial.sensitive_counts,
    risk_hash: partial.risk_hash,
    attempted_message_hash: partial.attempted_message_hash,
    action_type: partial.action_type,
    reason_code: partial.reason_code,
    trigger_text: partial.trigger_text ?? (snippet || undefined),
    no_chat_text_logged: !(partial.trigger_text ?? snippet),
    no_sensitive_value_logged: true,
    timestamp: new Date().toISOString()
  };
}

/** 自包含策略评估（可注入页面；平台固定 telegram） */
function evaluateTgOutgoingPolicies(
  text: string,
  store: TgSendGuardStore
): {
  matched: boolean;
  action: "lock_chat" | "replace_with_placeholder" | "alert_only" | "none";
  highest_level: string;
  matched_policy_ids: string[];
  matched_keywords: string[];
  levels: string[];
  sensitive_types: string[];
  counts: Record<string, number>;
  risk_hash: string;
  reason_code: string;
  placeholder: string;
} {
  const rank: Record<string, number> = {
    LEVEL_1_LOCK_CHAT: 3,
    LEVEL_2_REPLACE_AND_ALERT: 2,
    LEVEL_3_ALERT_ONLY: 1
  };
  const actionMap: Record<string, "lock_chat" | "replace_with_placeholder" | "alert_only"> = {
    LEVEL_1_LOCK_CHAT: "lock_chat",
    LEVEL_2_REPLACE_AND_ALERT: "replace_with_placeholder",
    LEVEL_3_ALERT_ONLY: "alert_only"
  };
  const ctx = store.ctx || {};
  const role = ctx.role || "Agent";
  const lower = (text || "").toLowerCase();
  const matchedIds: string[] = [];
  const matchedKeywords: string[] = [];
  const levels: string[] = [];
  const sensitiveTypes: string[] = [];
  const counts: Record<string, number> = {};
  let bestLevel = "none";
  let bestRank = 0;
  let bestPriority = -1;
  let placeholder = store.placeholder || SEND_GUARD_PLACEHOLDER;

  const addType = (t: string, n = 1): void => {
    if (sensitiveTypes.indexOf(t) < 0) sensitiveTypes.push(t);
    counts[t] = (counts[t] || 0) + n;
  };

  const rules = (store.policyRules || []).slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
  for (const policy of rules) {
    if (!policy || !policy.enabled) continue;
    const roles = policy.applies_to_roles || [];
    if (roles.length && roles.indexOf(role) < 0) continue;
    const platforms = (policy.applies_to_platforms || []).map((p) => String(p || "").toLowerCase());
    if (platforms.length && platforms.indexOf("telegram") < 0) continue;
    const dir = policy.scan_direction || "all";
    if (dir !== "all" && dir !== "both" && dir !== "outgoing") continue;

    const c = policy.conditions || {};
    const local: string[] = [];
    if (policy.rule_type === "KEYWORD" || policy.rule_type === "CUSTOM") {
      const keywordList = (c.keywords || []).slice();
      // 规则名称常被当作触发词测试（如规则名「报警器」）；短名称一并匹配，与关键词同效
      if (policy.rule_type === "KEYWORD" && typeof policy.name === "string") {
        const nm = policy.name.trim();
        if (nm && nm.length <= 32 && keywordList.every((k) => String(k || "").trim() !== nm)) {
          keywordList.push(nm);
        }
      }
      for (const kw of keywordList) {
        const word = String(kw || "").trim();
        if (word && lower.indexOf(word.toLowerCase()) >= 0) {
          local.push("KEYWORD");
          if (matchedKeywords.indexOf(word) < 0) matchedKeywords.push(word);
        }
      }
    }
    if (policy.rule_type === "REGEX" && c.regex) {
      try {
        if (new RegExp(c.regex).test(text)) local.push("REGEX");
      } catch {
        /* */
      }
    }
    if (policy.rule_type === "SENSITIVE_TYPE" || policy.rule_type === "CUSTOM") {
      try {
        const det = detectOutboundSensitiveTypes(text);
        const wanted = c.sensitive_types && c.sensitive_types.length ? c.sensitive_types : det.hits.map((h) => h.type);
        for (const h of det.hits) {
          if (wanted.indexOf(h.type) >= 0) {
            local.push(h.type);
            counts[h.type] = (counts[h.type] || 0) + (h.count || 1);
          }
        }
      } catch {
        /* */
      }
    }
    if (!local.length) continue;
    matchedIds.push(policy.id);
    levels.push(policy.level);
    for (const t of local) addType(t, 1);
    const r = rank[policy.level] || 0;
    const pri = typeof policy.priority === "number" ? policy.priority : 0;
    if (r > bestRank || (r === bestRank && pri > bestPriority)) {
      bestRank = r;
      bestPriority = pri;
      bestLevel = policy.level;
      placeholder = (policy.placeholder || "").trim() || placeholder;
    }
  }

  const matched = matchedIds.length > 0;
  const totalUnits = Object.keys(counts).reduce((a, k) => a + (counts[k] || 0), 0);
  return {
    matched,
    action: matched && bestLevel !== "none" ? actionMap[bestLevel] || "none" : "none",
    highest_level: bestLevel,
    matched_policy_ids: matchedIds,
    matched_keywords: matchedKeywords,
    levels,
    sensitive_types: sensitiveTypes,
    counts,
    risk_hash: hashStr(
      "tg-policy|" + matchedIds.slice().sort().join(",") + "|" + sensitiveTypes.slice().sort().join(",") + "|bucket:" + Math.min(totalUnits, 60)
    ),
    reason_code: !matched
      ? "no_match"
      : bestLevel === "LEVEL_1_LOCK_CHAT"
        ? "level1_lock"
        : bestLevel === "LEVEL_2_REPLACE_AND_ALERT"
          ? "level2_replace"
          : "level3_alert",
    placeholder
  };
}

function firstEl(sels: string[]): HTMLElement | null {
  for (const s of sels) {
    const el = document.querySelector(s) as HTMLElement | null;
    if (el) return el;
  }
  return null;
}

function getTgComposeEl(): HTMLElement | null {
  return firstEl(TG_COMPOSE_SELS);
}

function getTgSendButton(): HTMLElement | null {
  // 仅认聊天输入栏里的发送钮，避免把建群/加人页的 ButtonCorner 当成发送
  const scoped = document.querySelector(
    "#column-center .chat-input button.btn-send, #column-center .new-message-wrapper button.btn-send, .chat-input .btn-send-container button.btn-send, .chat-input button.btn-send"
  ) as HTMLElement | null;
  if (scoped) return scoped;
  return firstEl(TG_SEND_SELS);
}

/** 左侧建群 / 加人 / 新建会话流程（勿拦截发送保护；勿盖「译发」） */
function isTgGroupCreationUiOpen(): boolean {
  try {
    if (document.querySelector(".new-group-container")) return true;
    if (document.querySelector(".add-members-container, .add-chat-members, .addmembers-container")) return true;
    const left = document.querySelector("#column-left .tabs-tab:not(.hide), #column-left .sidebar-slider .tabs-tab.active");
    if (left) {
      const t = String(
        (left.querySelector(".sidebar-header .sidebar-header__title, .sidebar-header, .animated-close-header")?.textContent || "")
        + " "
        + (left.getAttribute("data-tab") || "")
      ).toLowerCase();
      if (
        t.includes("new group")
        || t.includes("add members")
        || t.includes("新建群")
        || t.includes("添加成员")
        || t.includes("new channel")
        || t.includes("新建频道")
      ) {
        return true;
      }
    }
    // 注意：侧栏常驻「新建会话」ButtonCorner 不能当建群态，否则聊天发送保护会被整段跳过。
    // 建群确认箭头仅在 .new-group-container 内时才算（上面已覆盖）。
  } catch {
    /* */
  }
  return false;
}

function isInTgChatSendArea(el: Element | null): boolean {
  if (!el || !el.closest) return false;
  if (el.closest("[data-hx-ui], #hx-tg-outbound-translate-btn")) return false;
  if (el.closest("#column-left, .new-group-container, .sidebar-left")) return false;
  return !!el.closest(
    "#column-center .chat-input, #column-center .new-message-wrapper, .chat-input, .new-message-wrapper, .btn-send-container"
  );
}

function readTgComposeText(el?: HTMLElement | null): string {
  const node = el || getTgComposeEl();
  if (!node) return "";
  return (node.innerText || node.textContent || "").replace(/\u200b/g, "").trim();
}

function writeTgComposeText(text: string): boolean {
  const el = getTgComposeEl();
  if (!el) return false;
  try {
    el.focus();
    el.textContent = "";
    el.innerText = text;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return readTgComposeText(el) === text.trim() || (el.textContent || "").includes(text.slice(0, 8));
  } catch {
    return false;
  }
}

function isSendGesture(e: Event): boolean {
  const t = e.target as Element | null;
  if (!t) return false;
  // 建群/加人等侧栏流程：Telegram 用 ButtonCorner + attachClickEvent；
  // 绝不能当发送手势拦截，否则 mousedown 被吞后 click 目标不一致，建群按钮会点了没反应。
  if (isTgGroupCreationUiOpen()) return false;
  if (e.type === "keydown" || e.type === "keyup") {
    const ke = e as KeyboardEvent;
    // Windows IME：组字中 Enter 不上送；组字后 key 可能是 Process，需用 code===Enter
    if (isOutboundSendEnterKey(ke)) {
      const compose = getTgComposeEl();
      if (compose && (compose === t || compose.contains(t)) && isInTgChatSendArea(compose)) return true;
    }
  }
  if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
    if (!isInTgChatSendArea(t)) return false;
    for (const s of TG_SEND_SELS) {
      try {
        if (t.closest(s)) return true;
      } catch {
        /* */
      }
    }
  }
  return false;
}

function escapeRegExpLiteral(text: string): string {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceMatchedKeywordsWithMask(text: string, keywords: string[], maskChar: string): string {
  let out = String(text || "");
  const seen: string[] = [];
  for (const kw of keywords || []) {
    const word = String(kw || "").trim();
    if (!word || seen.indexOf(word.toLowerCase()) >= 0) continue;
    seen.push(word.toLowerCase());
    const re = new RegExp(escapeRegExpLiteral(word), "gi");
    const repl = String(maskChar || "🔒").repeat(Math.max(word.length, 1));
    out = out.replace(re, repl);
  }
  return out;
}

function keywordOnlyPolicyReplace(policy: {
  action: string;
  sensitive_types: string[];
  matched_keywords: string[];
}): boolean {
  return (
    policy.action === "replace_with_placeholder" &&
    policy.sensitive_types.length > 0 &&
    policy.sensitive_types.every((t) => t === "KEYWORD") &&
    policy.matched_keywords.length > 0
  );
}

function requestTgNativeReplaceAndSend(safeText: string): boolean {
  try {
    const bridge = (window as unknown as {
      hxTgBridge?: { requestNativeReplaceAndSend?: (text: string) => void };
    }).hxTgBridge;
    if (bridge && typeof bridge.requestNativeReplaceAndSend === "function") {
      bridge.requestNativeReplaceAndSend(safeText);
      return true;
    }
  } catch {
    /* */
  }
  return false;
}

function scheduleTgSafeSend(store: TgSendGuardStore, safeText: string): void {
  const trimmed = String(safeText || "").trim();
  if (!trimmed) return;
  store.safeSendHash = hashStr(trimmed);
  // Telegram 输入框不认 DOM 直写；走主进程 insertText + Enter，避免点击发送无响应。
  if (requestTgNativeReplaceAndSend(trimmed)) return;
  writeTgComposeText(trimmed);
  const trySend = (): void => {
    const btn = getTgSendButton();
    if (btn) {
      try {
        btn.click();
        return;
      } catch {
        /* */
      }
    }
    showTgGuardToast("敏感内容已替换，请确认后发送");
  };
  try {
    setTimeout(trySend, 40);
  } catch {
    trySend();
  }
}

function recordTgLevel3Alert(
  store: TgSendGuardStore,
  policy: ReturnType<typeof evaluateTgOutgoingPolicies>,
  text: string,
  opts?: { reason_code?: string; message_hash?: string; dedup?: boolean }
): boolean {
  if (!policy.matched || policy.action !== "alert_only") return false;
  if (!(policy.matched_policy_ids || []).length) return false;
  const recorded = recordTgSendGuardEvent(
    store,
    buildTgSendGuardEvent(
      store,
      {
        action_type: "DLP_LEVEL_3_ALERT_ONLY",
        reason_code: opts?.reason_code || policy.reason_code || "policy_alert_only",
        severity: "medium",
        policy_rule_ids: policy.matched_policy_ids,
        policy_levels: policy.levels.length ? policy.levels : ["LEVEL_3_ALERT_ONLY"],
        policy_action: "alert_only",
        policy_counts: policy.counts,
        sensitive_types: policy.sensitive_types.length ? policy.sensitive_types : ["KEYWORD"],
        risk_hash: policy.risk_hash,
        attempted_message_hash: opts?.message_hash || hashStr("tg-msg|" + text)
      },
      text
    ),
    opts?.dedup === true
  );
  // 无论是否因 dedup 跳过写入，都通知主进程冲刷（可能有未上报缓冲）
  notifyTgSendGuardEventsPending();
  return recorded;
}

function handleTgComposeInputAlert(): void {
  const store = ensureTgSendGuardStore();
  if (!store.enabled) return;
  if (!(store.policyRules || []).length) return;
  const text = readTgComposeText();
  if (!text || text === (store.placeholder || SEND_GUARD_PLACEHOLDER)) return;
  const policy = evaluateTgOutgoingPolicies(text, store);
  // 输入阶段仅去重记录，真正发送时会再强制记一条（避免上报失败后永久吞掉）
  recordTgLevel3Alert(store, policy, text, {
    reason_code: policy.reason_code || "policy_alert_only_input",
    dedup: true
  });
}

function tryTgRecentWindowAtSend(composeText: string): { hit: boolean; blocked: boolean; reason_code: string } {
  try {
    const fn = (
      window as unknown as {
        __hxTgRecentDlpCheckAtSend?: (t: string) => { hit?: boolean; blocked?: boolean; reason_code?: string };
      }
    ).__hxTgRecentDlpCheckAtSend;
    if (typeof fn === "function") {
      const r = fn(composeText);
      return {
        hit: !!(r && r.hit),
        blocked: !!(r && r.blocked),
        reason_code: (r && r.reason_code) || "recent10_send"
      };
    }
  } catch {
    /* */
  }
  return { hit: false, blocked: false, reason_code: "recent_dlp_unavailable" };
}

function handleTgSendAttempt(e: Event): void {
  const store = ensureTgSendGuardStore();
  if (!store.enabled) return;
  if (e.type === "compositionstart") {
    store.imeComposing = true;
    return;
  }
  if (e.type === "compositionend") {
    store.imeComposing = false;
    handleTgComposeInputAlert();
    return;
  }
  if (e.type === "input") {
    handleTgComposeInputAlert();
    return;
  }
  if (!isSendGesture(e)) return;
  const text = readTgComposeText();
  if (!text) return;

  const trimmed = text.trim();
  if (
    store.materialPassthroughUntil &&
    Date.now() < store.materialPassthroughUntil &&
    (!store.materialPassthroughText || store.materialPassthroughText === trimmed)
  ) {
    store.materialPassthroughUntil = 0;
    store.materialPassthroughText = "";
    return;
  }
  if (store.safeSendHash && store.safeSendHash === hashStr(trimmed)) {
    store.safeSendHash = null;
    return;
  }
  if (trimmed === (store.placeholder || SEND_GUARD_PLACEHOLDER)) return;

  // 中文且需译发确认：优先弹译发框，暂不跑 recent10 / AI（确认发送时再检）
  if (tryInterceptTgOutboundTranslatePreview(store, e, trimmed)) return;

  // 最近10条长数字：发送时评估（当前草稿 + 已发出最近 N 条）
  const recentAtSend = tryTgRecentWindowAtSend(text);
  if (recentAtSend.hit && recentAtSend.blocked) {
    try {
      e.preventDefault();
      e.stopPropagation();
      (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
    } catch {
      /* */
    }
    store.blockedCount += 1;
    showTgGuardToast("最近窗口数字规则已触发：消息已阻止并锁定会话");
    return;
  }

  const policy = evaluateTgOutgoingPolicies(text, store);

  let builtinHit = false;
  let builtinTypes: string[] = [];
  let builtinCounts: Record<string, number> = {};
  let messageHash = hashStr("tg-msg|" + text);
  try {
    const det = detectOutboundSensitiveTypes(text);
    builtinHit = !!det.anyHit;
    if (builtinHit) {
      builtinTypes = (det.hits || []).map((h: { type: string }) => h.type);
      for (const h of det.hits || []) builtinCounts[h.type] = (builtinCounts[h.type] || 0) + (h.count || 1);
      messageHash = det.attempted_message_hash || messageHash;
    }
  } catch {
    /* */
  }

  // L3 仅报警：发送手势强制记事件（dedup=false），立刻 drain → /dlp/alerts；无内置敏感则继续译发拦截/放行
  if (policy.matched && policy.action === "alert_only") {
    const recorded = recordTgLevel3Alert(store, policy, text, {
      reason_code: policy.reason_code || "policy_alert_only",
      message_hash: messageHash,
      dedup: false
    });
    if (recorded) showTgGuardToast("三级规则已报警（原文已放行）");
    if (!builtinHit) {
      tryInterceptTgOutboundTranslatePreview(store, e, trimmed);
      return;
    }
    // 同时命中内置敏感类型时继续走替换拦截
  }

  const shouldBlock =
    (policy.matched && (policy.action === "lock_chat" || policy.action === "replace_with_placeholder")) ||
    builtinHit;
  if (!shouldBlock) {
    tryInterceptTgOutboundTranslatePreview(store, e, trimmed);
    return;
  }

  try {
    e.preventDefault();
    e.stopPropagation();
    (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
  } catch {
    /* */
  }
  store.blockedCount += 1;

  const placeholder = policy.placeholder || store.placeholder || SEND_GUARD_PLACEHOLDER;
  let safeText = placeholder;
  let reasonCode = policy.matched ? policy.reason_code || "policy_blocked" : "builtin_sensitive_blocked";
  let actionType =
    policy.highest_level === "LEVEL_1_LOCK_CHAT"
      ? "DLP_LEVEL_1_CHAT_LOCKED"
      : policy.highest_level === "LEVEL_2_REPLACE_AND_ALERT"
        ? "DLP_LEVEL_2_REPLACED_AND_SENT"
        : "SEND_GUARD_BLOCKED_REPLACED_AND_SENT";

  if (policy.matched && policy.action === "lock_chat") {
    writeTgComposeText("");
    recordTgSendGuardEvent(
      store,
      buildTgSendGuardEvent(store, {
        action_type: actionType,
        reason_code: reasonCode,
        severity: "critical",
        policy_rule_ids: policy.matched_policy_ids,
        policy_levels: policy.levels,
        policy_action: policy.action,
        policy_counts: policy.counts,
        sensitive_types: policy.sensitive_types.length ? policy.sensitive_types : builtinTypes,
        sensitive_counts: Object.keys(policy.counts).length ? policy.counts : builtinCounts,
        risk_hash: policy.risk_hash || hashStr("tg-builtin|" + builtinTypes.join(",")),
        attempted_message_hash: messageHash
      }, text)
    );
    notifyTgSendGuardEventsPending();
    showTgGuardToast("会话已按一级规则锁定，原文未发送");
    return;
  }

  if (keywordOnlyPolicyReplace(policy)) {
    const masked = replaceMatchedKeywordsWithMask(text, policy.matched_keywords, placeholder);
    if (masked && masked !== text) {
      try {
        if (!detectOutboundSensitiveTypes(masked).anyHit) {
          safeText = masked;
          reasonCode = "policy_keyword_mask_and_send";
        }
      } catch {
        safeText = masked;
        reasonCode = "policy_keyword_mask_and_send";
      }
    }
  }

  recordTgSendGuardEvent(
    store,
    buildTgSendGuardEvent(store, {
      action_type: actionType,
      reason_code: reasonCode,
      severity: "high",
      policy_rule_ids: policy.matched_policy_ids,
      policy_levels: policy.levels,
      policy_action: policy.action || "replace_with_placeholder",
      policy_counts: policy.counts,
      sensitive_types: policy.sensitive_types.length ? policy.sensitive_types : builtinTypes,
      sensitive_counts: Object.keys(policy.counts).length ? policy.counts : builtinCounts,
      risk_hash: policy.risk_hash || hashStr("tg-builtin|" + builtinTypes.join(",")),
        attempted_message_hash: messageHash
      }, text)
  );
  notifyTgSendGuardEventsPending();
  scheduleTgSafeSend(store, safeText);
  showTgGuardToast("敏感内容已替换发送");
}

function showTgGuardToast(msg: string): void {
  try {
    let el = document.getElementById("hx-tg-guard-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "hx-tg-guard-toast";
      el.setAttribute("data-hx-ui", "1");
      el.style.cssText =
        "position:fixed;bottom:88px;left:50%;transform:translateX(-50%);z-index:2147483000;background:#111827;color:#fff;padding:8px 14px;border-radius:8px;font:13px/1.4 system-ui;pointer-events:none;";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = "1";
    window.setTimeout(() => {
      if (el) el.style.opacity = "0";
    }, 1800);
  } catch {
    /* */
  }
}

function requestTgOutboundTranslatePreview(text?: string): void {
  try {
    const bridge = (
      window as unknown as {
        hxTgBridge?: {
          requestOutboundTranslate?: (t?: string) => void;
        };
      }
    ).hxTgBridge;
    // 带上拦截时已读到的原文，避免主进程二次读框为空导致壳层不弹确认
    if (bridge && typeof bridge.requestOutboundTranslate === "function") {
      bridge.requestOutboundTranslate(typeof text === "string" ? text : undefined);
    }
  } catch {
    /* */
  }
}

const TG_OUTBOUND_CONFIRM_DISMISS_ID = "hx-tg-outbound-confirm-dismiss";

function hxTgConfirmBridge(): {
  dismissOutboundTranslatePreview?: () => void;
  outboundConfirmAction?: (p: { type: string; text?: string }) => void;
  outboundComposeChanged?: (p: { text: string }) => void;
  refreshOutboundConfirmTheme?: () => void;
} {
  const w = window as unknown as { hxTgBridge?: Record<string, unknown> };
  return (w.hxTgBridge || {}) as {
    dismissOutboundTranslatePreview?: () => void;
    outboundConfirmAction?: (p: { type: string; text?: string }) => void;
    outboundComposeChanged?: (p: { text: string }) => void;
    refreshOutboundConfirmTheme?: () => void;
  };
}

function installTgOutboundConfirmThemeWatch(): void {
  try {
    removeTgOutboundConfirmThemeWatch();
    const w = window as unknown as {
      __hxTgOcThemeMo?: MutationObserver | null;
      __hxTgOcThemeTimer?: ReturnType<typeof setInterval> | null;
      __hxTgOcThemeSig?: string;
    };
    const tick = () => {
      try {
        const html = document.documentElement;
        const hasNight = !!(html && html.classList && html.classList.contains("night"));
        const send =
          document.querySelector("button.btn-icon.rp.send") ||
          document.querySelector("button.btn-circle.btn-send") ||
          document.querySelector(".btn-send");
        let bg = "";
        try {
          if (send) bg = String(getComputedStyle(send as Element).backgroundColor || "");
        } catch {
          /* */
        }
        const sig = (hasNight ? "n" : "d") + "|" + bg;
        if (w.__hxTgOcThemeSig && w.__hxTgOcThemeSig !== sig) {
          hxTgConfirmBridge().refreshOutboundConfirmTheme?.();
        }
        w.__hxTgOcThemeSig = sig;
      } catch {
        /* */
      }
    };
    if (typeof MutationObserver === "function") {
      const mo = new MutationObserver(() => tick());
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
      w.__hxTgOcThemeMo = mo;
    }
    w.__hxTgOcThemeTimer = setInterval(tick, 900);
    tick();
  } catch {
    /* */
  }
}

function removeTgOutboundConfirmThemeWatch(): void {
  try {
    const w = window as unknown as {
      __hxTgOcThemeMo?: MutationObserver | null;
      __hxTgOcThemeTimer?: ReturnType<typeof setInterval> | null;
      __hxTgOcThemeSig?: string;
    };
    if (w.__hxTgOcThemeMo) {
      try {
        w.__hxTgOcThemeMo.disconnect();
      } catch {
        /* */
      }
      w.__hxTgOcThemeMo = null;
    }
    if (w.__hxTgOcThemeTimer) {
      clearInterval(w.__hxTgOcThemeTimer);
      w.__hxTgOcThemeTimer = null;
    }
    w.__hxTgOcThemeSig = undefined;
  } catch {
    /* */
  }
}

function installTgOutboundComposeWatch(): void {
  const store = ensureTgSendGuardStore() as TgSendGuardStore & {
    outboundConfirmComposeHandler?: ((e: Event) => void) | null;
    outboundConfirmLastText?: string;
  };
  if (store.outboundConfirmComposeHandler) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const handler = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const text = readTgComposeText().trim();
        if (text === (store.outboundConfirmLastText || "")) return;
        store.outboundConfirmLastText = text;
        hxTgConfirmBridge().outboundComposeChanged?.({ text });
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

function removeTgOutboundComposeWatch(): void {
  const store = ensureTgSendGuardStore() as TgSendGuardStore & {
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

/** 译发确认打开时：点左侧会话列表（#column-left）关闭确认条；聊天区/输入区不关。 */
export function installTgOutboundConfirmDismissCatcher(bottomReservePx = 0): Record<string, unknown> {
  try {
    removeTgOutboundConfirmDismissCatcher();
    void bottomReservePx;
    const w = window as unknown as {
      __hxTgOcDismissPtr?: ((e: Event) => void) | null;
    };
    const onDown = (e: Event) => {
      try {
        const target = e.target as Node | null;
        if (!target) return;
        const el = target as Element;
        // 左侧会话列表（用户红框）：关闭译发确认
        const left = document.querySelector("#column-left");
        if (left && left.contains(target)) {
          hxTgConfirmBridge().dismissOutboundTranslatePreview?.();
          return;
        }
        if (typeof el.closest === "function") {
          const list = el.closest(".chatlist, .sidebar-left, .folders-tabs");
          if (list) {
            // 排除已在中间栏内的误匹配
            const center = document.querySelector("#column-center");
            if (center && center.contains(list)) return;
            hxTgConfirmBridge().dismissOutboundTranslatePreview?.();
          }
        }
      } catch {
        /* */
      }
    };
    w.__hxTgOcDismissPtr = onDown;
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("mousedown", onDown, true);
    return { ok: true, mode: "column_left", platform: "telegram" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function removeTgOutboundConfirmDismissCatcher(): Record<string, unknown> {
  try {
    const w = window as unknown as {
      __hxTgOcDismissPtr?: ((e: Event) => void) | null;
    };
    const fn = w.__hxTgOcDismissPtr;
    if (fn) {
      document.removeEventListener("pointerdown", fn, true);
      document.removeEventListener("mousedown", fn, true);
      w.__hxTgOcDismissPtr = null;
    }
    const el = document.getElementById(TG_OUTBOUND_CONFIRM_DISMISS_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
    return { ok: true, platform: "telegram" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function installTgOutboundConfirmSession(): Record<string, unknown> {
  try {
    // 左侧列表点按关闭；主题变更时重绘确认框；不监听原生输入改写确认框
    installTgOutboundConfirmDismissCatcher(0);
    installTgOutboundConfirmThemeWatch();
    removeTgOutboundComposeWatch();
    return { ok: true, platform: "telegram" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function uninstallTgOutboundConfirmSession(): Record<string, unknown> {
  try {
    removeTgOutboundComposeWatch();
    removeTgOutboundConfirmDismissCatcher();
    removeTgOutboundConfirmThemeWatch();
    return { ok: true, platform: "telegram" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 非敏感发送：仅中文弹译发确认；纯数字/符号/英文直发。返回是否已拦截。 */
function tryInterceptTgOutboundTranslatePreview(store: TgSendGuardStore, e: Event, trimmed: string): boolean {
  if (!store.outboundTranslationEnabled || !trimmed) return false;
  if (!looksLikeChineseCompose(trimmed)) {
    try {
      hxTgConfirmBridge().dismissOutboundTranslatePreview?.();
    } catch {
      /* */
    }
    return false;
  }
  try {
    e.preventDefault();
    e.stopPropagation();
    (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
  } catch {
    /* */
  }
  requestTgOutboundTranslatePreview(trimmed);
  return true;
}

function removeTgOutboundButton(): void {
  try {
    const store = ensureTgSendGuardStore();
    if (store.btnTimer) {
      clearInterval(store.btnTimer);
      store.btnTimer = null;
    }
    document.getElementById("hx-tg-outbound-translate-btn")?.remove();
  } catch {
    /* */
  }
}

function applyTgOutboundButtonBaseStyle(btn: HTMLElement): void {
  // 嵌在输入行内（相对定位），贴近桌面端工具栏样式
  btn.style.position = "relative";
  btn.style.left = "auto";
  btn.style.right = "auto";
  btn.style.top = "auto";
  btn.style.bottom = "auto";
  btn.style.transform = "none";
  btn.style.zIndex = "5";
  btn.style.boxSizing = "border-box";
  btn.style.height = "36px";
  btn.style.minHeight = "36px";
  btn.style.maxHeight = "36px";
  btn.style.width = "auto";
  btn.style.minWidth = "56px";
  btn.style.maxWidth = "96px";
  btn.style.padding = "0 10px";
  btn.style.margin = "0 6px 0 0";
  btn.style.borderRadius = "18px";
  let dark = true;
  try {
    const t = localStorage.getItem("hx_ui_theme");
    if (t === "light") dark = false;
    else if (t === "dark") dark = true;
    else {
      dark =
        document.documentElement.classList.contains("night") ||
        document.documentElement.classList.contains("dark");
    }
  } catch {
    /* ignore */
  }
  btn.style.border = dark ? "1px solid #1f8f5f" : "1px solid #16c47f";
  btn.style.background = dark ? "#10241b" : "#e8f7f1";
  btn.style.color = dark ? "#9ff0c0" : "#0ba15f";
  btn.style.font = "12px/1 system-ui,-apple-system,sans-serif";
  btn.style.fontWeight = "700";
  btn.style.whiteSpace = "nowrap";
  btn.style.overflow = "hidden";
  btn.style.textOverflow = "ellipsis";
  btn.style.cursor = "pointer";
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.justifyContent = "center";
  btn.style.alignSelf = "center";
  btn.style.boxShadow = "none";
  btn.style.pointerEvents = "auto";
  btn.style.flex = "0 0 auto";
}

function findTgOutboundButtonHost(): HTMLElement | null {
  const sendWrap =
    (document.querySelector("#column-center .chat-input .btn-send-container, .chat-input .btn-send-container") as HTMLElement | null) ||
    getTgSendButton() ||
    (document.querySelector("#column-center .chat-input .btn-send, .chat-input .btn-send") as HTMLElement | null);
  if (sendWrap?.parentElement) return sendWrap.parentElement;

  const row =
    (document.querySelector("#column-center .chat-input .rows-wrapper, .chat-input .rows-wrapper") as HTMLElement | null) ||
    (document.querySelector("#column-center .new-message-wrapper, .new-message-wrapper") as HTMLElement | null) ||
    (document.querySelector("#column-center .chat-input, .chat-input") as HTMLElement | null);
  return row;
}

function positionTgOutboundButton(btn: HTMLElement): void {
  applyTgOutboundButtonBaseStyle(btn);

  const hide = (): void => {
    btn.style.visibility = "hidden";
    btn.style.opacity = "0";
    btn.style.pointerEvents = "none";
  };

  // 建群/加人页：勿盖住 ButtonCorner（mousedown/click 目标不一致会导致建群失败）
  if (isTgGroupCreationUiOpen()) {
    hide();
    return;
  }

  const host = findTgOutboundButtonHost();
  const sendWrap =
    (document.querySelector("#column-center .chat-input .btn-send-container, .chat-input .btn-send-container") as HTMLElement | null) ||
    getTgSendButton() ||
    (document.querySelector("#column-center .chat-input .btn-send, .chat-input .btn-send") as HTMLElement | null);

  if (host && isInTgChatSendArea(host)) {
    try {
      const cs = window.getComputedStyle(host);
      if (cs.display === "block" || cs.display === "inline") {
        host.style.display = "flex";
        host.style.alignItems = "center";
      }
    } catch {
      /* */
    }
    if (btn.parentElement !== host) {
      if (sendWrap && sendWrap.parentElement === host) {
        host.insertBefore(btn, sendWrap);
      } else {
        host.appendChild(btn);
      }
    } else if (sendWrap && sendWrap.parentElement === host && btn.nextSibling !== sendWrap) {
      host.insertBefore(btn, sendWrap);
    }
    btn.style.visibility = "visible";
    btn.style.opacity = "1";
    btn.style.pointerEvents = "auto";
    return;
  }

  // 输入区未就绪：必须隐藏。禁止右下角兜底（会盖住建群箭头 ButtonCorner）
  hide();
}

function ensureTgOutboundButton(store: TgSendGuardStore): void {
  // 产品：取消「译发」按钮；改由发送手势 + 权限开关触发预览弹窗。
  if (store.btnTimer) {
    clearInterval(store.btnTimer);
    store.btnTimer = null;
  }
  removeTgOutboundButton();
}

export function installTgSendGuard(opts?: {
  placeholder?: string;
  target_lang?: string;
  source_lang?: string;
  ctx?: TgSendGuardCtx;
  policyRules?: SendGuardPolicyRule[];
}): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  const versionChanged = store.version !== TG_SEND_GUARD_VERSION;
  // 版本升级时强制换绑 handler，避免页面长期挂着旧 L3 逻辑
  if (versionChanged && store.handler) {
    for (const ev of ["input", "compositionstart", "compositionend", "keydown", "keyup", "click", "pointerdown", "mousedown"]) {
      try {
        window.removeEventListener(ev, store.handler, true);
      } catch {
        /* */
      }
    }
    store.handler = null;
  }
  store.version = TG_SEND_GUARD_VERSION;
  store.enabled = true;
  store.placeholder = opts?.placeholder || SEND_GUARD_PLACEHOLDER;
  if (opts?.target_lang) store.targetLang = opts.target_lang;
  if (opts?.source_lang) store.sourceLang = opts.source_lang;
  if (opts?.ctx) store.ctx = { ...store.ctx, ...opts.ctx };
  if (opts && Array.isArray(opts.policyRules)) {
    store.policyRules = opts.policyRules.map(sendGuardPolicyToDlp).slice(0, 200);
  }
  if (!store.handler) {
    store.handler = (e) => handleTgSendAttempt(e);
    for (const ev of ["input", "compositionstart", "compositionend", "keydown", "keyup", "click", "pointerdown", "mousedown"]) {
      window.addEventListener(ev, store.handler, true);
    }
  }
  ensureTgOutboundButton(store);
  const btn = document.getElementById("hx-tg-outbound-translate-btn");
  return {
    ok: true,
    enabled: true,
    version: store.version,
    platform: "telegram",
    button_mounted: !!btn,
    has_compose: !!getTgComposeEl(),
    policy_rule_count: store.policyRules.length,
    has_bridge: !!(window as unknown as { hxTgBridge?: { requestOutboundTranslate?: () => void } }).hxTgBridge
      ?.requestOutboundTranslate
  };
}

export function installTgSendGuardPolicyRules(rules: SendGuardPolicyRule[]): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  store.policyRules = Array.isArray(rules) ? rules.map(sendGuardPolicyToDlp).slice(0, 200) : [];
  return { ok: true, policy_rule_count: store.policyRules.length, platform: "telegram", version: store.version };
}

export function uninstallTgSendGuard(): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  store.enabled = false;
  if (store.handler) {
    for (const ev of ["input", "compositionstart", "compositionend", "keydown", "keyup", "click", "pointerdown", "mousedown"]) {
      window.removeEventListener(ev, store.handler, true);
    }
    store.handler = null;
  }
  if (store.btnTimer) {
    clearInterval(store.btnTimer);
    store.btnTimer = null;
  }
  removeTgOutboundButton();
  return { ok: true, enabled: false };
}

export function configureTgOutbound(opts?: {
  enabled?: boolean;
  target_lang?: string;
  source_lang?: string;
}): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  store.outboundTranslationEnabled = opts?.enabled === true;
  if (opts?.target_lang) store.targetLang = opts.target_lang;
  if (opts?.source_lang) store.sourceLang = opts.source_lang;
  ensureTgOutboundButton(store);
  return {
    ok: true,
    enabled: !!store.outboundTranslationEnabled,
    target_lang: store.targetLang,
    source_lang: store.sourceLang
  };
}

export function readTgCompose(): { ok: boolean; text?: string; error?: string } {
  const text = readTgComposeText();
  if (!getTgComposeEl()) return { ok: false, error: "no_compose", text: "" };
  return { ok: true, text };
}

/**
 * TTS 合成前：用译文跑 TG Send Guard 策略。
 * L1/L2 拦截；L3 报警放行；内置敏感类型拦截。最近10 由主进程另检。
 */
export function evaluateTgTtsOutboundText(text: string): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  const trimmed = String(text || "").trim();
  const base = {
    ok: true,
    blocked: false,
    locked: false,
    alerted: false,
    reason: "ok",
    platform: "telegram",
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
  if (!trimmed) return { ...base, reason: "empty_text" };
  if (!store.enabled) return { ...base, reason: "send_guard_disabled" };

  let builtinHit = false;
  let builtinTypes: string[] = [];
  let messageHash = hashStr("tg-tts|" + trimmed);
  try {
    const det = detectOutboundSensitiveTypes(trimmed);
    builtinHit = !!det.anyHit;
    if (builtinHit) {
      builtinTypes = (det.hits || []).map((h: { type: string }) => h.type);
      messageHash = det.attempted_message_hash || messageHash;
    }
  } catch {
    /* */
  }

  const policy = evaluateTgOutgoingPolicies(trimmed, store);

  if (policy.matched && policy.action === "alert_only" && !builtinHit) {
    recordTgSendGuardEvent(
      store,
      buildTgSendGuardEvent(
        store,
        {
          action_type: "DLP_LEVEL_3_ALERT_ONLY",
          reason_code: "tts_policy_alert_only",
          severity: "medium",
          policy_rule_ids: policy.matched_policy_ids,
          policy_levels: policy.levels.length ? policy.levels : ["LEVEL_3_ALERT_ONLY"],
          policy_action: "alert_only",
          policy_counts: policy.counts,
          sensitive_types: policy.sensitive_types.length ? policy.sensitive_types : ["KEYWORD"],
          risk_hash: policy.risk_hash,
          attempted_message_hash: messageHash
        },
        trimmed
      ),
      false
    );
    notifyTgSendGuardEventsPending();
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
    recordTgSendGuardEvent(
      store,
      buildTgSendGuardEvent(
        store,
        {
          action_type: "DLP_LEVEL_1_CHAT_LOCKED",
          reason_code: "tts_policy_level1_lock",
          severity: "critical",
          policy_rule_ids: policy.matched_policy_ids,
          policy_levels: policy.levels,
          policy_action: "lock_chat",
          policy_counts: policy.counts,
          sensitive_types: policy.sensitive_types.length ? policy.sensitive_types : builtinTypes,
          risk_hash: policy.risk_hash,
          attempted_message_hash: messageHash
        },
        trimmed
      ),
      false
    );
    notifyTgSendGuardEventsPending();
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
    recordTgSendGuardEvent(
      store,
      buildTgSendGuardEvent(
        store,
        {
          action_type: builtinHit && !policy.matched ? "SEND_GUARD_BLOCKED_NO_SEND" : "DLP_LEVEL_2_REPLACED_AND_SENT",
          reason_code: builtinHit && !policy.matched ? "tts_builtin_sensitive_blocked" : "tts_policy_blocked",
          severity: "high",
          policy_rule_ids: policy.matched_policy_ids,
          policy_levels: policy.levels,
          policy_action: policy.action,
          policy_counts: policy.counts,
          sensitive_types: policy.sensitive_types.length ? policy.sensitive_types : builtinTypes,
          risk_hash: policy.risk_hash || hashStr("tg-tts-builtin|" + builtinTypes.join(",")),
          attempted_message_hash: messageHash
        },
        trimmed
      ),
      false
    );
    notifyTgSendGuardEventsPending();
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

export function sendTgTranslatedText(translatedText: string): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  const trimmed = String(translatedText || "").trim();
  if (!trimmed) return { ok: false, error: "empty_text" };

  const policy = evaluateTgOutgoingPolicies(trimmed, store);
  let safeText = trimmed;
  if (policy.matched && (policy.action === "lock_chat" || policy.action === "replace_with_placeholder")) {
    const placeholder = policy.placeholder || store.placeholder || SEND_GUARD_PLACEHOLDER;
    if (policy.action === "lock_chat") {
      return { ok: false, error: "policy_level1_lock", reason_code: policy.reason_code };
    }
    if (keywordOnlyPolicyReplace(policy)) {
      const masked = replaceMatchedKeywordsWithMask(trimmed, policy.matched_keywords, placeholder);
      safeText = masked && masked !== trimmed ? masked : placeholder;
    } else {
      safeText = placeholder;
    }
    recordTgSendGuardEvent(
      store,
      buildTgSendGuardEvent(store, {
        action_type: "DLP_LEVEL_2_REPLACED_AND_SENT",
        reason_code: "translated_text_policy_replaced",
        severity: "high",
        policy_rule_ids: policy.matched_policy_ids,
        policy_levels: policy.levels,
        policy_action: policy.action,
        policy_counts: policy.counts,
        sensitive_types: policy.sensitive_types,
        risk_hash: policy.risk_hash,
        attempted_message_hash: hashStr("tg-msg|" + trimmed)
      }, trimmed)
    );
    notifyTgSendGuardEventsPending();
  } else if (policy.matched && policy.action === "alert_only") {
    recordTgLevel3Alert(store, policy, trimmed, {
      reason_code: "translated_text_policy_alert",
      dedup: false
    });
  }

  let det: { anyHit: boolean };
  try {
    det = detectOutboundSensitiveTypes(safeText);
  } catch {
    det = { anyHit: false };
  }
  if (det.anyHit) {
    const placeholder = store.placeholder || SEND_GUARD_PLACEHOLDER;
    safeText = placeholder;
  }
  store.safeSendHash = hashStr(safeText);
  if (!writeTgComposeText(safeText)) return { ok: false, error: "replace_failed" };
  const btn = getTgSendButton();
  if (!btn) {
    showTgGuardToast("译文已写入输入框，请手动点击发送");
    return { ok: true, replaced: true, send_clicked: false, manual_send_required: true };
  }
  try {
    btn.click();
    return { ok: true, replaced: true, send_clicked: true };
  } catch {
    showTgGuardToast("译文已写入输入框，请手动点击发送");
    return { ok: true, replaced: true, send_clicked: false, manual_send_required: true };
  }
}

export function getTgSendGuardStatus(): Record<string, unknown> {
  const s = ensureTgSendGuardStore();
  return {
    enabled: s.enabled,
    version: s.version,
    blocked_count: s.blockedCount,
    target_lang: s.targetLang,
    platform: "telegram",
    outbound_translation_enabled: !!s.outboundTranslationEnabled,
    button_mounted: false,
    policy_rule_count: (s.policyRules || []).length,
    pending_alert_count: s.pendingAlertCount || 0,
    buffered_event_count: s.events ? s.events.length : 0,
    backend_alert_status: (s.pendingAlertCount || 0) > 0 ? "pending" : "synced"
  };
}

function buildTgSendGuardDefs(): string {
  return [
    "var TG_SEND_GUARD_VERSION=" + JSON.stringify(TG_SEND_GUARD_VERSION) + ";",
    "var SEND_GUARD_PLACEHOLDER=" + JSON.stringify(SEND_GUARD_PLACEHOLDER) + ";",
    "var TG_COMPOSE_SELS=" + JSON.stringify(TG_COMPOSE_SELS) + ";",
    "var TG_SEND_SELS=" + JSON.stringify(TG_SEND_SELS) + ";",
    buildRedactTextInjectionSource(),
    "var hashStr=" + hashStr.toString() + ";",
    "var detectOutboundSensitiveTypes=" + detectOutboundSensitiveTypes.toString() + ";",
    "var looksLikeEnglishCompose=" + looksLikeEnglishCompose.toString() + ";", // local fn — never import
    "var looksLikeChineseCompose=" + looksLikeChineseCompose.toString() + ";",
    "var isOutboundSendEnterKey=" + isOutboundSendEnterKey.toString() + ";",
    "var requestTgOutboundTranslatePreview=" + requestTgOutboundTranslatePreview.toString() + ";",
    "var installTgOutboundConfirmDismissCatcher=" + installTgOutboundConfirmDismissCatcher.toString() + ";",
    "var removeTgOutboundConfirmDismissCatcher=" + removeTgOutboundConfirmDismissCatcher.toString() + ";",
    "var hxTgConfirmBridge=" + hxTgConfirmBridge.toString() + ";",
    "var installTgOutboundConfirmThemeWatch=" + installTgOutboundConfirmThemeWatch.toString() + ";",
    "var removeTgOutboundConfirmThemeWatch=" + removeTgOutboundConfirmThemeWatch.toString() + ";",
    "var installTgOutboundComposeWatch=" + installTgOutboundComposeWatch.toString() + ";",
    "var removeTgOutboundComposeWatch=" + removeTgOutboundComposeWatch.toString() + ";",
    "var installTgOutboundConfirmSession=" + installTgOutboundConfirmSession.toString() + ";",
    "var uninstallTgOutboundConfirmSession=" + uninstallTgOutboundConfirmSession.toString() + ";",
    "var tryInterceptTgOutboundTranslatePreview=" + tryInterceptTgOutboundTranslatePreview.toString() + ";",
    "var ensureTgSendGuardStore=" + ensureTgSendGuardStore.toString() + ";",
    "var sendGuardPolicyToDlp=" + sendGuardPolicyToDlp.toString() + ";",
    "var recordTgSendGuardEvent=" + recordTgSendGuardEvent.toString() + ";",
    "var notifyTgSendGuardEventsPending=" + notifyTgSendGuardEventsPending.toString() + ";",
    "var drainTgSendGuardEvents=" + drainTgSendGuardEvents.toString() + ";",
    "var buildTgSendGuardEvent=" + buildTgSendGuardEvent.toString() + ";",
    "var evaluateTgOutgoingPolicies=" + evaluateTgOutgoingPolicies.toString() + ";",
    "var tryTgRecentWindowAtSend=" + tryTgRecentWindowAtSend.toString() + ";",
    "var firstEl=" + firstEl.toString() + ";",
    "var getTgComposeEl=" + getTgComposeEl.toString() + ";",
    "var getTgSendButton=" + getTgSendButton.toString() + ";",
    "var isTgGroupCreationUiOpen=" + isTgGroupCreationUiOpen.toString() + ";",
    "var isInTgChatSendArea=" + isInTgChatSendArea.toString() + ";",
    "var readTgComposeText=" + readTgComposeText.toString() + ";",
    "var writeTgComposeText=" + writeTgComposeText.toString() + ";",
    "var isSendGesture=" + isSendGesture.toString() + ";",
    "var escapeRegExpLiteral=" + escapeRegExpLiteral.toString() + ";",
    "var replaceMatchedKeywordsWithMask=" + replaceMatchedKeywordsWithMask.toString() + ";",
    "var keywordOnlyPolicyReplace=" + keywordOnlyPolicyReplace.toString() + ";",
    "var requestTgNativeReplaceAndSend=" + requestTgNativeReplaceAndSend.toString() + ";",
    "var scheduleTgSafeSend=" + scheduleTgSafeSend.toString() + ";",
    "var showTgGuardToast=" + showTgGuardToast.toString() + ";",
    "var recordTgLevel3Alert=" + recordTgLevel3Alert.toString() + ";",
    "var handleTgComposeInputAlert=" + handleTgComposeInputAlert.toString() + ";",
    "var handleTgSendAttempt=" + handleTgSendAttempt.toString() + ";",
    "var removeTgOutboundButton=" + removeTgOutboundButton.toString() + ";",
    "var applyTgOutboundButtonBaseStyle=" + applyTgOutboundButtonBaseStyle.toString() + ";",
    "var findTgOutboundButtonHost=" + findTgOutboundButtonHost.toString() + ";",
    "var positionTgOutboundButton=" + positionTgOutboundButton.toString() + ";",
    "var ensureTgOutboundButton=" + ensureTgOutboundButton.toString() + ";",
    "var installTgSendGuard=" + installTgSendGuard.toString() + ";",
    "var installTgSendGuardPolicyRules=" + installTgSendGuardPolicyRules.toString() + ";",
    "var uninstallTgSendGuard=" + uninstallTgSendGuard.toString() + ";",
    "var configureTgOutbound=" + configureTgOutbound.toString() + ";",
    "var readTgCompose=" + readTgCompose.toString() + ";",
    "var evaluateTgTtsOutboundText=" + evaluateTgTtsOutboundText.toString() + ";",
    "var sendTgTranslatedText=" + sendTgTranslatedText.toString() + ";",
    "var getTgSendGuardStatus=" + getTgSendGuardStatus.toString() + ";",
    "var exports={TG_SEND_GUARD_VERSION:TG_SEND_GUARD_VERSION};",
    "var redaction_js_1={redactText:redactText};",
    "var wa_visible_redaction_js_1={hashStr:hashStr};",
    "var wa_send_guard_js_1={SEND_GUARD_PLACEHOLDER:SEND_GUARD_PLACEHOLDER,detectOutboundSensitiveTypes:detectOutboundSensitiveTypes};",
    "var tg_adapter_js_1={TG_COMPOSE_SELS:TG_COMPOSE_SELS,TG_SEND_SELS:TG_SEND_SELS};"
  ].join("\n");
}

export function buildTgSendGuardEnableInjection(opts?: {
  placeholder?: string;
  target_lang?: string;
  source_lang?: string;
  ctx?: TgSendGuardCtx;
  policyRules?: SendGuardPolicyRule[];
}): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn installTgSendGuard(" + JSON.stringify(opts || {}) + ");})()";
}

export function buildTgSendGuardDisableInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn uninstallTgSendGuard();})()";
}

export function buildTgOutboundConfigInjection(opts: {
  enabled?: boolean;
  target_lang?: string;
  source_lang?: string;
}): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn configureTgOutbound(" + JSON.stringify(opts) + ");})()";
}

export function buildTgReadComposeInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn readTgCompose();})()";
}

export function buildTgTtsOutboundPreflightInjection(text: string): string {
  return (
    "(function(){" +
    buildTgSendGuardDefs() +
    "\nreturn evaluateTgTtsOutboundText(" +
    JSON.stringify(String(text || "")) +
    ");})()"
  );
}

export function buildTgSendTranslatedTextInjection(text: string): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn sendTgTranslatedText(" + JSON.stringify(text) + ");})()";
}

export function buildTgSendGuardStatusInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn getTgSendGuardStatus();})()";
}

export function buildTgSendGuardDrainInjection(): string {
  // 直接读页面 store，避免每次 drain 重注入整份 Send Guard（体积大、易失败、也易与旧 handler 搅在一起）
  return (
    "(function(){try{var s=window.__hxTgSendGuard;if(!s||!Array.isArray(s.events))return[];" +
    "var out=s.events.slice();s.events=[];s.pendingAlertCount=0;return out;}" +
    "catch(e){return{error:String(e)};}})()"
  );
}

export function buildTgSendGuardPolicyInstallInjection(rules: SendGuardPolicyRule[]): string {
  return (
    "(function(){" +
    buildTgSendGuardDefs() +
    "\nreturn installTgSendGuardPolicyRules(" +
    JSON.stringify(rules || []) +
    ");})()"
  );
}

export function buildTgOutboundConfirmDismissInstallInjection(bottomReservePx = 0): string {
  return (
    "(function(){" +
    buildTgSendGuardDefs() +
    "\nreturn installTgOutboundConfirmDismissCatcher(" +
    JSON.stringify(Math.max(0, Math.round(bottomReservePx || 0))) +
    ");})()"
  );
}

export function buildTgOutboundConfirmDismissRemoveInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn removeTgOutboundConfirmDismissCatcher();})()";
}

export function buildTgOutboundConfirmSessionInstallInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn installTgOutboundConfirmSession();})()";
}

export function buildTgOutboundConfirmSessionUninstallInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn uninstallTgOutboundConfirmSession();})()";
}
