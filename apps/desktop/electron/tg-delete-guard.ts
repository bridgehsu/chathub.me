/**
 * Telegram Delete Guard（对齐 WA 状态机）
 *
 * 1) pointerdown 锁定气泡 → pending
 * 2) 多选底栏垃圾桶 / 菜单 Delete → 只快照，放行确认框
 * 3) MutationObserver 挂确认 Dialog
 * 4) 仅最终 DELETE（非 CANCEL）用缓存做 /\d/；命中则 prevent* + 弹窗 + L3
 */

import {
  CHAT_OP_DENIED_POPUP_TEXT,
  CLEAR_CHAT_REASON,
  CLEAR_CHAT_RULE_ID,
  DELETE_CHAT_REASON,
  DELETE_CHAT_RULE_ID,
  DELETE_GUARD_POPUP_TEXT,
  DELETE_GUARD_REASON,
  DELETE_GUARD_RULE_ID,
  LEAVE_GROUP_REASON,
  LEAVE_GROUP_RULE_ID,
  joinDeleteGuardTriggerTexts,
  textHasDigit
} from "./wa-delete-guard.js";
import { localizeInjectionSource } from "./ui-locale.js";

export const TG_DELETE_GUARD_VERSION = "tg-delete-guard-1.7.8";
/** 诊断红标：正式 digit-only 关闭 */
export const TG_SHOW_INJECT_BADGE = false;
/** 诊断硬拦：正式仅拦含数字 */
export const TG_HARD_BLOCK_ALL_FINAL_DELETE = false;
export const TG_PENDING_EXPIRE_MS = 30_000;

export type TgDeleteGuardCtx = {
  user_id?: string;
  role?: string;
  tenant_id?: string;
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
  delete_unrestricted?: boolean;
};

export type TgPendingDeleteMessage = {
  messageId: string;
  text: string;
  capturedAt: number;
};

export type TgDeleteGuardEvent = {
  platform: "telegram";
  source: "desktop_delete_guard";
  user_id: string;
  role: string;
  tenant_id: string;
  account_env_id: string;
  conversation_fingerprint_hash: string;
  action_type: "DELETE_GUARD_BLOCKED" | "DELETE_GUARD_LEAVE_GROUP";
  policy_action: "block_delete" | "block_delete_chat" | "block_clear_chat" | "alert_only";
  policy_rule_ids: string[];
  policy_levels: string[];
  severity: "medium";
  reason_code: string;
  sensitive_types: string[];
  sensitive_counts: Record<string, number>;
  attempted_message_hash: string;
  risk_hash: string;
  trigger_text?: string;
  no_chat_text_logged: boolean;
  no_sensitive_value_logged: boolean;
  timestamp: string;
};

type TgPendingChatTarget = { name: string; capturedAt: number };

type TgDeleteGuardStore = {
  version: string;
  enabled: boolean;
  ctx: TgDeleteGuardCtx;
  events: TgDeleteGuardEvent[];
  pendingAlertCount: number;
  bodyById: Record<string, string>;
  pendingDeleteMessage: TgPendingDeleteMessage | null;
  pendingCandidates: TgPendingDeleteMessage[];
  pendingCandidatesAt: number;
  pendingChatTarget: TgPendingChatTarget | null;
  lastAlertAtByKey: Record<string, number>;
  blockedCount: number;
  missPendingCount: number;
  lastChatName: string;
  handler: ((ev: Event) => void) | null;
  dialogHandler: ((ev: Event) => void) | null;
  dialogEl: HTMLElement | null;
  blockOverlayEl: HTMLElement | null;
  dialogMo: MutationObserver | null;
  hookedDialogs: WeakSet<Element>;
};

function hashStr(input: string): string {
  let h = 5381;
  const s = String(input || "");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}

function ensureTgStore(): TgDeleteGuardStore {
  const w = window as unknown as { __hxTgDeleteGuard?: TgDeleteGuardStore };
  if (!w.__hxTgDeleteGuard) {
    w.__hxTgDeleteGuard = {
      version: TG_DELETE_GUARD_VERSION,
      enabled: false,
      ctx: {},
      events: [],
      pendingAlertCount: 0,
      bodyById: {},
      pendingDeleteMessage: null,
      pendingCandidates: [],
      pendingCandidatesAt: 0,
      pendingChatTarget: null,
      lastAlertAtByKey: {},
      blockedCount: 0,
      missPendingCount: 0,
      lastChatName: "",
      handler: null,
      dialogHandler: null,
      dialogEl: null,
      blockOverlayEl: null,
      dialogMo: null,
      hookedDialogs: new WeakSet()
    };
  }
  const store = w.__hxTgDeleteGuard;
  if (!store.pendingCandidates) store.pendingCandidates = [];
  if (!store.hookedDialogs) store.hookedDialogs = new WeakSet();
  if (typeof store.missPendingCount !== "number") store.missPendingCount = 0;
  if (store.pendingChatTarget === undefined) (store as TgDeleteGuardStore).pendingChatTarget = null;
  if (typeof store.lastChatName !== "string") store.lastChatName = "";
  return store;
}

function findTgBubble(el: Element | null): HTMLElement | null {
  if (!el || !(el instanceof Element)) return null;
  const bubble = el.closest(".bubble") as HTMLElement | null;
  if (!bubble) return null;
  if (!bubble.closest(".bubbles, #column-center, .chat, .bubbles-inner")) return null;
  return bubble;
}

function readTgBubbleOriginalText(bubble: Element): string {
  try {
    const working = bubble.cloneNode(true) as HTMLElement;
    working
      .querySelectorAll(
        [
          "[data-hx-ui]",
          "[data-hx-tg-translation]",
          "[data-hx-tg-translation-text]",
          "[data-hx-tg-retranslate-button]",
          "[data-hx-tg-original-expand-button]",
          "[data-hx-tg-original-collapse-button]",
          ".time",
          ".message-time",
          ".reply-markup",
          ".reactions",
          ".bubble-beside-button",
          ".stacked-reactions"
        ].join(",")
      )
      .forEach((n) => n.remove());
    const textEl =
      (working.querySelector(".text-content, .message .text-content, .translatable-message") as HTMLElement | null) ||
      null;
    if (textEl) {
      return ((textEl.innerText || textEl.textContent || "") as string).replace(/\u200b/g, "").trim();
    }
    return ((working.innerText || working.textContent || "") as string).replace(/\u200b/g, "").trim();
  } catch {
    return "";
  }
}

function tgMessageId(bubble: HTMLElement): string {
  return (
    bubble.getAttribute("data-mid") ||
    bubble.getAttribute("data-hx-tg-msg-id") ||
    bubble.getAttribute("data-peer-id") ||
    ""
  );
}

function extractTgPending(bubble: HTMLElement): TgPendingDeleteMessage | null {
  const store = ensureTgStore();
  const messageId = tgMessageId(bubble);
  let text = readTgBubbleOriginalText(bubble).trim();
  if (!text && messageId) text = (store.bodyById[messageId] || "").trim();
  if (messageId && text) store.bodyById[messageId] = text;
  if (!text && !messageId) return null;
  const keys = Object.keys(store.bodyById);
  if (keys.length > 400) {
    keys.slice(0, keys.length - 300).forEach((k) => {
      delete store.bodyById[k];
    });
  }
  return { messageId, text, capturedAt: Date.now() };
}

function rememberTgTarget(bubble: HTMLElement | null): void {
  if (!bubble) return;
  const info = extractTgPending(bubble);
  if (!info) return;
  ensureTgStore().pendingDeleteMessage = info;
}

function clearTgPending(): void {
  const store = ensureTgStore();
  store.pendingDeleteMessage = null;
  store.pendingCandidates = [];
  store.pendingCandidatesAt = 0;
}

