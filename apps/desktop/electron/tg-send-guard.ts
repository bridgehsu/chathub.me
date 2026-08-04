/**
 * Telegram Phase 2 — Send Guard + 出站「译发」按钮。
 * 红线：敏感出站拦截；原文不进日志；译发走预览弹窗后写回输入框（可点发送）。
 * 自包含 Function.toString 注入。
 */
import { redactText } from "./redaction.js";
import { hashStr } from "./wa-visible-redaction.js";
import { detectOutboundSensitiveTypes, SEND_GUARD_PLACEHOLDER } from "./wa-send-guard.js";
import { TG_COMPOSE_SELS, TG_SEND_SELS } from "./tg-adapter.js";

export const TG_SEND_GUARD_VERSION = "tg-send-guard-1.3.0";

type TgSendGuardStore = {
  enabled: boolean;
  version: string;
  placeholder: string;
  blockedCount: number;
  targetLang: string;
  sourceLang: string;
  handler: ((e: Event) => void) | null;
  btnTimer: ReturnType<typeof setInterval> | null;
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
      handler: null,
      btnTimer: null
    };
  }
  return w.__hxTgSendGuard;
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
  return firstEl(TG_SEND_SELS);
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
  if (e.type === "keydown") {
    const ke = e as KeyboardEvent;
    if (ke.key === "Enter" && !ke.shiftKey && !ke.isComposing) {
      const compose = getTgComposeEl();
      if (compose && (compose === t || compose.contains(t))) return true;
    }
  }
  if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
    for (const s of TG_SEND_SELS) {
      if (t.closest(s)) return true;
    }
  }
  return false;
}

function handleTgSendAttempt(e: Event): void {
  const store = ensureTgSendGuardStore();
  if (!store.enabled) return;
  if (!isSendGesture(e)) return;
  const text = readTgComposeText();
  if (!text) return;
  if (text === store.placeholder) return;
  let det: { anyHit: boolean };
  try {
    det = detectOutboundSensitiveTypes(text);
  } catch {
    return;
  }
  if (!det.anyHit) return;
  try {
    e.preventDefault();
    e.stopPropagation();
    (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
  } catch {
    /* */
  }
  store.blockedCount += 1;
  writeTgComposeText(store.placeholder);
  showTgGuardToast("敏感内容已拦截，未发送原文");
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
  btn.style.border = "1px solid #2f8fd6";
  btn.style.background = "#0a3a5c";
  btn.style.color = "#d7efff";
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
    (document.querySelector(".btn-send-container") as HTMLElement | null) ||
    getTgSendButton() ||
    (document.querySelector(".chat-input .btn-send") as HTMLElement | null);
  if (sendWrap?.parentElement) return sendWrap.parentElement;

  const row =
    (document.querySelector(".chat-input .rows-wrapper") as HTMLElement | null) ||
    (document.querySelector(".new-message-wrapper") as HTMLElement | null) ||
    (document.querySelector(".chat-input") as HTMLElement | null);
  return row;
}

function positionTgOutboundButton(btn: HTMLElement): void {
  const host = findTgOutboundButtonHost();
  const sendWrap =
    (document.querySelector(".btn-send-container") as HTMLElement | null) ||
    getTgSendButton() ||
    (document.querySelector(".chat-input .btn-send") as HTMLElement | null);

  applyTgOutboundButtonBaseStyle(btn);

  if (host) {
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
    return;
  }

  // 兜底：仍挂 body，固定在右下（输入区未就绪时）
  if (btn.parentElement !== document.body) {
    document.body.appendChild(btn);
  }
  btn.style.position = "fixed";
  btn.style.zIndex = "2147483646";
  btn.style.left = "auto";
  btn.style.right = "12px";
  btn.style.top = "auto";
  btn.style.bottom = "18px";
}

function ensureTgOutboundButton(store: TgSendGuardStore): void {
  if (!store.enabled || !document.body) {
    removeTgOutboundButton();
    return;
  }
  let btn = document.getElementById("hx-tg-outbound-translate-btn") as HTMLButtonElement | null;
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "hx-tg-outbound-translate-btn";
    btn.type = "button";
    btn.setAttribute("data-hx-ui", "1");
    btn.title = "翻译后发送（先预览再确认）";
    applyTgOutboundButtonBaseStyle(btn);
    btn.addEventListener(
      "click",
      (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        try {
          const bridge = (window as unknown as { hxTgBridge?: { requestOutboundTranslate?: () => void } }).hxTgBridge;
          bridge?.requestOutboundTranslate?.();
        } catch {
          /* */
        }
      },
      true
    );
  }
  btn.textContent = "译发·" + String(store.targetLang || "en").toUpperCase();
  positionTgOutboundButton(btn);
  if (!store.btnTimer) {
    store.btnTimer = setInterval(() => {
      const st = ensureTgSendGuardStore();
      if (!st.enabled) return;
      ensureTgOutboundButton(st);
    }, 600);
  }
}

