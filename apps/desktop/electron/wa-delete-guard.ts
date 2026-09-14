/**
 * WhatsApp Delete Guard（最小闭环）
 *
 * 状态机：
 * 1) pointerdown/contextmenu 锁定消息 → pendingDeleteMessage / bodyById
 * 2) 点垃圾桶或菜单「删除」→ 快照 pendingCandidates，放行（让确认框出现）
 * 3) MutationObserver 发现确认框 → 在 dialog 上挂 capture
 * 4) 最终确认按钮 pointerdown/mousedown/click(capture)
 *    → 只用缓存正文做 /\d/；命中则 prevent* + 弹窗 + L3 事件
 *
 * 注入：Main executeJavaScript（非 preload）。不在 DOM 消失后再判断。
 */

import { localizeInjectionSource } from "./ui-locale.js";

export const WA_DELETE_GUARD_VERSION = "wa-delete-guard-1.7.5";
export const DELETE_GUARD_RULE_ID = "seed_l3_delete_has_digit";
export const DELETE_GUARD_REASON = "违规删除";
export const DELETE_GUARD_POPUP_TEXT = "涉嫌敏感内容，不允许删除";
export const DELETE_CHAT_RULE_ID = "seed_l3_delete_chat";
export const CLEAR_CHAT_RULE_ID = "seed_l3_clear_chat";
export const DELETE_CHAT_REASON = "违规删除聊天";
export const CLEAR_CHAT_REASON = "违规清空聊天";
export const CHAT_OP_DENIED_POPUP_TEXT = "当前权限不能执行该功能";
export const LEAVE_GROUP_RULE_ID = "seed_l3_leave_group";
export const LEAVE_GROUP_REASON = "进行退群操作";
export const PENDING_EXPIRE_MS = 30_000;
/** 正式模式：仅正文含数字才拦截；硬拦仅用于诊断 */
export const HARD_BLOCK_ALL_FINAL_DELETE = false;

export type DeleteGuardCtx = {
  user_id?: string;
  role?: string;
  tenant_id?: string;
  account_env_id?: string;
  conversation_fingerprint_hash?: string;
  /** true=放开删除限制（消息+聊天操作均不拦） */
  delete_unrestricted?: boolean;
};

export type PendingDeleteMessage = {
  messageId: string;
  text: string;
  direction: "incoming" | "outgoing" | "unknown";
  time: string;
  chatName: string;
  capturedAt: number;
};

export type DeleteGuardEvent = {
  platform: "whatsapp";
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

type PendingChatTarget = { name: string; capturedAt: number };

type DeleteGuardStore = {
  version: string;
  enabled: boolean;
  ctx: DeleteGuardCtx;
  events: DeleteGuardEvent[];
  pendingAlertCount: number;
  bodyById: Record<string, string>;
  pendingDeleteMessage: PendingDeleteMessage | null;
  pendingCandidates: PendingDeleteMessage[];
  pendingCandidatesAt: number;
  pendingChatTarget: PendingChatTarget | null;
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

export function textHasDigit(text: string): boolean {
  return /\d/.test(String(text || ""));
}

/** 多条含数字正文拼进 trigger_text（≤4096） */
export function joinDeleteGuardTriggerTexts(texts: string[]): string {
  const parts = texts.map((t) => String(t || "").trim()).filter(Boolean);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0].slice(0, 4096);
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const chunk = "[" + (i + 1) + "] " + parts[i];
    const next = out ? out + "\n" + chunk : chunk;
    if (next.length > 4096) {
      const remain = 4096 - (out ? out.length + 1 : 0);
      if (remain > 24) out = out ? out + "\n" + chunk.slice(0, remain) : chunk.slice(0, 4096);
      break;
    }
    out = next;
  }
  return out;
}

/** 最终确认删除文案（中英）；取消不算 */
export function isFinalDeleteConfirmLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/^(取消|cancel)$/i.test(text)) return false;
  if (/取消|cancel/i.test(text) && !/删除|delete/i.test(text)) return false;
  const lower = text.toLowerCase();
  // 注意：裸 "Delete" 是菜单/垃圾桶入口，不是最终确认
  if (/\bdelete\s+for\s+(me|everyone|all)\b/.test(lower)) return true;
  // WA 中文确认钮常见「从我这里删除」（不是「从我这端删除」）
  if (/从我这[里儿端边]删除|从我这一端删除/.test(text)) return true;
  if (/为(我|大家|所有人)删除/.test(text)) return true;
  if (/给所有人删除|对所有人删除|对我删除|为我删除|为所有人删除/.test(text)) return true;
  if (/从所有人的聊天中删除/.test(text)) return true;
  return false;
}

/** 菜单/入口「删除」文案（打开确认框，不在此拦截） */
export function isDeleteEntryLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (isWaClearChatLabel(text) || isWaDeleteChatLabel(text) || isWaLeaveGroupLabel(text)) return false;
  if (isFinalDeleteConfirmLabel(text)) return false;
  // 确认框文案绝不当入口（防止漏匹配时被 /删除/ 放行）
  if (/从我这|对所有人删除|给所有人删除|为所有人删除|delete\s+for\s+/i.test(text)) return false;
  const lower = text.toLowerCase();
  if (/^delete(\s+message)?$/i.test(text)) return true;
  if (/\bdelete\s+message\b/.test(lower)) return true;
  if (/^删除$/.test(text) || /删除消息/.test(text) || /撤回/.test(text)) return true;
  if (/删除/.test(text) && !/是否删除|要删除消息/.test(text)) return true;
  return false;
}

/** 会话列表：清空聊天 */
export function isWaClearChatLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/^清空聊天$/.test(text) || /^clear\s+chat$/i.test(text)) return true;
  if (/清空聊天|clear\s+chat/i.test(text) && text.length < 40) return true;
  return false;
}

/** 会话列表：删除聊天 */
export function isWaDeleteChatLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (isWaLeaveGroupLabel(text)) return false;
  if (/^删除聊天$/.test(text) || /^delete\s+chat$/i.test(text)) return true;
  if (/删除聊天|delete\s+chat/i.test(text) && text.length < 40) return true;
  return false;
}

/** Exit group / Leave group / 退出群组 / 退出并从我这端删除（菜单或确认钮） */
export function isWaLeaveGroupLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/^(取消|cancel)$/i.test(text)) return false;
  // 弹窗标题不算按钮：「要退出群组“…​”吗？」
  if (/^要退出群组/.test(text)) return false;
  if (/^(exit|leave)\s+group\?/i.test(text)) return false;
  // 精确确认钮
  if (/^exit\s+group$/i.test(text) || /^leave\s+group$/i.test(text)) return true;
  if (/^退出群组$/.test(text) || /^离开群组$/.test(text) || /^退出群聊$/.test(text)) return true;
  if (/^退出并从我这端删除$/.test(text) || /^退出并删除$/.test(text)) return true;
  if (/^leave\s+and\s+delete(\s+for\s+me)?$/i.test(text)) return true;
  if (/^exit\s+and\s+delete(\s+for\s+me)?$/i.test(text)) return true;
  // 短文案含退群（避免整段弹窗 innerText 误伤：仅 ≤64）
  if (text.length <= 64) {
    if (/exit\s+group|leave\s+group/i.test(text)) return true;
    if (/leave\s+and\s+delete|exit\s+and\s+delete/i.test(text)) return true;
    if (/(退出群组|离开群组|退出群聊|退出并从我这端删除|退出并删除)/.test(text)) return true;
  }
  return false;
}

