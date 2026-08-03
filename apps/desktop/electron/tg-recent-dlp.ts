/**
 * Telegram Phase 2 — 最近消息数字序列锁（对齐 WA recent-message-dlp）。
 * 只阻断交互，从不自动发送；审计仅 metadata。
 */
import { hashStr } from "./wa-visible-redaction.js";
import {
  detectNumericRisk,
  aggregateRecentRisk,
  RECENT_WINDOW_SIZE,
  ENGLISH_NUMBER_WORDS,
  RECENT_DLP_THRESHOLD
} from "./numeric-sequence-detector.js";
import { TG_CONV_ROOT_SELS, TG_MSG_SELS, TG_TEXT_SELS, TG_COMPOSE_SELS, TG_SEND_SELS } from "./tg-adapter.js";

export const TG_RECENT_DLP_VERSION = "tg-recent-dlp-1.0.0";

type TgRecentDlpStore = {
  enabled: boolean;
  locked: boolean;
  version: string;
  blockedInput: number;
  lastRiskHash: string | null;
  handler: ((e: Event) => void) | null;
  observer: MutationObserver | null;
  overlay: HTMLElement | null;
};

function ensureStore(): TgRecentDlpStore {
  const w = window as unknown as { __hxTgRecentDlp?: TgRecentDlpStore };
  if (!w.__hxTgRecentDlp) {
    w.__hxTgRecentDlp = {
      enabled: false,
      locked: false,
      version: TG_RECENT_DLP_VERSION,
      blockedInput: 0,
      lastRiskHash: null,
      handler: null,
      observer: null,
      overlay: null
    };
  }
  return w.__hxTgRecentDlp;
}

function getRoot(): Element | null {
  for (const s of TG_CONV_ROOT_SELS) {
    const el = document.querySelector(s);
    if (el) return el;
  }
  return document.querySelector("#column-center") || document.body;
}

function readRecentTexts(): string[] {
  const root = getRoot();
  if (!root) return [];
  let bubbles: Element[] = [];
  for (const s of TG_MSG_SELS) {
    const found = Array.from(root.querySelectorAll(s));
    if (found.length) {
      bubbles = found;
      break;
    }
  }
  const texts: string[] = [];
  for (const b of bubbles.slice(-RECENT_WINDOW_SIZE)) {
    let t = "";
    for (const ts of TG_TEXT_SELS) {
      const el = b.querySelector(ts);
      if (el?.textContent) {
        t = el.textContent.trim();
        break;
      }
    }
    if (t) texts.push(t);
  }
  return texts;
}

function showOverlay(on: boolean, reason?: string): void {
  const store = ensureStore();
  if (!on) {
    store.overlay?.remove();
    store.overlay = null;
    return;
  }
  if (!store.overlay) {
    const el = document.createElement("div");
    el.setAttribute("data-hx-tg-lock-ui", "1");
    el.style.cssText =
      "position:fixed;inset:0;z-index:2147482900;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;pointer-events:none;";
    el.innerHTML =
      '<div style="pointer-events:none;background:#111827;color:#fff;padding:16px 20px;border-radius:12px;font:14px/1.4 system-ui;max-width:320px;text-align:center">会话已锁定<br/><span style="opacity:.8;font-size:12px">最近消息疑似敏感数字序列</span></div>';
    document.body.appendChild(el);
    store.overlay = el;
  }
  if (reason) store.overlay.setAttribute("data-reason", reason);
}

function scanAndMaybeLock(): void {
  const store = ensureStore();
  if (!store.enabled) return;
  const texts = readRecentTexts();
  const agg = aggregateRecentRisk(texts);
  if (!agg.risk_detected) return;
  const riskHash = hashStr(agg.risk_types.join("|") + "|" + agg.digit_unit_count);
  if (store.lastRiskHash === riskHash && store.locked) return;
  store.lastRiskHash = riskHash;
  store.locked = true;
  showOverlay(true, agg.risk_types.join(","));
}