export function installTgSendGuard(opts?: {
  placeholder?: string;
  target_lang?: string;
  source_lang?: string;
}): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  store.enabled = true;
  store.placeholder = opts?.placeholder || SEND_GUARD_PLACEHOLDER;
  if (opts?.target_lang) store.targetLang = opts.target_lang;
  if (opts?.source_lang) store.sourceLang = opts.source_lang;
  if (!store.handler) {
    store.handler = (e) => handleTgSendAttempt(e);
    for (const ev of ["keydown", "click", "pointerdown", "mousedown"]) {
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
    has_bridge: !!(window as unknown as { hxTgBridge?: { requestOutboundTranslate?: () => void } }).hxTgBridge
      ?.requestOutboundTranslate
  };
}

export function uninstallTgSendGuard(): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  store.enabled = false;
  if (store.handler) {
    for (const ev of ["keydown", "click", "pointerdown", "mousedown"]) {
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

export function configureTgOutbound(opts?: { target_lang?: string; source_lang?: string }): Record<string, unknown> {
  const store = ensureTgSendGuardStore();
  if (opts?.target_lang) store.targetLang = opts.target_lang;
  if (opts?.source_lang) store.sourceLang = opts.source_lang;
  ensureTgOutboundButton(store);
  return { ok: true, target_lang: store.targetLang, source_lang: store.sourceLang };
}

export function readTgCompose(): { ok: boolean; text?: string; error?: string } {
  const text = readTgComposeText();
  if (!getTgComposeEl()) return { ok: false, error: "no_compose", text: "" };
  return { ok: true, text };
}

export function sendTgTranslatedText(translatedText: string): Record<string, unknown> {
  const trimmed = String(translatedText || "").trim();
  if (!trimmed) return { ok: false, error: "empty_text" };
  let det: { anyHit: boolean };
  try {
    det = detectOutboundSensitiveTypes(trimmed);
  } catch {
    det = { anyHit: false };
  }
  if (det.anyHit) return { ok: false, error: "translated_text_unsafe" };
  if (!writeTgComposeText(trimmed)) return { ok: false, error: "replace_failed" };
  const btn = getTgSendButton();
  if (!btn) {
    // 计划对齐：写回输入框后可由用户自点发送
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
    platform: "telegram"
  };
}

function buildTgSendGuardDefs(): string {
  return [
    "var TG_SEND_GUARD_VERSION=" + JSON.stringify(TG_SEND_GUARD_VERSION) + ";",
    "var SEND_GUARD_PLACEHOLDER=" + JSON.stringify(SEND_GUARD_PLACEHOLDER) + ";",
    "var TG_COMPOSE_SELS=" + JSON.stringify(TG_COMPOSE_SELS) + ";",
    "var TG_SEND_SELS=" + JSON.stringify(TG_SEND_SELS) + ";",
    "var redactText=" + redactText.toString() + ";",
    "var hashStr=" + hashStr.toString() + ";",
    "var detectOutboundSensitiveTypes=" + detectOutboundSensitiveTypes.toString() + ";",
    "var ensureTgSendGuardStore=" + ensureTgSendGuardStore.toString() + ";",
    "var firstEl=" + firstEl.toString() + ";",
    "var getTgComposeEl=" + getTgComposeEl.toString() + ";",
    "var getTgSendButton=" + getTgSendButton.toString() + ";",
    "var readTgComposeText=" + readTgComposeText.toString() + ";",
    "var writeTgComposeText=" + writeTgComposeText.toString() + ";",
    "var isSendGesture=" + isSendGesture.toString() + ";",
    "var showTgGuardToast=" + showTgGuardToast.toString() + ";",
    "var handleTgSendAttempt=" + handleTgSendAttempt.toString() + ";",
    "var removeTgOutboundButton=" + removeTgOutboundButton.toString() + ";",
    "var applyTgOutboundButtonBaseStyle=" + applyTgOutboundButtonBaseStyle.toString() + ";",
    "var findTgOutboundButtonHost=" + findTgOutboundButtonHost.toString() + ";",
    "var positionTgOutboundButton=" + positionTgOutboundButton.toString() + ";",
    "var ensureTgOutboundButton=" + ensureTgOutboundButton.toString() + ";",
    "var installTgSendGuard=" + installTgSendGuard.toString() + ";",
    "var uninstallTgSendGuard=" + uninstallTgSendGuard.toString() + ";",
    "var configureTgOutbound=" + configureTgOutbound.toString() + ";",
    "var readTgCompose=" + readTgCompose.toString() + ";",
    "var sendTgTranslatedText=" + sendTgTranslatedText.toString() + ";",
    "var getTgSendGuardStatus=" + getTgSendGuardStatus.toString() + ";",
    // CommonJS namespace / exports 别名（与 wa-send-guard 同模式）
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
}): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn installTgSendGuard(" + JSON.stringify(opts || {}) + ");})()";
}

export function buildTgSendGuardDisableInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn uninstallTgSendGuard();})()";
}

export function buildTgOutboundConfigInjection(opts: { target_lang?: string; source_lang?: string }): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn configureTgOutbound(" + JSON.stringify(opts) + ");})()";
}

export function buildTgReadComposeInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn readTgCompose();})()";
}

export function buildTgSendTranslatedTextInjection(text: string): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn sendTgTranslatedText(" + JSON.stringify(text) + ");})()";
}

export function buildTgSendGuardStatusInjection(): string {
  return "(function(){" + buildTgSendGuardDefs() + "\nreturn getTgSendGuardStatus();})()";
}
