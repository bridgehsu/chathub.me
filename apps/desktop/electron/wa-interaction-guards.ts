import { redactText } from "./redaction.js";
import { ensureVRStore } from "./wa-visible-redaction.js";

/*
 * M3.7.3c/d — 交互守卫（注入 WhatsApp 页面上下文）。
 *   Copy Guard：copy 事件阶段拦截，若选区含敏感信息则把脱敏文本写入 clipboardData 并 preventDefault。
 *   Click/Link Guard：拦截 tel:/mailto: 或被禁用链接的点击，preventDefault 阻止 WhatsApp 复制真号菜单。
 * 红线：绝不记录选区/剪贴板原文；只记录计数。句柄存 window.__hxVR，disable 时 removeEventListener。
 */

// 复制守卫：捕获阶段监听 copy。含敏感 → 写脱敏文本 + preventDefault；否则放行。永不记录原文。
export function installCopyGuard(): boolean {
  const store = ensureVRStore();
  if (store.copyHandler) return true;
  const handler = (e: Event): void => {
    try {
      const sel = (window.getSelection && window.getSelection()) ? window.getSelection()!.toString() : "";
      if (!sel) return;
      const red = redactText(sel);
      if (red.redacted !== sel) {
        store.copyGuardTriggered = (store.copyGuardTriggered || 0) + 1;
        const ce = e as ClipboardEvent;
        if (ce.clipboardData && ce.clipboardData.setData) {
          ce.clipboardData.setData("text/plain", red.redacted); // 写脱敏文本
          e.preventDefault();
        }
      } else {
        store.copyPassthrough = (store.copyPassthrough || 0) + 1; // 普通文本放行
      }
    } catch { /* 守卫绝不抛错、绝不记录原文 */ }
  };
  document.addEventListener("copy", handler, true);
  store.copyHandler = handler;
  return true;
}

export function uninstallCopyGuard(): void {
  const store = ensureVRStore();
  if (store.copyHandler) { document.removeEventListener("copy", store.copyHandler, true); store.copyHandler = null; }
}

// 链接守卫：捕获阶段拦截 tel:/mailto:/已禁用链接 的 pointerdown/mousedown/click/contextmenu/auxclick，
// 尽量阻止 WhatsApp 弹出暴露真号的复制菜单（剪贴板兜底由 clipboard guard 保证）。
const CLICK_GUARD_EVENTS = ["pointerdown", "mousedown", "click", "contextmenu", "auxclick"];
export function installClickGuard(): boolean {
  const store = ensureVRStore();
  if (store.clickHandler) return true;
  const handler = (e: Event): void => {
    try {
      const t = e.target as Element | null;
      const el = t && t.closest ? t.closest('a[href^="tel:"],a[href^="mailto:"],[data-hx-vr-link-disabled="true"]') : null;
      if (el) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof (e as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === "function") {
          (e as Event & { stopImmediatePropagation: () => void }).stopImmediatePropagation();
        }
        if (e.type === "click") store.linkClicksBlocked = (store.linkClicksBlocked || 0) + 1;
      }
    } catch { /* */ }
  };
  for (const ev of CLICK_GUARD_EVENTS) document.addEventListener(ev, handler, true);
  store.clickHandler = handler;
  store.clickGuardEvents = CLICK_GUARD_EVENTS.slice();
  return true;
}

export function uninstallClickGuard(): void {
  const store = ensureVRStore();
  if (store.clickHandler) {
    for (const ev of store.clickGuardEvents || ["click"]) document.removeEventListener(ev, store.clickHandler, true);
    store.clickHandler = null;
    store.clickGuardEvents = [];
  }
}

// M3.8 Clipboard 守卫（决定性）：包装 navigator.clipboard.writeText —— 写入敏感内容时改写为脱敏文本，
// 原号绝不进剪贴板。监听不到的菜单复制（不发 copy 事件、直接调 Clipboard API）由此兜住。绝不记录原文。
export function installClipboardGuard(): boolean {
  const store = ensureVRStore();
  const nav = navigator as unknown as { clipboard?: { writeText?: (t: string) => Promise<void> } };
  if (!store.clipboardWriteOrig && nav.clipboard && typeof nav.clipboard.writeText === "function") {
    const orig = nav.clipboard.writeText; // 存未绑定原函数，还原时可引用还原
    store.clipboardWriteOrig = orig;
    nav.clipboard.writeText = (text: string): Promise<void> => {
      try {
        const s = String(text);
        const red = redactText(s);
        if (red.redacted !== s) {
          store.clipboardRedacted = (store.clipboardRedacted || 0) + 1;
          return orig.call(nav.clipboard, red.redacted); // 写脱敏文本，绝不写原文
        }
        store.clipboardPassthrough = (store.clipboardPassthrough || 0) + 1;
      } catch { /* 守卫不抛错、不记录原文 */ }
      return orig.call(nav.clipboard, text);
    };
  }
  // execCommand('copy') 走选区复制，由 copy 事件守卫处理；此处仅占位还原句柄（防其它路径）
  const origExec = document.execCommand ? document.execCommand.bind(document) : null;
  if (origExec && !store.execCommandOrig) {
    store.execCommandOrig = origExec;
  }
  return true;
}

export function uninstallClipboardGuard(): void {
  const store = ensureVRStore();
  const nav = navigator as unknown as { clipboard?: { writeText?: (t: string) => Promise<void> } };
  if (store.clipboardWriteOrig && nav.clipboard) { nav.clipboard.writeText = store.clipboardWriteOrig; store.clipboardWriteOrig = null; }
  store.execCommandOrig = null;
}

export function getGuardStatus(): {
  copy_guard_installed: boolean;
  click_guard_installed: boolean;
  clipboard_guard_installed: boolean;
  copy_guard_triggered_count: number;
  normal_copy_passthrough_count: number;
  link_clicks_blocked_count: number;
  clipboard_writeText_redacted_count: number;
  clipboard_writeText_passthrough_count: number;
} {
  const store = ensureVRStore();
  return {
    copy_guard_installed: !!store.copyHandler,
    click_guard_installed: !!store.clickHandler,
    clipboard_guard_installed: !!store.clipboardWriteOrig,
    copy_guard_triggered_count: store.copyGuardTriggered || 0,
    normal_copy_passthrough_count: store.copyPassthrough || 0,
    link_clicks_blocked_count: store.linkClicksBlocked || 0,
    clipboard_writeText_redacted_count: store.clipboardRedacted || 0,
    clipboard_writeText_passthrough_count: store.clipboardPassthrough || 0
  };
}