function isTgBubbleSelected(bubble: HTMLElement): boolean {
  try {
    if (bubble.classList.contains("selected") || bubble.classList.contains("is-selected")) return true;
    if (bubble.classList.contains("is-in-selection")) return true;
    if (bubble.getAttribute("aria-selected") === "true") return true;
    if (bubble.querySelector(
      'input[type="checkbox"]:checked, [aria-checked="true"], .bubble-checkbox-active, .is-checked, .checkbox-field-input:checked'
    )) {
      return true;
    }
    // 勾选圈常在气泡外侧兄弟
    let node: HTMLElement | null = bubble.parentElement;
    for (let depth = 0; depth < 4 && node; depth++) {
      if (node.classList.contains("bubbles") || node.id === "column-center") break;
      if (
        node.querySelector(
          ':scope > .is-checked, :scope > [aria-checked="true"], :scope > .bubble-checkbox-active, :scope > .checkbox-field.checked'
        )
      ) {
        const msgs = node.querySelectorAll(".bubble");
        if (msgs.length <= 1) return true;
      }
      node = node.parentElement;
    }
  } catch {
    /* */
  }
  return false;
}

function collectSelectedTgPending(store: TgDeleteGuardStore): TgPendingDeleteMessage[] {
  const out: TgPendingDeleteMessage[] = [];
  const seen: Record<string, boolean> = {};
  const push = (info: TgPendingDeleteMessage | null) => {
    if (!info || !info.text) return;
    const key = info.messageId || info.text;
    if (!key || seen[key]) return;
    seen[key] = true;
    out.push(info);
  };
  try {
    const bubbles = Array.from(
      document.querySelectorAll(".bubbles .bubble, .chat .bubble, .bubbles-inner .bubble")
    ) as HTMLElement[];
    for (const bubble of bubbles) {
      if (!isTgBubbleSelected(bubble)) continue;
      push(extractTgPending(bubble));
    }
  } catch {
    /* */
  }
  if (!out.length && store.pendingDeleteMessage && store.pendingDeleteMessage.text) {
    if (Date.now() - store.pendingDeleteMessage.capturedAt <= TG_PENDING_EXPIRE_MS) {
      push(store.pendingDeleteMessage);
    }
  }
  return out;
}

export function snapshotTgPendingCandidates(): TgPendingDeleteMessage[] {
  const store = ensureTgStore();
  const list = collectSelectedTgPending(store);
  store.pendingCandidates = list.slice();
  store.pendingCandidatesAt = Date.now();
  if (list.length === 1) store.pendingDeleteMessage = list[0];
  return list;
}

export function getTgPendingDeleteMessages(): TgPendingDeleteMessage[] {
  const store = ensureTgStore();
  const now = Date.now();
  if (store.pendingCandidates && store.pendingCandidates.length) {
    if (now - (store.pendingCandidatesAt || 0) <= TG_PENDING_EXPIRE_MS) {
      return store.pendingCandidates.slice();
    }
  }
  if (store.pendingDeleteMessage) {
    if (now - store.pendingDeleteMessage.capturedAt <= TG_PENDING_EXPIRE_MS) {
      return [store.pendingDeleteMessage];
    }
    store.pendingDeleteMessage = null;
  }
  return [];
}

/** 兼容旧 API */
export function collectTgDeleteCandidateTexts(): { id: string; text: string }[] {
  return getTgPendingDeleteMessages().map((m) => ({ id: m.messageId, text: m.text }));
}

function controlLabel(el: Element): string {
  const aria = (el.getAttribute("aria-label") || "").trim();
  const title = (el.getAttribute("title") || "").trim();
  const text = (((el as HTMLElement).innerText || el.textContent || "") as string).replace(/\s+/g, " ").trim();
  return aria || title || text.slice(0, 160);
}

function closestTgControl(target: EventTarget | null): Element | null {
  if (!target || !(target instanceof Element)) return null;
  return (
    (target.closest(
      "button,.btn-menu-item,.btn-primary,.btn-color-danger,[role='menuitem'],.menu-item,.Button,.btn-menu-item-text,.btn-circle,.btn-icon"
    ) as Element | null) || target
  );
}

function isCancelLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/^(取消|cancel)$/i.test(text)) return true;
  if (/取消|cancel/i.test(text) && !/删除|delete/i.test(text)) return true;
  return false;
}

function isCancelControl(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  const host = closestTgControl(target) || target;
  return isCancelLabel(controlLabel(host));
}

/**
 * 最终确认按钮文案。
 * 注意：右键菜单的 "Delete" 是入口，不能当最终确认（否则确认框都出不来）。
 * TG Web 确认框常用全大写 DELETE。
 */
export function isTgFinalDeleteConfirmLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text || isCancelLabel(text)) return false;
  // TG 确认框常用全大写 DELETE；菜单入口是 "Delete"，不能当最终确认
  if (/^DELETE$/.test(text)) return true;
  if (/^删除$/.test(text)) return true;
  if (/delete\s+for\s+(me|everyone)/i.test(text)) return true;
  if (/从我这[里儿端边]删除|从我这一端删除|给所有人删除|对所有人删除|为我删除|为所有人删除/.test(text)) {
    return true;
  }
  return false;
}

function isTgDeleteEntryLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text || isCancelLabel(text)) return false;
  if (isTgDeleteChatLabel(text) || isTgClearHistoryLabel(text)) return false;
  if (isTgFinalDeleteConfirmLabel(text)) return false;
  if (isTgLeaveGroupConfirmLabel(text) || isTgAmbiguousLeaveConfirmLabel(text)) return false;
  // 菜单/入口：Delete / Delete message / 删除…
  if (/^delete(\s+message)?$/i.test(text)) return true;
  if (/删除消息|撤回/.test(text)) return true;
  if (/删除/.test(text)) return true;
  return false;
}

/** TG 会话列表：删除这个聊天（不含退群框内的「删除对话」——那是退群确认） */
export function isTgDeleteChatLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/删除这个聊天|删除此聊天|删除聊天/.test(text)) return true;
  if (/^delete\s+this\s+chat$/i.test(text) || /delete\s+this\s+chat/i.test(text)) return true;
  if (/^delete\s+chat$/i.test(text)) return true;
  return false;
}

/** TG：Clear history / 清空历史（菜单入口或确认钮 CLEAR HISTORY） */
export function isTgClearHistoryLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/^clear\s+history$/i.test(text)) return true;
  if (/清空历史|清空聊天记录|清除历史记录|清除历史/.test(text)) return true;
  if (/clear\s+history/i.test(text) && text.length < 48) return true;
  return false;
}

/** Leave group / 退出群组确认框文案 */
export function isTgLeaveGroupDialogText(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/leave\s+group/i.test(text)) return true;
  if (/delete\s+and\s+leave/i.test(text)) return true;
  if (/退出群组|离开群组|退出群聊|离开群聊/.test(text)) return true;
  if (/删除并退出|退出并删除/.test(text)) return true;
  if (/确定要删除并退出/.test(text)) return true;
  return false;
}

export function isTgLeaveGroupDialog(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const text = String((el.innerText || el.textContent || "") as string).slice(0, 480);
  if (!text) return false;
  return isTgLeaveGroupDialogText(text);
}

/** 明确的退群确认按钮（不含与「删会话」同文案的 DELETE CHAT / 删除对话） */
export function isTgLeaveGroupConfirmLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text || isCancelLabel(text)) return false;
  if (/^LEAVE(\s+CHAT|\s+GROUP)?$/i.test(text)) return true;
  if (/^DELETE\s+AND\s+LEAVE$/i.test(text)) return true;
  if (/^退出(群组|群聊)?$/.test(text)) return true;
  if (/^离开(群组|群聊)?$/.test(text)) return true;
  if (/删除并退出|退出并删除/.test(text)) return true;
  return false;
}