function guardHandler(e: Event): void {
  const store = ensureStore();
  if (!store.enabled || !store.locked) return;
  const t = e.target as Element | null;
  if (!t) return;
  const inCompose = TG_COMPOSE_SELS.some((s) => {
    try {
      return !!t.closest(s);
    } catch {
      return false;
    }
  });
  const onSend = TG_SEND_SELS.some((s) => {
    try {
      return !!t.closest(s);
    } catch {
      return false;
    }
  });
  if (
    inCompose ||
    onSend ||
    e.type === "paste" ||
    e.type === "copy" ||
    (e.type === "keydown" && (e as KeyboardEvent).key === "Enter")
  ) {
    try {
      e.preventDefault();
      e.stopPropagation();
      (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
    } catch {
      /* */
    }
    store.blockedInput += 1;
  }
}

export function installTgRecentDlp(): Record<string, unknown> {
  const store = ensureStore();
  store.enabled = true;
  if (!store.handler) {
    store.handler = (e) => guardHandler(e);
    for (const ev of ["keydown", "paste", "copy", "pointerdown", "mousedown", "click"]) {
      window.addEventListener(ev, store.handler, true);
    }
  }
  if (!store.observer) {
    const root = getRoot();
    if (root) {
      store.observer = new MutationObserver(() => {
        window.setTimeout(() => scanAndMaybeLock(), 200);
      });
      store.observer.observe(root, { childList: true, subtree: true, characterData: true });
    }
  }
  scanAndMaybeLock();
  return { ok: true, enabled: true, locked: store.locked, version: store.version, platform: "telegram" };
}

export function uninstallTgRecentDlp(): Record<string, unknown> {
  const store = ensureStore();
  store.enabled = false;
  store.locked = false;
  if (store.handler) {
    for (const ev of ["keydown", "paste", "copy", "pointerdown", "mousedown", "click"]) {
      window.removeEventListener(ev, store.handler, true);
    }
    store.handler = null;
  }
  store.observer?.disconnect();
  store.observer = null;
  showOverlay(false);
  return { ok: true, enabled: false };
}

export function unlockTgRecentDlp(): Record<string, unknown> {
  const store = ensureStore();
  store.locked = false;
  showOverlay(false);
  return { ok: true, locked: false };
}

export function getTgRecentDlpStatus(): Record<string, unknown> {
  const s = ensureStore();
  return {
    enabled: s.enabled,
    locked: s.locked,
    blocked_input_count: s.blockedInput,
    version: s.version,
    platform: "telegram"
  };
}

function buildDefs(): string {
  return [
    "var TG_RECENT_DLP_VERSION=" + JSON.stringify(TG_RECENT_DLP_VERSION) + ";",
    "var RECENT_WINDOW_SIZE=" + JSON.stringify(RECENT_WINDOW_SIZE) + ";",
    "var RECENT_DLP_THRESHOLD=" + JSON.stringify(RECENT_DLP_THRESHOLD) + ";",
    "var ENGLISH_NUMBER_WORDS=" + JSON.stringify(ENGLISH_NUMBER_WORDS) + ";",
    "var TG_CONV_ROOT_SELS=" + JSON.stringify(TG_CONV_ROOT_SELS) + ";",
    "var TG_MSG_SELS=" + JSON.stringify(TG_MSG_SELS) + ";",
    "var TG_TEXT_SELS=" + JSON.stringify(TG_TEXT_SELS) + ";",
    "var TG_COMPOSE_SELS=" + JSON.stringify(TG_COMPOSE_SELS) + ";",
    "var TG_SEND_SELS=" + JSON.stringify(TG_SEND_SELS) + ";",
    "var hashStr=" + hashStr.toString() + ";",
    "var detectNumericRisk=" + detectNumericRisk.toString() + ";",
    "var aggregateRecentRisk=" + aggregateRecentRisk.toString() + ";",
    "var ensureStore=" + ensureStore.toString() + ";",
    "var getRoot=" + getRoot.toString() + ";",
    "var readRecentTexts=" + readRecentTexts.toString() + ";",
    "var showOverlay=" + showOverlay.toString() + ";",
    "var scanAndMaybeLock=" + scanAndMaybeLock.toString() + ";",
    "var guardHandler=" + guardHandler.toString() + ";",
    "var installTgRecentDlp=" + installTgRecentDlp.toString() + ";",
    "var uninstallTgRecentDlp=" + uninstallTgRecentDlp.toString() + ";",
    "var unlockTgRecentDlp=" + unlockTgRecentDlp.toString() + ";",
    "var getTgRecentDlpStatus=" + getTgRecentDlpStatus.toString() + ";",
    "var exports={ENGLISH_NUMBER_WORDS:ENGLISH_NUMBER_WORDS,RECENT_DLP_THRESHOLD:RECENT_DLP_THRESHOLD,RECENT_WINDOW_SIZE:RECENT_WINDOW_SIZE,TG_RECENT_DLP_VERSION:TG_RECENT_DLP_VERSION};",
    "var wa_visible_redaction_js_1={hashStr:hashStr};",
    "var numeric_sequence_detector_js_1={detectNumericRisk:detectNumericRisk,aggregateRecentRisk:aggregateRecentRisk,ENGLISH_NUMBER_WORDS:ENGLISH_NUMBER_WORDS,RECENT_DLP_THRESHOLD:RECENT_DLP_THRESHOLD,RECENT_WINDOW_SIZE:RECENT_WINDOW_SIZE};",
    "var tg_adapter_js_1={TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,TG_MSG_SELS:TG_MSG_SELS,TG_TEXT_SELS:TG_TEXT_SELS,TG_COMPOSE_SELS:TG_COMPOSE_SELS,TG_SEND_SELS:TG_SEND_SELS};"
  ].join("\n");
}

export function buildTgRecentDlpEnableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn installTgRecentDlp();})()";
}

export function buildTgRecentDlpDisableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn uninstallTgRecentDlp();})()";
}

export function buildTgRecentDlpUnlockInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn unlockTgRecentDlp();})()";
}

export function buildTgRecentDlpStatusInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn getTgRecentDlpStatus();})()";
}