/** Exit group? / 要退出群组「…」吗？ */
export function isWaLeaveGroupDialogText(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/exit\s+group/i.test(text) || /leave\s+group/i.test(text)) return true;
  if (/要退出群组|退出群组|离开群组|退出群聊|离开群聊/.test(text)) return true;
  if (/leave\s+and\s+delete|exit\s+and\s+delete/i.test(text)) return true;
  if (/退出并从我这端删除/.test(text)) return true;
  return false;
}

export function isWaLeaveGroupDialog(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const text = String((el.innerText || el.textContent || "") as string).slice(0, 480);
  if (!text) return false;
  return isWaLeaveGroupDialogText(text);
}

/**
 * 从点击目标向上找短文案退群钮。
 * WA 弹层父级常带 data-testid/aria-label，closestControl 会拿到整段弹窗文案导致漏匹配。
 */
function resolveWaLeaveLabelFromTarget(target: EventTarget | null): string {
  if (!target || !(target instanceof Element)) return "";
  let el: Element | null = target;
  for (let i = 0; i < 16 && el; i++) {
    let isControl = false;
    try {
      isControl = el.matches(
        'button,[role="button"],[role="menuitem"],[role="option"],div[tabindex],span[role="button"]'
      );
    } catch {
      isControl = false;
    }
    const aria = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    const title = (el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    let ownText = "";
    try {
      const raw = (((el as HTMLElement).innerText || el.textContent || "") as string)
        .replace(/\s+/g, " ")
        .trim();
      // 只认短控件文案；整段弹窗（含举报/取消等）跳过
      if (raw.length > 0 && raw.length <= 64) ownText = raw;
    } catch {
      /* */
    }
    // 自身短文案优先（点在「退出群组」文字节点上）
    if (ownText && isWaLeaveGroupLabel(ownText)) return ownText;
    // aria/title 仅在可点击控件上认，避免父级弹窗 aria 误报
    if (isControl) {
      for (const candidate of [aria, title]) {
        if (candidate && isWaLeaveGroupLabel(candidate)) return candidate;
      }
    }
    el = el.parentElement;
  }
  return "";
}

function findWaLeaveGroupDialogFrom(target: Element | null): HTMLElement | null {
  if (!target) return null;
  let el: Element | null = target;
  for (let i = 0; i < 16 && el; i++) {
    if (el instanceof HTMLElement && isWaLeaveGroupDialog(el)) return el;
    el = el.parentElement;
  }
  try {
    const nodes = Array.from(
      document.querySelectorAll('[role="dialog"], [data-animate-modal-popup="true"], .x1n2onr6')
    ) as HTMLElement[];
    for (const node of nodes) {
      if (isWaLeaveGroupDialog(node)) return node;
    }
  } catch {
    /* */
  }
  return null;
}

function isDeleteUnrestricted(store?: DeleteGuardStore): boolean {
  const s = store || ensureStore();
  return s.ctx?.delete_unrestricted === true;
}

/** @deprecated 兼容旧测试：入口或最终确认都算删除相关 */
export function isDeleteActionLabel(raw: string): boolean {
  return isFinalDeleteConfirmLabel(raw) || isDeleteEntryLabel(raw);
}

function ensureStore(): DeleteGuardStore {
  const w = window as unknown as { __hxDeleteGuard?: DeleteGuardStore };
  if (!w.__hxDeleteGuard) {
    w.__hxDeleteGuard = {
      version: WA_DELETE_GUARD_VERSION,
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
  const store = w.__hxDeleteGuard;
  if (!store.pendingCandidates) store.pendingCandidates = [];
  if (!store.hookedDialogs) store.hookedDialogs = new WeakSet();
  if (typeof store.missPendingCount !== "number") store.missPendingCount = 0;
  if (store.pendingChatTarget === undefined) (store as DeleteGuardStore).pendingChatTarget = null;
  return store;
}

function findWaBubble(el: Element | null): HTMLElement | null {
  if (!el || !(el instanceof Element)) return null;
  const bubble = el.closest('[data-testid="msg-container"],[data-id]') as HTMLElement | null;
  if (!bubble) return null;
  if (!bubble.closest("#main")) return null;
  return bubble;
}

function isHxChromeNode(node: Element): boolean {
  try {
    if (node.hasAttribute("data-hx-ui")) return true;
    if (node.hasAttribute("data-hx-translated")) return true;
    if (node.hasAttribute("data-hx-translation-divider")) return true;
    if (node.hasAttribute("data-hx-translation-controls")) return true;
    if (node.hasAttribute("data-hx-translation-failure")) return true;
    if (node.hasAttribute("data-hx-translation-same-lang")) return true;
    if (node.hasAttribute("data-hx-language-low-confidence")) return true;
    if (node.hasAttribute("data-hx-original-collapse-actions")) return true;
    if (node.hasAttribute("data-hx-original-expand-button")) return true;
    if (node.hasAttribute("data-hx-original-collapse-button")) return true;
    if (node.hasAttribute("data-hx-original-collapse-ellipsis")) return true;
    if (node.hasAttribute("data-hx-quote-translation-slot")) return true;
    if (node.hasAttribute("data-hx-delete-guard-dialog")) return true;
  } catch {
    /* */
  }
  return false;
}

/** 读取气泡原文（排除译文/UI chrome） */
export function readWaBubbleOriginalText(bubble: Element): string {
  try {
    const working = bubble.cloneNode(true) as HTMLElement;
    working
      .querySelectorAll(
        [
          "[data-hx-ui]",
          "[data-hx-translated]",
          "[data-hx-translation-divider]",
          "[data-hx-translation-controls]",
          "[data-hx-translation-failure]",
          "[data-hx-translation-same-lang]",
          "[data-hx-language-low-confidence]",
          "[data-hx-original-collapse-actions]",
          "[data-hx-original-expand-button]",
          "[data-hx-original-collapse-button]",
          "[data-hx-original-collapse-ellipsis]",
          "[data-hx-quote-translation-slot]",
          '[data-testid="quoted-message"]',
          '[data-testid="msg-meta"]',
          "time"
        ].join(",")
      )
      .forEach((n) => n.remove());
    const leaves = Array.from(
      working.querySelectorAll('span.selectable-text, [data-testid="msg-text"]')
    ) as HTMLElement[];
    const topLeaves = leaves.filter(
      (el) => !leaves.some((other) => other !== el && other.contains(el))
    );
    if (topLeaves.length) {
      return topLeaves
        .map((el) => (el.innerText != null ? el.innerText : el.textContent) || "")
        .map((part) => part.replace(/\u200b/g, "").trim())
        .filter(Boolean)
        .join("\n")
        .trim();
    }
    return ((working.innerText || working.textContent || "") as string).replace(/\u200b/g, "").trim();
  } catch {
    return "";
  }
}

function detectMessageDirection(bubble: HTMLElement): "incoming" | "outgoing" | "unknown" {
  try {
    if (bubble.classList.contains("message-out") || bubble.closest(".message-out")) return "outgoing";
    if (bubble.classList.contains("message-in") || bubble.closest(".message-in")) return "incoming";
    const id = bubble.getAttribute("data-id") || "";
    if (/^true_/.test(id)) return "outgoing";
    if (/^false_/.test(id)) return "incoming";
  } catch {
    /* */
  }
  return "unknown";
}

function extractMessageTime(bubble: HTMLElement): string {
  try {
    const timeEl =
      (bubble.querySelector("time") as HTMLElement | null) ||
      (bubble.querySelector("[data-pre-plain-text]") as HTMLElement | null);
    if (!timeEl) return "";
    return (
      timeEl.getAttribute("datetime") ||
      timeEl.getAttribute("data-pre-plain-text") ||
      ((timeEl.innerText || timeEl.textContent || "") as string).trim() ||
      ""
    ).slice(0, 120);
  } catch {
    return "";
  }
}

function getCurrentChatName(): string {
  try {
    const header = document.querySelector("#main header") as HTMLElement | null;
    if (!header) return "";
    const info =
      (header.querySelector('[data-testid="conversation-info-header"]') as HTMLElement | null) || header;
    // 优先可见标题（可能已脱敏），避免只靠 title 属性拿不到
    const titleSpan =
      (info.querySelector('[data-testid="conversation-info-header"] span[dir="auto"]') as HTMLElement | null) ||
      (info.querySelector("span[dir='auto']") as HTMLElement | null) ||
      (info.querySelector("[title]") as HTMLElement | null);
    const visible = ((titleSpan?.innerText || titleSpan?.textContent || "") as string)
      .replace(/\s+/g, " ")
      .trim();
    if (visible) return visible.slice(0, 160);
    const fromTitle = (titleSpan?.getAttribute("title") || "").trim();
    if (fromTitle) return fromTitle.slice(0, 160);
    const line = ((info.innerText || info.textContent || "") as string)
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)[0];
    return (line || "").slice(0, 160);
  } catch {
    return "";
  }
}

/** 当前会话：群聊 / 单聊（尽量用 Store，失败再 DOM 兜底） */
export function detectWaChatKind(): "group" | "direct" | "unknown" {
  try {
    const w = window as unknown as {
      require?: (name: string) => { Chat?: { getActive?: () => unknown; getModelsArray?: () => unknown[] } };
      Store?: { Chat?: { getActive?: () => unknown; getModelsArray?: () => unknown[] } };
    };
    let chat: Record<string, unknown> | null = null;
    try {
      const collections = typeof w.require === "function" ? w.require("WAWebCollections") : null;
      const Chat = (collections && collections.Chat) || w.Store?.Chat;
      if (Chat && typeof Chat.getActive === "function") {
        chat = (Chat.getActive() as Record<string, unknown>) || null;
      }
      if (!chat && Chat && typeof Chat.getModelsArray === "function") {
        const models = Chat.getModelsArray() || [];
        for (let i = models.length - 1; i >= 0; i--) {
          const m = models[i] as Record<string, unknown> | null;
          if (m && (m.active === true || m.__x_active === true)) {
            chat = m;
            break;
          }
        }
      }
    } catch {
      /* */
    }
    if (chat) {
      if (chat.isGroup === true || chat.__x_isGroup === true) return "group";
      const attrs = (chat.attributes || chat.__x_attributes) as Record<string, unknown> | undefined;
      if (attrs && attrs.isGroup === true) return "group";
      const rawId = chat.id;
      let id = "";
      if (typeof rawId === "string") id = rawId;
      else if (rawId && typeof rawId === "object") {
        const o = rawId as Record<string, unknown>;
        if (typeof o._serialized === "string") id = o._serialized;
        else if (typeof o.user === "string" && typeof o.server === "string") id = o.user + "@" + o.server;
      }
      if (/@g\.us$/i.test(id) || /@newsletter$/i.test(id)) return "group";
      if (/@c\.us$/i.test(id) || /@s\.whatsapp\.net$/i.test(id) || /@lid$/i.test(id)) return "direct";
      if (chat.isGroup === false || chat.__x_isGroup === false) return "direct";
    }
  } catch {
    /* */
  }
  try {
    const msgId =
      (
        document.querySelector('#main [data-id*="@g.us"]') ||
        document.querySelector('#main [data-id*="@newsletter"]')
      )?.getAttribute("data-id") || "";
    if (/@g\.us|@newsletter/i.test(msgId)) return "group";
    const header = document.querySelector("#main header") as HTMLElement | null;
    const sub = String((header?.innerText || header?.textContent || "") as string);
    if (/\d+\s*(位成员|位参与者|participants?|members?)/i.test(sub)) return "group";
    if (/点击查看群组信息|点击以查看群组信息|Group info|Click for group info/i.test(sub)) return "group";
    if (/在线|last seen|点击查看联系人信息|Click for contact info/i.test(sub)) return "direct";
    if (document.querySelector('#main [data-id*="@c.us"], #main [data-id*="@s.whatsapp.net"]')) return "direct";
  } catch {
    /* */
  }
  return "unknown";
}

export function waChatKindLabel(kind: "group" | "direct" | "unknown"): string {
  if (kind === "group") return "群聊";
  if (kind === "direct") return "单聊";
  return "未知会话";
}

/** 侧栏当前选中会话名（菜单点在 portal 上时兜底） */
function readSelectedWaChatListName(): string {
  try {
    const selected =
      (document.querySelector(
        '#pane-side [aria-selected="true"], #pane-side [aria-current="true"], #pane-side [data-selected="true"]'
      ) as HTMLElement | null) || null;
    const row = findWaChatListRow(selected) || selected;
    const name = readWaChatListName(row);
    if (name) return name;
  } catch {
    /* */
  }
  return "";
}

function formatWaChatOpTrigger(kind: "delete_chat" | "clear_chat", chatName: string): string {
  const name = String(chatName || "").trim() || "[unknown-chat]";
  const op = kind === "clear_chat" ? "清空聊天" : "删除聊天";
  const type = waChatKindLabel(detectWaChatKind());
  return (op + "｜" + type + "｜对方：" + name).slice(0, 4096);
}

/** 违规删除消息：会话类型 + 对方 + 含数字正文 */
function formatWaDeleteBlockedTrigger(chatName: string, text: string): string {
  const name = String(chatName || "").trim() || "[unknown-chat]";
  const body = String(text || "").trim();
  const type = waChatKindLabel(detectWaChatKind());
  const head = "违规删除｜" + type + "｜对方：" + name;
  if (!body) return head.slice(0, 4096);
  return (head + "\n" + body).slice(0, 4096);
}

function extractPendingFromBubble(bubble: HTMLElement): PendingDeleteMessage | null {
  const store = ensureStore();
  const messageId = bubble.getAttribute("data-id") || "";
  let text = readWaBubbleOriginalText(bubble).trim();
  if (!text && messageId) text = (store.bodyById[messageId] || "").trim();
  if (messageId && text) store.bodyById[messageId] = text;
  if (!text && !messageId) return null;
  const keys = Object.keys(store.bodyById);
  if (keys.length > 400) {
    keys.slice(0, keys.length - 300).forEach((k) => {
      delete store.bodyById[k];
    });
  }
  return {
    messageId,
    text,
    direction: detectMessageDirection(bubble),
    time: extractMessageTime(bubble),
    chatName: getCurrentChatName(),
    capturedAt: Date.now()
  };
}

function clearPending(): void {
  const store = ensureStore();
  store.pendingDeleteMessage = null;
  store.pendingCandidates = [];
  store.pendingCandidatesAt = 0;
}

function rememberPendingMessage(bubble: HTMLElement | null): void {
  if (!bubble) return;
  const info = extractPendingFromBubble(bubble);
  if (!info) return;
  const store = ensureStore();
  store.pendingDeleteMessage = info;
}

function isWaBubbleSelected(bubble: HTMLElement): boolean {
  try {
    if (bubble.getAttribute("aria-selected") === "true") return true;
    if (bubble.getAttribute("data-selected") === "true") return true;
    if (/\bselected\b/i.test(bubble.className || "")) return true;
    if (
      bubble.querySelector(
        [
          'input[type="checkbox"]:checked',
          '[aria-checked="true"]',
          '[data-testid*="checkbox"][aria-checked="true"]',
          'span[data-icon="checkbox-round-checked"]',
          'span[data-icon="checkbox-circle-checked"]',
          '[data-testid="visual-checkbox"][data-checked="true"]'
        ].join(",")
      )
    ) {
      return true;
    }
    let node: HTMLElement | null = bubble.parentElement;
    for (let depth = 0; depth < 5 && node; depth++) {
      if (node.id === "main" || node.getAttribute("data-testid") === "conversation-panel-messages") break;
      const checked = node.querySelector(
        ':scope > [aria-checked="true"], :scope > [role="checkbox"][aria-checked="true"], :scope > input[type="checkbox"]:checked, :scope > span[data-icon*="checkbox"][data-icon*="checked"], :scope > div > [aria-checked="true"]'
      );
      if (checked) {
        const msgs = node.querySelectorAll('[data-testid="msg-container"], [data-id]');
        if (msgs.length <= 1) return true;
        if (checked.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
        if (bubble.contains(checked) || checked.contains(bubble)) return true;
      }
      node = node.parentElement;
    }
  } catch {
    /* */
  }
  return false;
}

function collectSelectedPending(store: DeleteGuardStore): PendingDeleteMessage[] {
  const out: PendingDeleteMessage[] = [];
  const seen: Record<string, boolean> = {};
  const push = (info: PendingDeleteMessage | null) => {
    if (!info || !info.text) return;
    const key = info.messageId || info.text;
    if (!key || seen[key]) return;
    seen[key] = true;
    out.push(info);
  };
  try {
    const bubbles = Array.from(
      document.querySelectorAll('#main [data-testid="msg-container"], #main [data-id]')
    ) as HTMLElement[];
    for (const bubble of bubbles) {
      if (!isWaBubbleSelected(bubble)) continue;
      push(extractPendingFromBubble(bubble));
    }
  } catch {
    /* */
  }
  if (!out.length) {
    try {
      const checks = Array.from(
        document.querySelectorAll(
          [
            '#main [aria-checked="true"]',
            '#main [role="checkbox"][aria-checked="true"]',
            '#main input[type="checkbox"]:checked',
            '#main span[data-icon="checkbox-round-checked"]',
            '#main span[data-icon="checkbox-circle-checked"]',
            '#main span[data-icon*="checkbox"][data-icon*="checked"]'
          ].join(",")
        )
      ) as HTMLElement[];
      for (const check of checks) {
        if (check.closest("[data-hx-ui],[data-hx-delete-guard-dialog]")) continue;
        let bubble =
          (check.closest('[data-testid="msg-container"],[data-id]') as HTMLElement | null) || null;
        if (!bubble) {
          let p: HTMLElement | null = check.parentElement;
          for (let i = 0; i < 6 && p; i++) {
            bubble = p.querySelector('[data-testid="msg-container"],[data-id]') as HTMLElement | null;
            if (bubble) break;
            p = p.parentElement;
          }
        }
        if (bubble) push(extractPendingFromBubble(bubble));
      }
    } catch {
      /* */
    }
  }
  if (!out.length && store.pendingDeleteMessage && store.pendingDeleteMessage.text) {
    const age = Date.now() - store.pendingDeleteMessage.capturedAt;
    if (age <= PENDING_EXPIRE_MS) push(store.pendingDeleteMessage);
  }
  return out;
}

/** 入口动作（垃圾桶/菜单删除）时快照；确认框只用这份缓存 */
export function snapshotPendingCandidates(): PendingDeleteMessage[] {
  const store = ensureStore();
  const list = collectSelectedPending(store);
  store.pendingCandidates = list.slice();
  store.pendingCandidatesAt = Date.now();
  if (list.length === 1) store.pendingDeleteMessage = list[0];
  return list;
}

export function getPendingDeleteMessages(): PendingDeleteMessage[] {
  const store = ensureStore();
  const now = Date.now();
  if (store.pendingCandidates && store.pendingCandidates.length) {
    if (now - (store.pendingCandidatesAt || 0) <= PENDING_EXPIRE_MS) {
      return store.pendingCandidates.slice();
    }
  }
  if (store.pendingDeleteMessage) {
    if (now - store.pendingDeleteMessage.capturedAt <= PENDING_EXPIRE_MS) {
      return [store.pendingDeleteMessage];
    }
    store.pendingDeleteMessage = null;
  }
  return [];
}

/** 兼容旧 API：返回 {id,text} */
export function collectWaDeleteCandidateTexts(): { id: string; text: string }[] {
  return getPendingDeleteMessages().map((m) => ({ id: m.messageId, text: m.text }));
}

function controlLabel(el: Element): string {
  const aria = (el.getAttribute("aria-label") || "").trim();
  const title = (el.getAttribute("title") || "").trim();
  const testId = (el.getAttribute("data-testid") || "").trim();
  const text = (((el as HTMLElement).innerText || el.textContent || "") as string).replace(/\s+/g, " ").trim();
  return aria || title || text.slice(0, 160) || testId;
}

function closestControl(target: EventTarget | null): Element | null {
  if (!target || !(target instanceof Element)) return null;
  return (
    (target.closest(
      'button,[role="button"],[role="menuitem"],[data-testid],[aria-label],span[data-icon],div[tabindex]'
    ) as Element | null) || target
  );
}

/** 多选底栏垃圾桶（无文字） */
export function isTrashToolbarControl(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (target.closest("[data-hx-delete-guard-dialog]")) return false;
  const host = closestControl(target);
  if (!host) return false;
  const label = controlLabel(host);
  // 最终确认文案优先排除（Delete for me 等）
  if (isFinalDeleteConfirmLabel(label)) return false;
  try {
    const testId = (host.getAttribute("data-testid") || "").toLowerCase();
    if (testId.includes("delete") || testId.includes("trash")) return true;
    const icon = host.getAttribute("data-icon") || "";
    if (/^(delete|trash|garbage)/i.test(icon)) return true;
    if (
      host.querySelector(
        'span[data-icon="delete"],span[data-icon="trash"],[data-icon="delete"],[data-icon="trash"]'
      )
    ) {
      return true;
    }
    // aria-label=Delete + 删除图标 → 入口垃圾桶
    if (/^(delete|trash)$/i.test(label) && host.querySelector("svg, span[data-icon]")) return true;
    const bar = host.closest(
      "header, footer, [data-testid*='action'], [data-testid*='toolbar'], [data-testid*='selection']"
    );
    if (bar) {
      const barText = ((bar as HTMLElement).innerText || "").slice(0, 100);
      if (/已选|selected/i.test(barText)) {
        if (host.querySelector("svg, span[data-icon]")) return true;
        if (/delete|trash|删除/i.test(label)) return true;
      }
    }
  } catch {
    /* */
  }
  return false;
}

export function isWaDeleteControl(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (target.closest("[data-hx-delete-guard-dialog]")) return false;
  if (isTrashToolbarControl(target)) return true;
  const host = closestControl(target);
  if (!host) return false;
  const label = controlLabel(host);
  return isFinalDeleteConfirmLabel(label) || isDeleteEntryLabel(label);
}

function isCancelLabel(raw: string): boolean {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  // 纯取消
  if (/^(取消|cancel)$/i.test(text)) return true;
  // 含取消且不含删除语义
  if (/取消|cancel/i.test(text) && !/删除|delete/i.test(text)) return true;
  return false;
}

function isCancelControl(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  const host =
    (target.closest("button,[role='button'],[role='menuitem'],div[tabindex]") as Element | null) || target;
  const label = controlLabel(host);
  if (isCancelLabel(label)) return true;
  try {
    const own = (((host as HTMLElement).innerText || host.textContent || "") as string)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
    if (isCancelLabel(own)) return true;
  } catch {
    /* */
  }
  return false;
}

function isDeleteConfirmDialog(el: HTMLElement): boolean {
  const text = String((el.innerText || el.textContent || "") as string).slice(0, 280);
  if (!text) return false;
  if (/是否删除消息|要删除消息吗|delete\s+message\??/i.test(text)) return true;
  if (
    /从我这[里儿端边]删除|从我这一端删除|给所有人删除|对所有人删除|delete\s+for\s+me|delete\s+for\s+everyone/i.test(
      text
    )
  ) {
    return true;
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

function showBlockDialog(message?: string): void {
  const store = ensureStore();
  const bodyText = message || DELETE_GUARD_POPUP_TEXT;
  try {
    if (store.blockOverlayEl && store.blockOverlayEl.isConnected) {
      const body = store.blockOverlayEl.querySelector("[data-hx-delete-guard-body]");
      if (body) body.textContent = bodyText;
      store.blockOverlayEl.style.display = "flex";
      return;
    }
  } catch {
    /* */
  }
  const overlay = document.createElement("div");
  overlay.setAttribute("data-hx-delete-guard-dialog", "1");
  overlay.setAttribute("data-hx-ui", "1");
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;" +
    "background:rgba(15,23,42,0.45);padding:16px;box-sizing:border-box;";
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
  btn.addEventListener("click", () => {
    try {
      overlay.remove();
      store.blockOverlayEl = null;
    } catch {
      /* */
    }
  });
  panel.appendChild(title);
  panel.appendChild(body);
  panel.appendChild(btn);
  overlay.appendChild(panel);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      try {
        overlay.remove();
        store.blockOverlayEl = null;
      } catch {
        /* */
      }
    }
  });
  document.documentElement.appendChild(overlay);
  store.blockOverlayEl = overlay;
}

function enqueueBlocked(text: string, messageId: string, digitHitCount = 1): void {
  const store = ensureStore();
  const ctx = store.ctx || {};
  const chatName =
    resolveWaChatTargetName() ||
    store.pendingDeleteMessage?.chatName ||
    (store.pendingCandidates || []).find((m) => m.chatName)?.chatName ||
    store.lastChatName ||
    "";
  const snippet = formatWaDeleteBlockedTrigger(chatName, text);
  const risk = "del_" + hashStr(messageId + "|" + snippet);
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
  const ev: DeleteGuardEvent = {
    platform: "whatsapp",
    source: "desktop_delete_guard",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash:
      ctx.conversation_fingerprint_hash || hashStr("wa-delete|" + (ctx.account_env_id || "unknown")),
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

function findWaChatListRow(el: Element | null): HTMLElement | null {
  if (!el || !(el instanceof Element)) return null;
  const row = el.closest(
    '[data-testid="cell-frame-container"], [data-testid="list-item-container"], #pane-side [role="listitem"], #pane-side [tabindex]'
  ) as HTMLElement | null;
  return row;
}

function readWaChatListName(row: HTMLElement | null): string {
  if (!row) return "";
  try {
    // 优先可见标题（脱敏后的展示名）
    const titleEl = row.querySelector(
      '[data-testid="cell-frame-title"], span[dir="auto"]'
    ) as HTMLElement | null;
    const visible = ((titleEl?.innerText || titleEl?.textContent || "") as string)
      .replace(/\s+/g, " ")
      .trim();
    if (visible) return visible.slice(0, 160);
    const titled = row.querySelector("[title]");
    const fromTitle = (titled?.getAttribute("title") || "").trim();
    if (fromTitle) return fromTitle.slice(0, 160);
    return "";
  } catch {
    return "";
  }
}

function rememberWaChatListTarget(el: Element | null): void {
  const row = findWaChatListRow(el);
  const name =
    readWaChatListName(row) || getCurrentChatName() || readSelectedWaChatListName() || "";
  if (!name) return;
  const store = ensureStore();
  store.pendingChatTarget = { name, capturedAt: Date.now() };
  store.lastChatName = name;
}

function resolveWaChatTargetName(): string {
  const store = ensureStore();
  const pending = store.pendingChatTarget;
  if (pending && Date.now() - pending.capturedAt <= PENDING_EXPIRE_MS && pending.name) {
    return pending.name;
  }
  const current = getCurrentChatName() || readSelectedWaChatListName() || "";
  if (current) {
    store.lastChatName = current;
    return current;
  }
  return store.lastChatName || "";
}

function enqueueChatOpBlocked(kind: "delete_chat" | "clear_chat", chatName: string): void {
  const store = ensureStore();
  const ctx = store.ctx || {};
  const snippet = formatWaChatOpTrigger(kind, chatName);
  const ruleId = kind === "clear_chat" ? CLEAR_CHAT_RULE_ID : DELETE_CHAT_RULE_ID;
  const reason = kind === "clear_chat" ? CLEAR_CHAT_REASON : DELETE_CHAT_REASON;
  const policyAction = kind === "clear_chat" ? "block_clear_chat" : "block_delete_chat";
  const risk = "wachat_" + kind + "_" + hashStr(snippet);
  const now = Date.now();
  const last = store.lastAlertAtByKey[risk] || 0;
  if (now - last < 30_000) {
    store.blockedCount++;
    return;
  }
  store.lastAlertAtByKey[risk] = now;
  const ev: DeleteGuardEvent = {
    platform: "whatsapp",
    source: "desktop_delete_guard",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash:
      ctx.conversation_fingerprint_hash || hashStr("wa-chat-op|" + (ctx.account_env_id || "unknown") + "|" + snippet),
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

function handleWaChatOpAttempt(ev: Event, kind: "delete_chat" | "clear_chat"): boolean {
  const store = ensureStore();
  if (!store.enabled) return false;
  if (isDeleteUnrestricted(store)) return false;
  stopEvent(ev);
  const name = resolveWaChatTargetName();
  enqueueChatOpBlocked(kind, name);
  store.pendingChatTarget = null;
  showBlockDialog(CHAT_OP_DENIED_POPUP_TEXT);
  return true;
}

/** 退群：放行 WA 原生操作，仅上报 L3 告警（可推频道） */
function enqueueWaLeaveGroupAlert(chatName: string): void {
  const store = ensureStore();
  const ctx = store.ctx || {};
  const name = String(chatName || "").trim() || "[unknown-chat]";
  const snippet = ("进行退群操作｜群聊｜对方：" + name).slice(0, 4096);
  const risk = "waleave_" + hashStr(snippet);
  const now = Date.now();
  const last = store.lastAlertAtByKey[risk] || 0;
  const lastAny = store.lastAlertAtByKey["waleave_gesture"] || 0;
  if (now - last < 30_000) return;
  if (now - lastAny < 2_500) return;
  store.lastAlertAtByKey[risk] = now;
  store.lastAlertAtByKey["waleave_gesture"] = now;
  const ev: DeleteGuardEvent = {
    platform: "whatsapp",
    source: "desktop_delete_guard",
    user_id: ctx.user_id || "unknown",
    role: ctx.role || "Agent",
    tenant_id: ctx.tenant_id || "unknown",
    account_env_id: ctx.account_env_id || "unknown",
    conversation_fingerprint_hash:
      ctx.conversation_fingerprint_hash ||
      hashStr("wa-leave|" + (ctx.account_env_id || "unknown") + "|" + snippet),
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

function handleWaLeaveGroupAttempt(ev: Event): boolean {
  const store = ensureStore();
  if (!store.enabled) return false;
  // click / pointerup：覆盖部分环境；手势去重防双报
  if (ev.type !== "click" && ev.type !== "pointerup") return false;
  const name = resolveWaChatTargetName();
  enqueueWaLeaveGroupAlert(name);
  store.pendingChatTarget = null;
  return true;
}

/** 解析待删列表；返回全部含数字正文（多选汇总） */
function resolveDigitPendingForAlert(): {
  messageId: string;
  text: string;
  digitHitCount: number;
  anyPendingText: boolean;
} {
  const store = ensureStore();
  let list = getPendingDeleteMessages();
  if (!list.length || !list.some((m) => m.text)) {
    list = snapshotPendingCandidates();
  }
  if (!list.length || !list.some((m) => m.text)) {
    list = collectSelectedPending(store);
  }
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

/** 最终确认：硬拦模式直接阻止；否则仅含数字正文时拦（多条则汇总 trigger_text） */
function handleFinalDeleteAttempt(ev: Event): boolean {
  const store = ensureStore();
  if (!store.enabled) return false;
  if (isDeleteUnrestricted(store)) return false;
  // 确认瞬间再采一次（刚登录时入口快照可能尚未落到 bodyById）
  try {
    snapshotPendingCandidates();
  } catch {
    /* */
  }
  const resolved = resolveDigitPendingForAlert();
  if (HARD_BLOCK_ALL_FINAL_DELETE) {
    stopEvent(ev);
    showBlockDialog(DELETE_GUARD_POPUP_TEXT);
    enqueueBlocked(resolved.text || "[wa-hardblock]", resolved.messageId || "unknown", resolved.digitHitCount || 1);
    clearPending();
    return true;
  }
  if (!resolved.anyPendingText) {
    store.missPendingCount++;
    return false;
  }
  if (!resolved.text || !resolved.digitHitCount) return false;
  stopEvent(ev);
  showBlockDialog(DELETE_GUARD_POPUP_TEXT);
  enqueueBlocked(resolved.text, resolved.messageId, resolved.digitHitCount);
  clearPending();
  return true;
}

function labelLooksLikeFinalDelete(label: string): boolean {
  if (isCancelLabel(label)) return false;
  if (isFinalDeleteConfirmLabel(label)) return true;
  if (/从我这[里儿端边]删除|从我这一端删除/.test(label)) return true;
  if (/给所有人删除|为所有人删除|为我删除|对所有人删除/.test(label)) return true;
  if (/delete\s+for\s+(me|everyone)/i.test(label)) return true;
  return false;
}

function isActionLikeControl(el: Element): boolean {
  try {
    if (el.tagName === "BUTTON") return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "button" || role === "menuitem") return true;
    if (el.hasAttribute("tabindex")) return true;
    if (el.getAttribute("data-testid")) return true;
  } catch {
    /* */
  }
  return false;
}

/** 只认按钮自身文案，不向上吞到整块 Dialog（否则点「取消」也会误匹配「从我这端删除」） */
function findFinalDeleteControl(target: EventTarget | null): Element | null {
  if (!target || !(target instanceof Element)) return null;
  if (isCancelControl(target)) return null;
  let node: Element | null = target;
  for (let i = 0; i < 8 && node; i++) {
    if (node.getAttribute("role") === "dialog" || node.hasAttribute("data-animate-modal-popup")) {
      break;
    }
    if (node.hasAttribute("data-hx-delete-guard-dialog")) break;
    if (isActionLikeControl(node)) {
      const label = controlLabel(node);
      if (isCancelLabel(label)) return null;
      if (labelLooksLikeFinalDelete(label)) return node;
    }
    node = node.parentElement;
  }
  return null;
}

function maybeClearOnChatSwitch(): void {
  const store = ensureStore();
  const name = getCurrentChatName();
  if (!name) return;
  if (store.lastChatName && store.lastChatName !== name) {
    clearPending();
  }
  store.lastChatName = name;
}

function onDialogCapture(ev: Event): void {
  const store = ensureStore();
  if (!store.enabled) return;
  try {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-hx-delete-guard-dialog]")) return;
    if (isCancelControl(target)) return;
    const dialog = store.dialogEl;
    if (!dialog || !dialog.isConnected) return;
    if (!dialog.contains(target)) return;
    const button = target.closest("button,[role='button'],div[tabindex]") as HTMLElement | null;
    if (!button || !dialog.contains(button)) return;
    const label = controlLabel(button);
    if (isCancelLabel(label)) return;
    // 仅最终确认文案；取消已排除。硬拦也不拦「非确认」按钮
    if (!labelLooksLikeFinalDelete(label) && !isFinalDeleteConfirmLabel(label)) return;
    handleFinalDeleteAttempt(ev);
  } catch {
    /* */
  }
}

function installGuardOnDialog(dialog: HTMLElement): void {
  const store = ensureStore();
  if (store.hookedDialogs.has(dialog)) return;
  store.hookedDialogs.add(dialog);
  store.dialogEl = dialog;
  dialog.setAttribute("data-hx-delete-guard-watched", "1");
  // 确认框出现时强制再采一次（多选勾选可能仍在）
  snapshotPendingCandidates();
  const handler = (ev: Event) => onDialogCapture(ev);
  store.dialogHandler = handler;
  for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup", "click", "touchstart"]) {
    dialog.addEventListener(type, handler, true);
  }
}

function scanForDeleteConfirmDialog(): void {
  try {
    const nodes = Array.from(
      document.querySelectorAll(
        '[role="dialog"], [data-animate-modal-popup], [data-testid="confirm-popup"], [data-testid="popup-contents"]'
      )
    ) as HTMLElement[];
    let found = false;
    for (const el of nodes) {
      if (el.closest("[data-hx-delete-guard-dialog],[data-hx-ui]")) continue;
      if (!isDeleteConfirmDialog(el)) continue;
      installGuardOnDialog(el);
      found = true;
    }
    if (!found) {
      const loose = Array.from(document.querySelectorAll("div")).filter((el) => {
        if (el.childElementCount > 20) return false;
        const t = (el as HTMLElement).innerText || "";
        return (
          t.length > 0 &&
          t.length < 200 &&
          /是否删除消息|要删除消息吗|Delete message|从我这[里儿端边]删除|从我这一端删除|对所有人删除|Delete for me/i.test(
            t
          )
        );
      }) as HTMLElement[];
      for (const el of loose) installGuardOnDialog(el);
    }
    const store = ensureStore();
    if (store.dialogEl && !store.dialogEl.isConnected) {
      store.dialogEl = null;
    }
  } catch {
    /* */
  }
}

function ensureDialogObserver(store: DeleteGuardStore): void {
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
        scanForDeleteConfirmDialog();
      }, 0);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    store.dialogMo = mo;
    scanForDeleteConfirmDialog();
  } catch {
    store.dialogMo = null;
  }
}

function showHardBlockBadge(): void {
  // 正式模式不显示诊断红标；若残留则清掉
  try {
    document.querySelector("[data-hx-delete-guard-badge]")?.remove();
  } catch {
    /* */
  }
}

function onDocumentCapture(ev: Event): void {
  const store = ensureStore();
  if (!store.enabled) return;
  try {
    const target = ev.target as Element | null;
    if (target instanceof Element && target.closest("[data-hx-delete-guard-dialog]")) return;
    // 取消：绝不拦截
    if (isCancelControl(target)) return;

    maybeClearOnChatSwitch();

    if (ev.type === "contextmenu" || ev.type === "pointerdown" || ev.type === "mousedown") {
      rememberWaChatListTarget(target);
      const bubble = findWaBubble(target);
      if (bubble && (!(target instanceof Element) || !isHxChromeNode(target))) {
        rememberPendingMessage(bubble);
      }
    }

    const listenTypes = ["click", "pointerdown", "mousedown", "mouseup", "pointerup", "touchstart"];
    if (listenTypes.indexOf(ev.type) < 0) return;

    const host = closestControl(target);
    const label = host ? controlLabel(host) : "";
    // 退群：优先从点击目标向上解析短文案（避免弹层 data-testid 父节点吞掉按钮文案）
    const leaveLabel = resolveWaLeaveLabelFromTarget(target) || (isWaLeaveGroupLabel(label) ? label : "");

    // 退群：放行 + 告警「进行退群操作」（中英 Exit/Leave/退出群组/退出并从我这端删除）
    // 非 click/pointerup 也 return，避免误入删聊拦截
    if (leaveLabel) {
      handleWaLeaveGroupAttempt(ev);
      return;
    }

    if (label && isWaClearChatLabel(label)) {
      handleWaChatOpAttempt(ev, "clear_chat");
      return;
    }
    if (label && isWaDeleteChatLabel(label)) {
      handleWaChatOpAttempt(ev, "delete_chat");
      return;
    }

    const finalCtrl = findFinalDeleteControl(target);
    if (finalCtrl) {
      handleFinalDeleteAttempt(ev);
      return;
    }

    if (!host) return;
    if (isCancelLabel(label)) return;

    // 入口：垃圾桶 / 菜单删除 → 只快照，放行打开确认框（硬拦也不拦入口）
    if (isTrashToolbarControl(target) || isDeleteEntryLabel(label)) {
      snapshotPendingCandidates();
      return;
    }

    if (isFinalDeleteConfirmLabel(label)) {
      handleFinalDeleteAttempt(ev);
    }
  } catch {
    /* */
  }
}

const DOC_EVENTS = ["contextmenu", "pointerdown", "mousedown", "mouseup", "pointerup", "click", "touchstart"];

function detachHandler(store: DeleteGuardStore): void {
  if (store.handler) {
    for (const type of DOC_EVENTS) {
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

export function installWaDeleteGuard(opts?: { ctx?: DeleteGuardCtx }): Record<string, unknown> {
  const store = ensureStore();
  store.version = WA_DELETE_GUARD_VERSION;
  store.enabled = true;
  if (opts?.ctx) store.ctx = { ...store.ctx, ...opts.ctx };
  // 每次安装强制重挂（避免旧 handler / 旧版本残留）
  detachHandler(store);
  store.hookedDialogs = new WeakSet();
  const handler = (ev: Event) => onDocumentCapture(ev);
  store.handler = handler;
  for (const type of DOC_EVENTS) {
    document.addEventListener(type, handler, true);
    try {
      window.addEventListener(type, handler, true);
    } catch {
      /* */
    }
  }
  ensureDialogObserver(store);
  store.lastChatName = getCurrentChatName();
  showHardBlockBadge();
  return {
    ok: true,
    installed: true,
    version: WA_DELETE_GUARD_VERSION,
    enabled: true,
    hard_block: HARD_BLOCK_ALL_FINAL_DELETE,
    no_chat_text_logged: true
  };
}

export function uninstallWaDeleteGuard(): Record<string, unknown> {
  const store = ensureStore();
  store.enabled = false;
  detachHandler(store);
  clearPending();
  if (store.blockOverlayEl) {
    try {
      store.blockOverlayEl.remove();
    } catch {
      /* */
    }
    store.blockOverlayEl = null;
  }
  try {
    document.querySelector("[data-hx-delete-guard-badge]")?.remove();
  } catch {
    /* */
  }
  return { ok: true, installed: false, enabled: false, no_chat_text_logged: true };
}

export function drainWaDeleteGuardEvents(): DeleteGuardEvent[] {
  const store = ensureStore();
  const out = store.events.slice();
  store.events = [];
  store.pendingAlertCount = 0;
  return out;
}

export function getWaDeleteGuardStatus(): Record<string, unknown> {
  const store = ensureStore();
  const pending = getPendingDeleteMessages();
  return {
    version: store.version,
    enabled: store.enabled,
    hard_block: HARD_BLOCK_ALL_FINAL_DELETE,
    blocked_count: store.blockedCount,
    pending_alert_count: store.pendingAlertCount,
    pending_count: pending.length,
    miss_pending_count: store.missPendingCount,
    cached_body_count: Object.keys(store.bodyById).length,
    no_chat_text_logged: true
  };
}

/** CJS 编译后函数体里的 exports.XXX / xxx_js_1.XXX 在页面世界不存在，注入前必须剥掉 */
function fnForPageInject(fn: (...args: never[]) => unknown): string {
  return Function.prototype.toString
    .call(fn)
    .replace(/\bexports\.([A-Za-z_][A-Za-z0-9_]*)/g, "$1")
    .replace(/\b[A-Za-z_][\w$]*_js_1\.([A-Za-z_][A-Za-z0-9_]*)/g, "$1");
}

function buildWaDeleteGuardDefs(): string {
  const raw = [
    "var WA_DELETE_GUARD_VERSION=" + JSON.stringify(WA_DELETE_GUARD_VERSION) + ";",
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
    "var PENDING_EXPIRE_MS=" + JSON.stringify(PENDING_EXPIRE_MS) + ";",
    "var HARD_BLOCK_ALL_FINAL_DELETE=" + JSON.stringify(HARD_BLOCK_ALL_FINAL_DELETE) + ";",
    "var hashStr=" + fnForPageInject(hashStr) + ";",
    "var textHasDigit=" + fnForPageInject(textHasDigit) + ";",
    "var joinDeleteGuardTriggerTexts=" + fnForPageInject(joinDeleteGuardTriggerTexts) + ";",
    "var isFinalDeleteConfirmLabel=" + fnForPageInject(isFinalDeleteConfirmLabel) + ";",
    "var isWaClearChatLabel=" + fnForPageInject(isWaClearChatLabel) + ";",
    "var isWaDeleteChatLabel=" + fnForPageInject(isWaDeleteChatLabel) + ";",
    "var isWaLeaveGroupLabel=" + fnForPageInject(isWaLeaveGroupLabel) + ";",
    "var isWaLeaveGroupDialogText=" + fnForPageInject(isWaLeaveGroupDialogText) + ";",
    "var isWaLeaveGroupDialog=" + fnForPageInject(isWaLeaveGroupDialog) + ";",
    "var resolveWaLeaveLabelFromTarget=" + fnForPageInject(resolveWaLeaveLabelFromTarget) + ";",
    "var findWaLeaveGroupDialogFrom=" + fnForPageInject(findWaLeaveGroupDialogFrom) + ";",
    "var isDeleteUnrestricted=" + fnForPageInject(isDeleteUnrestricted) + ";",
    "var isDeleteEntryLabel=" + fnForPageInject(isDeleteEntryLabel) + ";",
    "var isDeleteActionLabel=" + fnForPageInject(isDeleteActionLabel) + ";",
    "var ensureStore=" + fnForPageInject(ensureStore) + ";",
    "var findWaBubble=" + fnForPageInject(findWaBubble) + ";",
    "var isHxChromeNode=" + fnForPageInject(isHxChromeNode) + ";",
    "var readWaBubbleOriginalText=" + fnForPageInject(readWaBubbleOriginalText) + ";",
    "var detectMessageDirection=" + fnForPageInject(detectMessageDirection) + ";",
    "var extractMessageTime=" + fnForPageInject(extractMessageTime) + ";",
    "var getCurrentChatName=" + fnForPageInject(getCurrentChatName) + ";",
    "var detectWaChatKind=" + fnForPageInject(detectWaChatKind) + ";",
    "var waChatKindLabel=" + fnForPageInject(waChatKindLabel) + ";",
    "var readSelectedWaChatListName=" + fnForPageInject(readSelectedWaChatListName) + ";",
    "var formatWaChatOpTrigger=" + fnForPageInject(formatWaChatOpTrigger) + ";",
    "var formatWaDeleteBlockedTrigger=" + fnForPageInject(formatWaDeleteBlockedTrigger) + ";",
    "var extractPendingFromBubble=" + fnForPageInject(extractPendingFromBubble) + ";",
    "var clearPending=" + fnForPageInject(clearPending) + ";",
    "var rememberPendingMessage=" + fnForPageInject(rememberPendingMessage) + ";",
    "var isWaBubbleSelected=" + fnForPageInject(isWaBubbleSelected) + ";",
    "var collectSelectedPending=" + fnForPageInject(collectSelectedPending) + ";",
    "var snapshotPendingCandidates=" + fnForPageInject(snapshotPendingCandidates) + ";",
    "var getPendingDeleteMessages=" + fnForPageInject(getPendingDeleteMessages) + ";",
    "var collectWaDeleteCandidateTexts=" + fnForPageInject(collectWaDeleteCandidateTexts) + ";",
    "var controlLabel=" + fnForPageInject(controlLabel) + ";",
    "var closestControl=" + fnForPageInject(closestControl) + ";",
    "var isTrashToolbarControl=" + fnForPageInject(isTrashToolbarControl) + ";",
    "var isWaDeleteControl=" + fnForPageInject(isWaDeleteControl) + ";",
    "var isCancelLabel=" + fnForPageInject(isCancelLabel) + ";",
    "var isCancelControl=" + fnForPageInject(isCancelControl) + ";",
    "var isDeleteConfirmDialog=" + fnForPageInject(isDeleteConfirmDialog) + ";",
    "var stopEvent=" + fnForPageInject(stopEvent) + ";",
    "var showBlockDialog=" + fnForPageInject(showBlockDialog) + ";",
    "var enqueueBlocked=" + fnForPageInject(enqueueBlocked) + ";",
    "var findWaChatListRow=" + fnForPageInject(findWaChatListRow) + ";",
    "var readWaChatListName=" + fnForPageInject(readWaChatListName) + ";",
    "var rememberWaChatListTarget=" + fnForPageInject(rememberWaChatListTarget) + ";",
    "var resolveWaChatTargetName=" + fnForPageInject(resolveWaChatTargetName) + ";",
    "var enqueueChatOpBlocked=" + fnForPageInject(enqueueChatOpBlocked) + ";",
    "var handleWaChatOpAttempt=" + fnForPageInject(handleWaChatOpAttempt) + ";",
    "var enqueueWaLeaveGroupAlert=" + fnForPageInject(enqueueWaLeaveGroupAlert) + ";",
    "var handleWaLeaveGroupAttempt=" + fnForPageInject(handleWaLeaveGroupAttempt) + ";",
    "var resolveDigitPendingForAlert=" + fnForPageInject(resolveDigitPendingForAlert) + ";",
    "var handleFinalDeleteAttempt=" + fnForPageInject(handleFinalDeleteAttempt) + ";",
    "var labelLooksLikeFinalDelete=" + fnForPageInject(labelLooksLikeFinalDelete) + ";",
    "var isActionLikeControl=" + fnForPageInject(isActionLikeControl) + ";",
    "var findFinalDeleteControl=" + fnForPageInject(findFinalDeleteControl) + ";",
    "var maybeClearOnChatSwitch=" + fnForPageInject(maybeClearOnChatSwitch) + ";",
    "var onDialogCapture=" + fnForPageInject(onDialogCapture) + ";",
    "var installGuardOnDialog=" + fnForPageInject(installGuardOnDialog) + ";",
    "var scanForDeleteConfirmDialog=" + fnForPageInject(scanForDeleteConfirmDialog) + ";",
    "var ensureDialogObserver=" + fnForPageInject(ensureDialogObserver) + ";",
    "var showHardBlockBadge=" + fnForPageInject(showHardBlockBadge) + ";",
    "var onDocumentCapture=" + fnForPageInject(onDocumentCapture) + ";",
    "var DOC_EVENTS=" + JSON.stringify(DOC_EVENTS) + ";",
    "var detachHandler=" + fnForPageInject(detachHandler) + ";",
    "var installWaDeleteGuard=" + fnForPageInject(installWaDeleteGuard) + ";",
    "var uninstallWaDeleteGuard=" + fnForPageInject(uninstallWaDeleteGuard) + ";",
    "var drainWaDeleteGuardEvents=" + fnForPageInject(drainWaDeleteGuardEvents) + ";",
    "var getWaDeleteGuardStatus=" + fnForPageInject(getWaDeleteGuardStatus) + ";"
  ].join("\n");
  return localizeInjectionSource(raw);
}

export function buildWaDeleteGuardEnableInjection(opts?: { ctx?: DeleteGuardCtx }): string {
  return (
    "(function(){try{" +
    buildWaDeleteGuardDefs() +
    "\nreturn installWaDeleteGuard(" +
    JSON.stringify(opts || {}) +
    ");}catch(e){return{ok:false,error:String(e&&e.message||e),no_chat_text_logged:true};}})()"
  );
}

export function buildWaDeleteGuardDisableInjection(): string {
  return "(function(){" + buildWaDeleteGuardDefs() + "\nreturn uninstallWaDeleteGuard();})()";
}

export function buildWaDeleteGuardDrainInjection(): string {
  return "(function(){" + buildWaDeleteGuardDefs() + "\nreturn drainWaDeleteGuardEvents();})()";
}

export function buildWaDeleteGuardStatusInjection(): string {
  return "(function(){" + buildWaDeleteGuardDefs() + "\nreturn getWaDeleteGuardStatus();})()";
}