/**
 * 退群确认框里与「删会话」同文案的确认钮：
 * 英文 DELETE CHAT / 中文「删除对话」「删除聊天」——必须配合 Leave 对话框上下文。
 */
export function isTgAmbiguousLeaveConfirmLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text || isCancelLabel(text)) return false;
  if (/^DELETE\s+CHAT$/i.test(text)) return true;
  if (/^删除对话$/.test(text)) return true;
  if (/^删除聊天$/.test(text)) return true;
  return false;
}

function findTgLeaveGroupDialogFrom(target: Element | null): HTMLElement | null {
  if (!target) return null;
  let el: Element | null = target;
  for (let i = 0; i < 16 && el; i++) {
    if (el instanceof HTMLElement && isTgLeaveGroupDialog(el)) return el;
    el = el.parentElement;
  }
  try {
    const nodes = Array.from(
      document.querySelectorAll(
        ".popup, .popup-confirm, .modal, .dialogue-popup, .popup-container, .popup-header, [class*='popup'], [class*='modal']"
      )
    ) as HTMLElement[];
    for (const node of nodes) {
      if (isTgLeaveGroupDialog(node)) return node;
    }
    // 兜底：短文案节点含「退出群组 / delete and leave」
    const loose = Array.from(document.querySelectorAll("div")).filter((node) => {
      if (node.childElementCount > 24) return false;
      const t = String((node as HTMLElement).innerText || node.textContent || "");
      return t.length > 8 && t.length < 360 && isTgLeaveGroupDialogText(t);
    }) as HTMLElement[];
    for (const node of loose) {
      if (isTgLeaveGroupDialog(node)) return node;
    }
  } catch {
    /* */
  }
  return null;
}

function isTgDeleteUnrestricted(store?: TgDeleteGuardStore): boolean {
  const s = store || ensureTgStore();
  return s.ctx?.delete_unrestricted === true;
}

/** 多选底栏红色垃圾桶 */
export function isTgTrashToolbarControl(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (target.closest("[data-hx-delete-guard-dialog]")) return false;
  const host = closestTgControl(target);
  if (!host) return false;
  const label = controlLabel(host);
  if (isTgFinalDeleteConfirmLabel(label)) return false;
  try {
    if (host.querySelector(".tgico-delete, .tgico-trash, .icon-delete, .icon-trash")) return true;
    if (/tgico-delete|icon-delete|trash/i.test(host.className || "")) return true;
    // 选择栏：含 “N message(s)” 的底栏里的危险按钮
    const bar = host.closest(".selection-wrapper, .chat-selection, .bubbles-selection, footer, .btn-corner");
    if (bar) {
      const barText = ((bar as HTMLElement).innerText || "").slice(0, 80);
      if (/\d+\s*message|已选|selected/i.test(barText)) {
        if (host.classList.contains("btn-color-danger") || host.classList.contains("danger")) return true;
        if (host.querySelector("svg, .tgico-delete, .tgico-trash")) return true;
      }
    }
    if (/delete|trash|删除/i.test(label) && host.querySelector("svg, .tgico-delete, .tgico-trash")) return true;
  } catch {
    /* */
  }
  return false;
}

export function isTgDeleteControl(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (target.closest("[data-hx-delete-guard-dialog]")) return false;
  if (isTgTrashToolbarControl(target)) return true;
  const host = closestTgControl(target);
  if (!host) return false;
  const label = controlLabel(host);
  return isTgFinalDeleteConfirmLabel(label) || isTgDeleteEntryLabel(label);
}

function isTgDeleteConfirmDialog(el: HTMLElement): boolean {
  const text = String((el.innerText || el.textContent || "") as string).slice(0, 280);
  if (!text) return false;
  if (/delete\s+message/i.test(text)) return true;
  if (/do you want to delete/i.test(text)) return true;
  if (/are you sure you want to delete/i.test(text)) return true;
  if (/是否删除|要删除消息|删除消息|删除这条消息/.test(text)) return true;
  if (/\bDELETE\b/i.test(text) && /CANCEL/i.test(text)) return true;
  return false;
}

/** 确认框内短文案 DELETE，避免父级吞文案 */
function findTgFinalDeleteControl(target: EventTarget | null): Element | null {
  if (!target || !(target instanceof Element)) return null;
  if (isCancelControl(target)) return null;
  const inDlg = isTgTargetInDeleteConfirmDialog(target);
  let node: Element | null = target;
  for (let i = 0; i < 10 && node; i++) {
    if (node instanceof HTMLElement && isTgDeleteConfirmDialog(node)) break;
    if (node.hasAttribute("data-hx-delete-guard-dialog")) break;
    const tag = (node as HTMLElement).tagName || "";
    const role = (node.getAttribute("role") || "").toLowerCase();
    const looksBtn =
      tag === "BUTTON" ||
      role === "button" ||
      /\bbtn\b|Button|btn-color-danger|btn-primary/i.test(node.className || "");
    if (looksBtn) {
      const label = controlLabel(node);
      const own = (((node as HTMLElement).innerText || node.textContent || "") as string)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 48);
      if (isTgFinalDeleteConfirmLabel(label) || isTgFinalDeleteConfirmLabel(own)) return node;
      // 确认框内的 Delete / delete（非菜单入口）
      if (inDlg && (/^delete$/i.test(label) || /^delete$/i.test(own) || /^删除$/.test(own))) return node;
    }
    node = node.parentElement;
  }
  return null;
}

function isTgTargetInDeleteConfirmDialog(target: Element | null): boolean {
  let el: Element | null = target;
  for (let i = 0; i < 14 && el; i++) {
    if (el instanceof HTMLElement && isTgDeleteConfirmDialog(el)) return true;
    el = el.parentElement;
  }
  return false;
}

function stopEvent(ev: Event): void {
  try {
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof (ev as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
      (ev as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
    }
  } catch {
    /* */
  }
}

/** TG 原生 popup 常用 top-layer，普通 z-index 盖不住；先关掉再出我们的提示 */
function dismissTgNativeDeletePopup(): void {
  try {
    const roots = Array.from(
      document.querySelectorAll(
        ".popup, .popup-confirm, .modal, .dialogue-popup, .popup-container, [data-hx-tg-delete-guard-watched]"
      )
    ) as HTMLElement[];
    for (const root of roots) {
      if (!isTgDeleteConfirmDialog(root) && !root.hasAttribute("data-hx-tg-delete-guard-watched")) continue;
      const buttons = Array.from(root.querySelectorAll("button,.btn-primary,.Button")) as HTMLElement[];
      for (const b of buttons) {
        if (!isCancelLabel(controlLabel(b))) continue;
        try {
          b.click();
        } catch {
          /* */
        }
        break;
      }
      try {
        root.style.setProperty("display", "none", "important");
        root.setAttribute("data-hx-tg-delete-popup-dismissed", "1");
      } catch {
        /* */
      }
    }
  } catch {
    /* */
  }
}

function updateTgBadgeBlocked(): void {
  if (!TG_SHOW_INJECT_BADGE) return;
  try {
    const store = ensureTgStore();
    let badge = document.querySelector("[data-hx-tg-delete-guard-badge]") as HTMLElement | null;
    if (!badge) {
      showTgInjectBadge();
      badge = document.querySelector("[data-hx-tg-delete-guard-badge]") as HTMLElement | null;
    }
    if (badge) {
      badge.textContent = "HX TG硬拦 ON · " + String(store.blockedCount || 0);
    }
  } catch {
    /* */
  }
}

function showTgBlockDialog(message?: string): void {
  const store = ensureTgStore();
  const bodyText = message || DELETE_GUARD_POPUP_TEXT;
  try {
    if (store.blockOverlayEl && store.blockOverlayEl.isConnected) {
      const el = store.blockOverlayEl as HTMLElement & { showModal?: () => void };
      const body = el.querySelector("[data-hx-delete-guard-body]");
      if (body) body.textContent = bodyText;
      try {
        if (typeof el.showModal === "function" && !(el as HTMLDialogElement).open) el.showModal();
        else el.style.display = "flex";
      } catch {
        el.style.display = "flex";
      }
      return;
    }
  } catch {
    /* */
  }
  // 用 <dialog>.showModal() 进入 top-layer，压过 TG 原生确认框
  const overlay = document.createElement("dialog") as HTMLDialogElement;
  overlay.setAttribute("data-hx-delete-guard-dialog", "1");
  overlay.setAttribute("data-hx-ui", "1");
  overlay.style.cssText =
    "border:0;padding:0;max-width:none;max-height:none;width:100vw;height:100vh;" +
    "background:rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;" +
    "box-sizing:border-box;z-index:2147483646;";
  const panel = document.createElement("div");
  panel.style.cssText =
    "max-width:min(420px,92vw);background:#fff;color:#0f172a;border-radius:12px;padding:20px 18px;" +
    "box-shadow:0 16px 40px rgba(0,0,0,.28);font:14px/1.45 system-ui,-apple-system,sans-serif;";
  const title = document.createElement("div");
  title.style.cssText = "font-weight:700;font-size:16px;margin-bottom:8px;";
  title.textContent = "无法执行";
  const body = document.createElement("div");
  body.setAttribute("data-hx-delete-guard-body", "1");
  body.style.cssText = "color:#334155;margin-bottom:16px;";
  body.textContent = bodyText;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "知道了";
  btn.style.cssText =
    "display:inline-flex;align-items:center;justify-content:center;min-width:88px;height:36px;" +
    "border:0;border-radius:8px;background:#2563eb;color:#fff;font:600 13px/1 system-ui,-apple-system,sans-serif;cursor:pointer;";
  const close = () => {
    try {
      if (typeof overlay.close === "function") overlay.close();
      overlay.remove();
      store.blockOverlayEl = null;
    } catch {
      /* */
    }
  };
  btn.addEventListener("click", close);
  panel.appendChild(title);
  panel.appendChild(body);
  panel.appendChild(btn);
  overlay.appendChild(panel);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  document.documentElement.appendChild(overlay);
  store.blockOverlayEl = overlay;
  try {
    if (typeof overlay.showModal === "function") overlay.showModal();
    else overlay.setAttribute("open", "");
  } catch {
    try {
      overlay.setAttribute("open", "");
      overlay.style.display = "flex";
    } catch {
      /* */
    }
  }
}

/** 当前会话：群聊 / 单聊（peerId 负数为群/频道） */
export function detectTgChatKind(): "group" | "direct" | "unknown" {
  try {
    const w = window as unknown as {
      appImManager?: { chat?: { peerId?: unknown }; peerId?: unknown };
      rootScope?: { peerId?: unknown };
    };
    let peerId = "";
    try {
      const fromMgr =
        w.appImManager?.chat?.peerId ?? w.appImManager?.peerId ?? w.rootScope?.peerId ?? null;
      if (fromMgr != null && String(fromMgr).trim()) peerId = String(fromMgr).trim();
    } catch {
      /* */
    }
    if (!peerId) {
      const chat =
        document.querySelector(".chat.tabs-tab.active") ||
        document.querySelector(".chat.active") ||
        document.querySelector("#column-center .chat") ||
        document.querySelector(".chat");
      peerId = String(
        (chat && (chat.getAttribute("data-peer-id") || chat.getAttribute("data-chat-id"))) || ""
      ).trim();
    }
    if (peerId) {
      if (peerId.charAt(0) === "-" || Number(peerId) < 0) return "group";
      if (/^\d+$/.test(peerId)) return "direct";
    }
  } catch {
    /* */
  }
  try {
    const chat =
      document.querySelector(".chat.tabs-tab.active") ||
      document.querySelector(".chat.active") ||
      document.querySelector("#column-center .chat");
    if (chat) {
      const cls = String((chat as HTMLElement).className || "");
      if (/\bis-group\b|\bchat-group\b|\bchannel\b/i.test(cls)) return "group";
      if (/\bis-private\b|\bchat-private\b/i.test(cls)) return "direct";
    }
    const sub = document.querySelector(
      ".chat-info .person-description, .chat-info .info, .sidebar-header .info, .top .info"
    ) as HTMLElement | null;
    const t = String((sub?.innerText || sub?.textContent || "") as string);
    if (/\d+\s*(members?|subscribers?|位成员|位订阅者)/i.test(t)) return "group";
    if (/online|last seen|在线|最近上线/i.test(t)) return "direct";
  } catch {
    /* */
  }
  return "unknown";
}

export function tgChatKindLabel(kind: "group" | "direct" | "unknown"): string {
  if (kind === "group") return "群聊";
  if (kind === "direct") return "单聊";
  return "未知会话";
}

function formatTgChatOpTrigger(kind: "delete_chat" | "clear_chat", chatName: string): string {
  const name = String(chatName || "").trim() || "[unknown-chat]";
  const op = kind === "clear_chat" ? "清空聊天" : "删除聊天";
  const type = tgChatKindLabel(detectTgChatKind());
  return (op + "｜" + type + "｜对方：" + name).slice(0, 4096);
}

/** 违规删除消息：会话类型 + 对方 + 含数字正文 */
function formatTgDeleteBlockedTrigger(chatName: string, text: string): string {
  const name = String(chatName || "").trim() || "[unknown-chat]";
  const body = String(text || "").trim();
  const type = tgChatKindLabel(detectTgChatKind());
  const head = "违规删除｜" + type + "｜对方：" + name;
  if (!body) return head.slice(0, 4096);
  return (head + "\n" + body).slice(0, 4096);
}

function enqueueTgBlocked(text: string, messageId: string, digitHitCount = 1): void {
  const store = ensureTgStore();
  const ctx = store.ctx || {};
  const chatName = resolveTgChatTargetName() || store.lastChatName || "";
  const snippet = formatTgDeleteBlockedTrigger(chatName, text);
  const risk = "tgdel_" + hashStr(messageId + "|" + snippet);
  const now = Date.now();
  const last = store.lastAlertAtByKey[risk] || 0;
  if (now - last < 30_000) {
    store.blockedCount++;
    return;
  }
  store.lastAlertAtByKey[risk] = now;
  const alertKeys = Object.keys(store.lastAlertAtByKey);
  if (alertKeys.length > 200) {
    alertKeys.slice(0, alertKeys.length - 150).forEach((k) => {
      delete store.lastAlertAtByKey[k];
    });
  }
  const hitCount = Math.max(1, digitHitCount | 0);
  const ev: TgDeleteGuardEvent = {
    platform: "telegram",
    source: "desktop_delete_guard",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash:
      ctx.conversation_fingerprint_hash || hashStr("tg-delete|" + (ctx.account_env_id || "unknown")),
    action_type: "DELETE_GUARD_BLOCKED",
    policy_action: "block_delete",
    policy_rule_ids: [DELETE_GUARD_RULE_ID],
    policy_levels: ["LEVEL_3_ALERT_ONLY"],
    severity: "medium",
    reason_code: DELETE_GUARD_REASON,
    sensitive_types: ["HAS_DIGIT"],
    sensitive_counts: { HAS_DIGIT: hitCount },
    attempted_message_hash: risk,
    risk_hash: risk,
    trigger_text: snippet || undefined,
    no_chat_text_logged: !snippet,
    no_sensitive_value_logged: true,
    timestamp: new Date().toISOString()
  };
  store.events.push(ev);
  if (store.events.length > 200) store.events.shift();
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
  store.blockedCount++;
}

function findTgChatListRow(el: Element | null): HTMLElement | null {
  if (!el || !(el instanceof Element)) return null;
  return el.closest(
    ".chatlist-chat, .ListItem, .chatlist-chat-abitbigger, #folder-container .row, .chatlist .row"
  ) as HTMLElement | null;
}

function readTgChatListName(row: HTMLElement | null): string {
  if (!row) return "";
  try {
    const peer = row.querySelector(
      ".peer-title, .dialog-title, .user-title, .chat-title, .row-title"
    ) as HTMLElement | null;
    const t = ((peer?.innerText || peer?.textContent || "") as string).replace(/\s+/g, " ").trim();
    if (t) return t.slice(0, 160);
    return ((row.innerText || "").split("\n")[0] || "").trim().slice(0, 160);
  } catch {
    return "";
  }
}

function rememberTgChatListTarget(el: Element | null): void {
  const row = findTgChatListRow(el);
  const name = readTgChatListName(row) || resolveTgActivePeerName() || "";
  if (!name) return;
  const store = ensureTgStore();
  store.pendingChatTarget = { name, capturedAt: Date.now() };
  store.lastChatName = name;
}

function resolveTgActivePeerName(): string {
  try {
    const active = document.querySelector(
      ".chat-info .peer-title, .topbar .peer-title, .chat-info-container .peer-title, .sidebar-header .peer-title"
    ) as HTMLElement | null;
    const t = ((active?.innerText || active?.textContent || "") as string).replace(/\s+/g, " ").trim();
    return t.slice(0, 160);
  } catch {
    return "";
  }
}

function resolveTgChatTargetName(): string {
  const store = ensureTgStore();
  const pending = store.pendingChatTarget;
  if (pending && Date.now() - pending.capturedAt <= TG_PENDING_EXPIRE_MS && pending.name) {
    return pending.name;
  }
  const active = resolveTgActivePeerName();
  if (active) {
    store.lastChatName = active;
    return active;
  }
  return store.lastChatName || "";
}

function enqueueTgChatOpBlocked(kind: "delete_chat" | "clear_chat", chatName: string): void {
  const store = ensureTgStore();
  const ctx = store.ctx || {};
  const snippet = formatTgChatOpTrigger(kind, chatName);
  const ruleId = kind === "clear_chat" ? CLEAR_CHAT_RULE_ID : DELETE_CHAT_RULE_ID;
  const reason = kind === "clear_chat" ? CLEAR_CHAT_REASON : DELETE_CHAT_REASON;
  const policyAction = kind === "clear_chat" ? "block_clear_chat" : "block_delete_chat";
  const risk = "tgchat_" + kind + "_" + hashStr(snippet);
  const now = Date.now();
  const last = store.lastAlertAtByKey[risk] || 0;
  if (now - last < 30_000) {
    store.blockedCount++;
    return;
  }
  store.lastAlertAtByKey[risk] = now;
  const ev: TgDeleteGuardEvent = {
    platform: "telegram",
    source: "desktop_delete_guard",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash:
      ctx.conversation_fingerprint_hash || hashStr("tg-chat-op|" + (ctx.account_env_id || "unknown") + "|" + snippet),
    action_type: "DELETE_GUARD_BLOCKED",
    policy_action: policyAction,
    policy_rule_ids: [ruleId],
    policy_levels: ["LEVEL_3_ALERT_ONLY"],
    severity: "medium",
    reason_code: reason,
    sensitive_types: ["CHAT_OP_DENIED"],
    sensitive_counts: { CHAT_OP_DENIED: 1 },
    attempted_message_hash: risk,
    risk_hash: risk,
    trigger_text: snippet,
    no_chat_text_logged: false,
    no_sensitive_value_logged: true,
    timestamp: new Date().toISOString()
  };
  store.events.push(ev);
  if (store.events.length > 200) store.events.shift();
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
  store.blockedCount++;
}

function handleTgChatOpAttempt(ev: Event, kind: "delete_chat" | "clear_chat"): boolean {
  const store = ensureTgStore();
  if (!store.enabled) return false;
  if (isTgDeleteUnrestricted(store)) return false;
  stopEvent(ev);
  const name = resolveTgChatTargetName();
  enqueueTgChatOpBlocked(kind, name);
  store.pendingChatTarget = null;
  showTgBlockDialog(CHAT_OP_DENIED_POPUP_TEXT);
  updateTgBadgeBlocked();
  return true;
}

/** 退群：放行 TG 原生操作，仅上报 L3 告警（可推频道） */
function enqueueTgLeaveGroupAlert(chatName: string): void {
  const store = ensureTgStore();
  const ctx = store.ctx || {};
  const name = String(chatName || "").trim() || "[unknown-chat]";
  const snippet = ("进行退群操作｜群聊｜对方：" + name).slice(0, 4096);
  const risk = "tgleave_" + hashStr(snippet);
  const now = Date.now();
  // 同一次点击会冒泡 pointerdown/mousedown/click 多次；按会话 + 全局手势双去重
  const last = store.lastAlertAtByKey[risk] || 0;
  const lastAny = store.lastAlertAtByKey["tgleave_gesture"] || 0;
  if (now - last < 30_000) return;
  if (now - lastAny < 2_500) return;
  store.lastAlertAtByKey[risk] = now;
  store.lastAlertAtByKey["tgleave_gesture"] = now;
  const ev: TgDeleteGuardEvent = {
    platform: "telegram",
    source: "desktop_delete_guard",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash:
      ctx.conversation_fingerprint_hash ||
      hashStr("tg-leave|" + (ctx.account_env_id || "unknown") + "|" + snippet),
    action_type: "DELETE_GUARD_LEAVE_GROUP",
    policy_action: "alert_only",
    policy_rule_ids: [LEAVE_GROUP_RULE_ID],
    policy_levels: ["LEVEL_3_ALERT_ONLY"],
    severity: "medium",
    reason_code: LEAVE_GROUP_REASON,
    sensitive_types: ["LEAVE_GROUP"],
    sensitive_counts: { LEAVE_GROUP: 1 },
    attempted_message_hash: risk,
    risk_hash: risk,
    trigger_text: snippet,
    no_chat_text_logged: false,
    no_sensitive_value_logged: true,
    timestamp: new Date().toISOString()
  };
  store.events.push(ev);
  if (store.events.length > 200) store.events.shift();
  store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
}

function handleTgLeaveGroupAttempt(ev: Event): boolean {
  const store = ensureTgStore();
  if (!store.enabled) return false;
  // click / pointerup：覆盖部分环境只有 pointerup 的情况；手势去重防双报
  if (ev.type !== "click" && ev.type !== "pointerup") return false;
  const name = resolveTgChatTargetName();
  enqueueTgLeaveGroupAlert(name);
  store.pendingChatTarget = null;
  return true;
}

/** 解析待删列表；返回全部含数字正文（多选汇总进 trigger_text） */
function resolveTgDigitPendingForAlert(): {
  messageId: string;
  text: string;
  digitHitCount: number;
  anyPendingText: boolean;
} {
  const store = ensureTgStore();
  let list = getTgPendingDeleteMessages();
  if (!list.length || !list.some((m) => m.text)) list = snapshotTgPendingCandidates();
  if (!list.length || !list.some((m) => m.text)) list = collectSelectedTgPending(store);
  if (
    (!list.length || !list.some((m) => m.text)) &&
    store.pendingDeleteMessage &&
    store.pendingDeleteMessage.text
  ) {
    list = [store.pendingDeleteMessage];
  }
  const anyPendingText = list.some((m) => !!(m.text && m.text.trim()));
  const digitHits = list.filter((m) => m.text && textHasDigit(m.text));
  if (!digitHits.length) {
    return { messageId: "", text: "", digitHitCount: 0, anyPendingText };
  }
  const texts = digitHits.map((m) => m.text.trim());
  const ids = digitHits.map((m) => m.messageId || "").filter(Boolean);
  return {
    messageId: ids.join("|") || digitHits[0].messageId || "unknown",
    text: joinDeleteGuardTriggerTexts(texts),
    digitHitCount: digitHits.length,
    anyPendingText
  };
}

function handleTgFinalDeleteAttempt(ev: Event): boolean {
  const store = ensureTgStore();
  if (!store.enabled) return false;
  if (isTgDeleteUnrestricted(store)) return false;
  // 确认瞬间再采一次（刚登录时入口快照可能为空）
  try {
    snapshotTgPendingCandidates();
  } catch {
    /* */
  }
  const resolved = resolveTgDigitPendingForAlert();
  if (TG_HARD_BLOCK_ALL_FINAL_DELETE) {
    stopEvent(ev);
    const text = resolved.text || "[tg-hardblock]";
    const id = resolved.messageId || "unknown";
    try {
      enqueueTgBlocked(text, id, resolved.digitHitCount || 1);
    } catch {
      /* */
    }
    clearTgPending();
    try {
      dismissTgNativeDeletePopup();
    } catch {
      /* */
    }
    try {
      showTgBlockDialog(DELETE_GUARD_POPUP_TEXT);
    } catch {
      /* */
    }
    try {
      updateTgBadgeBlocked();
    } catch {
      /* */
    }
    return true;
  }
  if (!resolved.anyPendingText) {
    store.missPendingCount++;
    return false;
  }
  if (!resolved.text || !resolved.digitHitCount) return false;
  stopEvent(ev);
  try {
    enqueueTgBlocked(resolved.text, resolved.messageId, resolved.digitHitCount);
  } catch {
    /* */
  }
  clearTgPending();
  try {
    dismissTgNativeDeletePopup();
  } catch {
    /* */
  }
  try {
    showTgBlockDialog(DELETE_GUARD_POPUP_TEXT);
  } catch {
    /* */
  }
  try {
    updateTgBadgeBlocked();
  } catch {
    /* */
  }
  return true;
}

function onTgDialogCapture(ev: Event): void {
  const store = ensureTgStore();
  if (!store.enabled) return;
  try {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-hx-delete-guard-dialog]")) return;
    if (isCancelControl(target)) return;
    const dialog = store.dialogEl;
    if (!dialog || !dialog.isConnected || !dialog.contains(target)) return;
    const button = target.closest("button,.btn-primary,.btn-color-danger,.Button") as HTMLElement | null;
    if (!button || !dialog.contains(button)) return;
    const label = controlLabel(button);
    if (isCancelLabel(label)) return;
    // 确认框内：DELETE / Delete / 删除 都算最终确认
    if (!isTgFinalDeleteConfirmLabel(label) && !/^delete$/i.test(label) && !/^删除$/.test(label)) return;
    handleTgFinalDeleteAttempt(ev);
  } catch {
    /* */
  }
}

function installTgGuardOnDialog(dialog: HTMLElement): void {
  const store = ensureTgStore();
  if (store.hookedDialogs.has(dialog)) return;
  store.hookedDialogs.add(dialog);
  store.dialogEl = dialog;
  dialog.setAttribute("data-hx-tg-delete-guard-watched", "1");
  snapshotTgPendingCandidates();
  const handler = (ev: Event) => onTgDialogCapture(ev);
  store.dialogHandler = handler;
  for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup", "click", "touchstart"]) {
    dialog.addEventListener(type, handler, true);
  }
}

function scanForTgDeleteConfirmDialog(): void {
  try {
    const nodes = Array.from(
      document.querySelectorAll(
        ".popup, .popup-confirm, .modal, [class*='popup'], .dialogue-popup, .popup-container"
      )
    ) as HTMLElement[];
    let found = false;
    for (const el of nodes) {
      if (el.closest("[data-hx-delete-guard-dialog],[data-hx-ui]")) continue;
      if (!isTgDeleteConfirmDialog(el)) continue;
      installTgGuardOnDialog(el);
      found = true;
    }
    if (!found) {
      const loose = Array.from(document.querySelectorAll("div")).filter((el) => {
        if (el.childElementCount > 20) return false;
        const t = (el as HTMLElement).innerText || "";
        return (
          t.length > 0 &&
          t.length < 220 &&
          /Delete message|Do you want to delete|是否删除|删除消息/i.test(t)
        );
      }) as HTMLElement[];
      for (const el of loose) installTgGuardOnDialog(el);
    }
    const store = ensureTgStore();
    if (store.dialogEl && !store.dialogEl.isConnected) store.dialogEl = null;
  } catch {
    /* */
  }
}

function ensureTgDialogObserver(store: TgDeleteGuardStore): void {
  if (store.dialogMo) {
    try {
      store.dialogMo.disconnect();
    } catch {
      /* */
    }
    store.dialogMo = null;
  }
  try {
    let scheduled = false;
    const mo = new MutationObserver(() => {
      if (!store.enabled || scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        if (!store.enabled) return;
        scanForTgDeleteConfirmDialog();
      }, 0);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    store.dialogMo = mo;
    scanForTgDeleteConfirmDialog();
  } catch {
    store.dialogMo = null;
  }
}

function onTgDocumentCapture(ev: Event): void {
  const store = ensureTgStore();
  if (!store.enabled) return;
  try {
    const target = ev.target as Element | null;
    if (target instanceof Element && target.closest("[data-hx-delete-guard-dialog]")) return;
    if (isCancelControl(target)) return;

    if (ev.type === "contextmenu" || ev.type === "pointerdown" || ev.type === "mousedown") {
      rememberTgChatListTarget(target);
      const bubble = findTgBubble(target);
      if (bubble) rememberTgTarget(bubble);
    }

    const listenTypes = ["click", "pointerdown", "mousedown", "mouseup", "pointerup", "touchstart"];
    if (listenTypes.indexOf(ev.type) < 0) return;

    const host = closestTgControl(target);
    if (!host) return;
    const label = controlLabel(host);

    // 退群确认：中文「删除对话」、英文 DELETE CHAT 须在 Leave 对话框内
    // 非 click/pointerup 也要 return，避免落到「删除聊天」拦截分支
    const leaveDlg = findTgLeaveGroupDialogFrom(host);
    const leaveConfirm =
      isTgLeaveGroupConfirmLabel(label) || isTgAmbiguousLeaveConfirmLabel(label);
    if (leaveDlg && leaveConfirm) {
      handleTgLeaveGroupAttempt(ev);
      return;
    }
    if (isTgLeaveGroupConfirmLabel(label)) {
      handleTgLeaveGroupAttempt(ev);
      return;
    }
    // 无对话框上下文时，「删除对话」也可能是退群确认钮（TG 中文）
    if (isTgAmbiguousLeaveConfirmLabel(label) && findTgLeaveGroupDialogFrom(document.body)) {
      handleTgLeaveGroupAttempt(ev);
      return;
    }

    if (isTgClearHistoryLabel(label)) {
      handleTgChatOpAttempt(ev, "clear_chat");
      return;
    }
    if (isTgDeleteChatLabel(label)) {
      handleTgChatOpAttempt(ev, "delete_chat");
      return;
    }

    // 最终确认必须先于入口：否则确认钮 DELETE 可能被入口逻辑放行
    const finalCtrl = findTgFinalDeleteControl(target);
    const inDeleteDlg = isTgTargetInDeleteConfirmDialog(host) || isTgTargetInDeleteConfirmDialog(target);
    if (
      finalCtrl ||
      isTgFinalDeleteConfirmLabel(label) ||
      (inDeleteDlg && (/^delete$/i.test(label) || /^删除$/.test(label)))
    ) {
      handleTgFinalDeleteAttempt(ev);
      return;
    }

    // 入口：垃圾桶 / 菜单删除 → 快照，放行确认框
    if (isTgTrashToolbarControl(target) || isTgDeleteEntryLabel(label)) {
      snapshotTgPendingCandidates();
      return;
    }
  } catch {
    /* */
  }
}

const TG_DOC_EVENTS = ["contextmenu", "pointerdown", "mousedown", "mouseup", "pointerup", "click", "touchstart"];

function detachTgHandler(store: TgDeleteGuardStore): void {
  if (store.handler) {
    for (const type of TG_DOC_EVENTS) {
      document.removeEventListener(type, store.handler, true);
      try {
        window.removeEventListener(type, store.handler, true);
      } catch {
        /* */
      }
    }
    store.handler = null;
  }
  if (store.dialogMo) {
    try {
      store.dialogMo.disconnect();
    } catch {
      /* */
    }
    store.dialogMo = null;
  }
  store.dialogHandler = null;
  store.dialogEl = null;
}

function showTgInjectBadge(): void {
  if (!TG_SHOW_INJECT_BADGE) {
    try {
      document.querySelector("[data-hx-tg-delete-guard-badge]")?.remove();
    } catch {
      /* */
    }
    return;
  }
  try {
    let badge = document.querySelector("[data-hx-tg-delete-guard-badge]") as HTMLElement | null;
    if (!badge) {
      badge = document.createElement("div");
      badge.setAttribute("data-hx-tg-delete-guard-badge", "1");
      badge.setAttribute("data-hx-ui", "1");
      badge.style.cssText =
        "position:fixed;right:8px;bottom:8px;z-index:2147483645;padding:6px 10px;border-radius:8px;" +
        "background:#b91c1c;color:#fff;font:600 11px/1.2 system-ui,-apple-system,sans-serif;" +
        "box-shadow:0 4px 12px rgba(0,0,0,.25);pointer-events:none;";
      document.documentElement.appendChild(badge);
    }
    badge.textContent = "HX TG硬拦 ON · 0";
  } catch {
    /* */
  }
}

export function installTgDeleteGuard(opts?: { ctx?: TgDeleteGuardCtx }): Record<string, unknown> {
  const store = ensureTgStore();
  store.version = TG_DELETE_GUARD_VERSION;
  store.enabled = true;
  if (opts?.ctx) store.ctx = { ...store.ctx, ...opts.ctx };
  detachTgHandler(store);
  store.hookedDialogs = new WeakSet();
  const handler = (ev: Event) => onTgDocumentCapture(ev);
  store.handler = handler;
  for (const type of TG_DOC_EVENTS) {
    document.addEventListener(type, handler, true);
    try {
      window.addEventListener(type, handler, true);
    } catch {
      /* */
    }
  }
  ensureTgDialogObserver(store);
  showTgInjectBadge();
  return {
    ok: true,
    installed: true,
    version: TG_DELETE_GUARD_VERSION,
    enabled: true,
    inject_badge: TG_SHOW_INJECT_BADGE,
    hard_block: TG_HARD_BLOCK_ALL_FINAL_DELETE,
    no_chat_text_logged: true
  };
}

export function uninstallTgDeleteGuard(): Record<string, unknown> {
  const store = ensureTgStore();
  store.enabled = false;
  detachTgHandler(store);
  clearTgPending();
  if (store.blockOverlayEl) {
    try {
      store.blockOverlayEl.remove();
    } catch {
      /* */
    }
    store.blockOverlayEl = null;
  }
  try {
    document.querySelector("[data-hx-tg-delete-guard-badge]")?.remove();
  } catch {
    /* */
  }
  return { ok: true, installed: false, enabled: false, no_chat_text_logged: true };
}

export function drainTgDeleteGuardEvents(): TgDeleteGuardEvent[] {
  const store = ensureTgStore();
  const out = store.events.slice();
  store.events = [];
  store.pendingAlertCount = 0;
  return out;
}

export function getTgDeleteGuardStatus(): Record<string, unknown> {
  const store = ensureTgStore();
  return {
    version: store.version,
    enabled: store.enabled,
    inject_badge: TG_SHOW_INJECT_BADGE,
    hard_block: TG_HARD_BLOCK_ALL_FINAL_DELETE,
    blocked_count: store.blockedCount,
    pending_alert_count: store.pendingAlertCount,
    pending_count: getTgPendingDeleteMessages().length,
    miss_pending_count: store.missPendingCount,
    cached_body_count: Object.keys(store.bodyById).length,
    badge_present: !!document.querySelector("[data-hx-tg-delete-guard-badge]"),
    no_chat_text_logged: true
  };
}

function fnForPageInject(fn: (...args: never[]) => unknown): string {
  // CJS 编译后：exports.FOO / wa_delete_guard_js_1.FOO → 页内须是自由变量 FOO
  return Function.prototype.toString
    .call(fn)
    .replace(/\bexports\.([A-Za-z_][A-Za-z0-9_]*)/g, "$1")
    .replace(/\b[A-Za-z_][\w$]*_js_1\.([A-Za-z_][A-Za-z0-9_]*)/g, "$1");
}

function buildTgDeleteGuardDefs(): string {
  const raw = [
    "var TG_DELETE_GUARD_VERSION=" + JSON.stringify(TG_DELETE_GUARD_VERSION) + ";",
    "var TG_SHOW_INJECT_BADGE=" + JSON.stringify(TG_SHOW_INJECT_BADGE) + ";",
    "var TG_HARD_BLOCK_ALL_FINAL_DELETE=" + JSON.stringify(TG_HARD_BLOCK_ALL_FINAL_DELETE) + ";",
    "var TG_PENDING_EXPIRE_MS=" + JSON.stringify(TG_PENDING_EXPIRE_MS) + ";",
    "var DELETE_GUARD_RULE_ID=" + JSON.stringify(DELETE_GUARD_RULE_ID) + ";",
    "var DELETE_GUARD_REASON=" + JSON.stringify(DELETE_GUARD_REASON) + ";",
    "var DELETE_GUARD_POPUP_TEXT=" + JSON.stringify(DELETE_GUARD_POPUP_TEXT) + ";",
    "var DELETE_CHAT_RULE_ID=" + JSON.stringify(DELETE_CHAT_RULE_ID) + ";",
    "var CLEAR_CHAT_RULE_ID=" + JSON.stringify(CLEAR_CHAT_RULE_ID) + ";",
    "var DELETE_CHAT_REASON=" + JSON.stringify(DELETE_CHAT_REASON) + ";",
    "var CLEAR_CHAT_REASON=" + JSON.stringify(CLEAR_CHAT_REASON) + ";",
    "var CHAT_OP_DENIED_POPUP_TEXT=" + JSON.stringify(CHAT_OP_DENIED_POPUP_TEXT) + ";",
    "var LEAVE_GROUP_RULE_ID=" + JSON.stringify(LEAVE_GROUP_RULE_ID) + ";",
    "var LEAVE_GROUP_REASON=" + JSON.stringify(LEAVE_GROUP_REASON) + ";",
    "function textHasDigit(text){return /\\d/.test(String(text||\"\"));}",
    "var joinDeleteGuardTriggerTexts=" + fnForPageInject(joinDeleteGuardTriggerTexts) + ";",
    "var hashStr=" + fnForPageInject(hashStr) + ";",
    "var ensureTgStore=" + fnForPageInject(ensureTgStore) + ";",
    "var findTgBubble=" + fnForPageInject(findTgBubble) + ";",
    "var readTgBubbleOriginalText=" + fnForPageInject(readTgBubbleOriginalText) + ";",
    "var tgMessageId=" + fnForPageInject(tgMessageId) + ";",
    "var extractTgPending=" + fnForPageInject(extractTgPending) + ";",
    "var rememberTgTarget=" + fnForPageInject(rememberTgTarget) + ";",
    "var clearTgPending=" + fnForPageInject(clearTgPending) + ";",
    "var isTgBubbleSelected=" + fnForPageInject(isTgBubbleSelected) + ";",
    "var collectSelectedTgPending=" + fnForPageInject(collectSelectedTgPending) + ";",
    "var snapshotTgPendingCandidates=" + fnForPageInject(snapshotTgPendingCandidates) + ";",
    "var getTgPendingDeleteMessages=" + fnForPageInject(getTgPendingDeleteMessages) + ";",
    "var collectTgDeleteCandidateTexts=" + fnForPageInject(collectTgDeleteCandidateTexts) + ";",
    "var controlLabel=" + fnForPageInject(controlLabel) + ";",
    "var closestTgControl=" + fnForPageInject(closestTgControl) + ";",
    "var isCancelLabel=" + fnForPageInject(isCancelLabel) + ";",
    "var isCancelControl=" + fnForPageInject(isCancelControl) + ";",
    "var isTgFinalDeleteConfirmLabel=" + fnForPageInject(isTgFinalDeleteConfirmLabel) + ";",
    "var isTgDeleteChatLabel=" + fnForPageInject(isTgDeleteChatLabel) + ";",
    "var isTgClearHistoryLabel=" + fnForPageInject(isTgClearHistoryLabel) + ";",
    "var isTgLeaveGroupDialogText=" + fnForPageInject(isTgLeaveGroupDialogText) + ";",
    "var isTgLeaveGroupDialog=" + fnForPageInject(isTgLeaveGroupDialog) + ";",
    "var isTgLeaveGroupConfirmLabel=" + fnForPageInject(isTgLeaveGroupConfirmLabel) + ";",
    "var isTgAmbiguousLeaveConfirmLabel=" + fnForPageInject(isTgAmbiguousLeaveConfirmLabel) + ";",
    "var findTgLeaveGroupDialogFrom=" + fnForPageInject(findTgLeaveGroupDialogFrom) + ";",
    "var isTgDeleteUnrestricted=" + fnForPageInject(isTgDeleteUnrestricted) + ";",
    "var isTgDeleteEntryLabel=" + fnForPageInject(isTgDeleteEntryLabel) + ";",
    "var isTgTrashToolbarControl=" + fnForPageInject(isTgTrashToolbarControl) + ";",
    "var isTgDeleteControl=" + fnForPageInject(isTgDeleteControl) + ";",
    "var isTgDeleteConfirmDialog=" + fnForPageInject(isTgDeleteConfirmDialog) + ";",
    "var findTgFinalDeleteControl=" + fnForPageInject(findTgFinalDeleteControl) + ";",
    "var isTgTargetInDeleteConfirmDialog=" + fnForPageInject(isTgTargetInDeleteConfirmDialog) + ";",
    "var stopEvent=" + fnForPageInject(stopEvent) + ";",
    "var dismissTgNativeDeletePopup=" + fnForPageInject(dismissTgNativeDeletePopup) + ";",
    "var updateTgBadgeBlocked=" + fnForPageInject(updateTgBadgeBlocked) + ";",
    "var showTgBlockDialog=" + fnForPageInject(showTgBlockDialog) + ";",
    "var enqueueTgBlocked=" + fnForPageInject(enqueueTgBlocked) + ";",
    "var findTgChatListRow=" + fnForPageInject(findTgChatListRow) + ";",
    "var readTgChatListName=" + fnForPageInject(readTgChatListName) + ";",
    "var rememberTgChatListTarget=" + fnForPageInject(rememberTgChatListTarget) + ";",
    "var resolveTgActivePeerName=" + fnForPageInject(resolveTgActivePeerName) + ";",
    "var resolveTgChatTargetName=" + fnForPageInject(resolveTgChatTargetName) + ";",
    "var formatTgChatOpTrigger=" + fnForPageInject(formatTgChatOpTrigger) + ";",
    "var detectTgChatKind=" + fnForPageInject(detectTgChatKind) + ";",
    "var tgChatKindLabel=" + fnForPageInject(tgChatKindLabel) + ";",
    "var formatTgDeleteBlockedTrigger=" + fnForPageInject(formatTgDeleteBlockedTrigger) + ";",
    "var enqueueTgChatOpBlocked=" + fnForPageInject(enqueueTgChatOpBlocked) + ";",
    "var handleTgChatOpAttempt=" + fnForPageInject(handleTgChatOpAttempt) + ";",
    "var enqueueTgLeaveGroupAlert=" + fnForPageInject(enqueueTgLeaveGroupAlert) + ";",
    "var handleTgLeaveGroupAttempt=" + fnForPageInject(handleTgLeaveGroupAttempt) + ";",
    "var resolveTgDigitPendingForAlert=" + fnForPageInject(resolveTgDigitPendingForAlert) + ";",
    "var handleTgFinalDeleteAttempt=" + fnForPageInject(handleTgFinalDeleteAttempt) + ";",
    "var onTgDialogCapture=" + fnForPageInject(onTgDialogCapture) + ";",
    "var installTgGuardOnDialog=" + fnForPageInject(installTgGuardOnDialog) + ";",
    "var scanForTgDeleteConfirmDialog=" + fnForPageInject(scanForTgDeleteConfirmDialog) + ";",
    "var ensureTgDialogObserver=" + fnForPageInject(ensureTgDialogObserver) + ";",
    "var onTgDocumentCapture=" + fnForPageInject(onTgDocumentCapture) + ";",
    "var TG_DOC_EVENTS=" + JSON.stringify(TG_DOC_EVENTS) + ";",
    "var detachTgHandler=" + fnForPageInject(detachTgHandler) + ";",
    "var showTgInjectBadge=" + fnForPageInject(showTgInjectBadge) + ";",
    "var installTgDeleteGuard=" + fnForPageInject(installTgDeleteGuard) + ";",
    "var uninstallTgDeleteGuard=" + fnForPageInject(uninstallTgDeleteGuard) + ";",
    "var drainTgDeleteGuardEvents=" + fnForPageInject(drainTgDeleteGuardEvents) + ";",
    "var getTgDeleteGuardStatus=" + fnForPageInject(getTgDeleteGuardStatus) + ";"
  ].join("\n");
  return localizeInjectionSource(raw);
}

export function buildTgDeleteGuardEnableInjection(opts?: { ctx?: TgDeleteGuardCtx }): string {
  return (
    "(function(){try{" +
    buildTgDeleteGuardDefs() +
    "\nreturn installTgDeleteGuard(" +
    JSON.stringify(opts || {}) +
    ");}catch(e){return{ok:false,error:String(e&&e.message||e),no_chat_text_logged:true};}})()"
  );
}

export function buildTgDeleteGuardDisableInjection(): string {
  return "(function(){try{" + buildTgDeleteGuardDefs() + "\nreturn uninstallTgDeleteGuard();}catch(e){return{ok:false,error:String(e&&e.message||e)};}})()";
}

export function buildTgDeleteGuardDrainInjection(): string {
  // 轻量 drain：不要每次重注入整包 defs（易吞错、也易干扰已挂监听）
  return (
    "(function(){try{" +
    "var s=window.__hxTgDeleteGuard;if(!s)return[];" +
    "var out=(s.events||[]).slice();s.events=[];s.pendingAlertCount=0;return out;" +
    "}catch(e){return[];}})()"
  );
}

export function buildTgDeleteGuardStatusInjection(): string {
  return "(function(){try{" + buildTgDeleteGuardDefs() + "\nreturn getTgDeleteGuardStatus();}catch(e){return{ok:false,error:String(e&&e.message||e)};}})()";
}
