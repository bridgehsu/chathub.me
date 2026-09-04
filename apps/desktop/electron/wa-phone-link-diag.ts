import { buildRedactTextInjectionSource } from "./redaction.js";

/*
 * M3.8 只读根因定位：手机号点击复制泄露。
 * 红线：只计数 + call-through（不改变 WhatsApp 行为）+ 用完还原；绝不记录原始号码/邮箱/DOM HTML/截图。
 * 装载一次（instrument），用户在窗口里点击手机号 + 复制菜单，再 read 计数，最后 uninstall 还原。
 */

type RedactFn = (t: string) => { redacted: string };

// 安装只读仪器：菜单 observer + copy 计数 + clipboard.writeText 包装(计数后 call-through) + click 计数。
function waPhoneDiagInstall(redactFn: RedactFn) {
  const w = window as unknown as { __hxPhoneDiag?: Record<string, unknown> };
  if (w.__hxPhoneDiag && (w.__hxPhoneDiag as { installed?: boolean }).installed) return { already: true };

  const pathSummary = (el: Element): string => {
    let p = "";
    let cur: Element | null = el;
    let depth = 0;
    while (cur && depth < 6) {
      const parent: Element | null = cur.parentElement;
      let idx = 0;
      if (parent) idx = Array.prototype.indexOf.call(parent.children, cur);
      p = cur.tagName.toLowerCase() + ":" + idx + ">" + p;
      cur = parent;
      depth++;
    }
    return p;
  };

  const diag: Record<string, unknown> = {
    installed: true,
    menu_nodes_detected: 0,
    menu_roles: {} as Record<string, number>,
    menu_sensitive_text: 0,
    copy_events: 0,
    copy_sensitive: 0,
    writeText_calls: 0,
    writeText_sensitive: 0,
    execCommand_copy_calls: 0,
    click_tel_mailto: 0
  };

  // 菜单/popover/dialog observer（计数 + 敏感文本布尔，不存文本）
  const mo = new MutationObserver((muts) => {
    muts.forEach((m) => {
      m.addedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        const el = n as Element;
        let isMenu = false;
        try { isMenu = !!(el.matches && el.matches('[role="menu"],[role="dialog"],[role="tooltip"],[data-testid*="menu" i],[data-testid*="popover" i]')); } catch { isMenu = false; }
        let inner: Element | null = null;
        try { inner = el.querySelector ? el.querySelector('[role="menu"],[role="dialog"]') : null; } catch { inner = null; }
        if (isMenu || inner) {
          diag.menu_nodes_detected = (diag.menu_nodes_detected as number) + 1;
          const role = (el.getAttribute && el.getAttribute("role")) || (inner && inner.getAttribute("role")) || "unknown";
          (diag.menu_roles as Record<string, number>)[role] = ((diag.menu_roles as Record<string, number>)[role] || 0) + 1;
          try { const t = (el.textContent || ""); if (redactFn(t).redacted !== t) diag.menu_sensitive_text = (diag.menu_sensitive_text as number) + 1; } catch { /* */ }
        }
      });
    });
  });
  try { mo.observe(document.body, { childList: true, subtree: true }); } catch { /* */ }

  // copy 事件计数（只读，不 preventDefault）
  const copyListener = (): void => {
    diag.copy_events = (diag.copy_events as number) + 1;
    try { const s = window.getSelection ? window.getSelection()!.toString() : ""; if (s && redactFn(s).redacted !== s) diag.copy_sensitive = (diag.copy_sensitive as number) + 1; } catch { /* */ }
  };
  document.addEventListener("copy", copyListener, true);

  // click 计数（tel/mailto/disabled），只读
  const clickListener = (e: Event): void => {
    try { const t = e.target as Element | null; if (t && t.closest && t.closest('a[href^="tel:"],a[href^="mailto:"],[data-hx-vr-link-disabled="true"]')) diag.click_tel_mailto = (diag.click_tel_mailto as number) + 1; } catch { /* */ }
  };
  document.addEventListener("click", clickListener, true);

  // 包装 navigator.clipboard.writeText —— 计数后 call-through（关键：确认菜单是否走 Clipboard API）
  const nav = navigator as unknown as { clipboard?: { writeText?: (t: string) => Promise<void> } };
  let origWrite: ((t: string) => Promise<void>) | null = null;
  if (nav.clipboard && typeof nav.clipboard.writeText === "function") {
    origWrite = nav.clipboard.writeText.bind(nav.clipboard);
    nav.clipboard.writeText = (text: string): Promise<void> => {
      diag.writeText_calls = (diag.writeText_calls as number) + 1;
      try { const s = String(text); if (redactFn(s).redacted !== s) diag.writeText_sensitive = (diag.writeText_sensitive as number) + 1; } catch { /* */ }
      return origWrite!(text); // call-through：不改变行为（只读诊断）
    };
  }
  // 包装 execCommand('copy') 计数（call-through）
  const origExec = document.execCommand ? document.execCommand.bind(document) : null;
  if (origExec) {
    (document as unknown as { execCommand: (c: string, ui?: boolean, v?: string) => boolean }).execCommand = (c: string, ui?: boolean, v?: string): boolean => {
      try { if (String(c).toLowerCase() === "copy") diag.execCommand_copy_calls = (diag.execCommand_copy_calls as number) + 1; } catch { /* */ }
      return origExec(c, ui, v);
    };
  }

  // 静态结构扫描（计数 + 路径摘要，无原文）
  const ATTRS = ["title", "aria-label", "alt", "data-plain-text", "data-pre-plain-text", "data-tooltip", "href"];
  const attrHits: Record<string, number> = {};
  let scanned = 0;
  try {
    const els = document.querySelectorAll("#main *, #pane-side *");
    els.forEach((el) => {
      scanned++;
      for (const a of ATTRS) {
        const v = el.getAttribute ? el.getAttribute(a) : null;
        if (v) { try { if (redactFn(v).redacted !== v) attrHits[a] = (attrHits[a] || 0) + 1; } catch { /* */ } }
      }
      if (el.attributes) {
        for (let j = 0; j < el.attributes.length; j++) {
          const at = el.attributes[j];
          if (at.name.indexOf("data-") === 0 && ATTRS.indexOf(at.name) < 0) {
            try { if (redactFn(at.value).redacted !== at.value) attrHits["data-*"] = (attrHits["data-*"] || 0) + 1; } catch { /* */ }
          }
        }
      }
    });
  } catch { /* */ }

  const telEl = document.querySelector('a[href^="tel:"]');
  const mailtoEl = document.querySelector('a[href^="mailto:"]');
  diag.static = {
    scanned_elements: scanned,
    tel_links_detected: document.querySelectorAll('a[href^="tel:"]').length,
    mailto_links_detected: document.querySelectorAll('a[href^="mailto:"]').length,
    role_button_count: document.querySelectorAll('#main [role="button"]').length,
    sensitive_attr_hits_by_name: attrHits,
    tel_first_path: telEl ? pathSummary(telEl) : null,
    mailto_first_path: mailtoEl ? pathSummary(mailtoEl) : null,
    click_capture_attachable: true,
    clipboard_writeText_wrappable: !!origWrite,
    execCommand_wrappable: !!origExec
  };

  // 存还原句柄
  w.__hxPhoneDiag = diag;
  (diag as Record<string, unknown>).__mo = mo;
  (diag as Record<string, unknown>).__copyListener = copyListener;
  (diag as Record<string, unknown>).__clickListener = clickListener;
  (diag as Record<string, unknown>).__origWrite = origWrite;
  (diag as Record<string, unknown>).__origExec = origExec;
  return { installed: true, static: diag.static, no_chat_text_logged: true, evidence_scope: "json_only" };
}

function waPhoneDiagRead() {
  const w = window as unknown as { __hxPhoneDiag?: Record<string, unknown> };
  const d = w.__hxPhoneDiag;
  if (!d) return { error: "not_installed" };
  return {
    menu_nodes_detected: d.menu_nodes_detected,
    menu_roles: d.menu_roles,
    menu_sensitive_text: d.menu_sensitive_text,
    copy_events: d.copy_events,
    copy_sensitive: d.copy_sensitive,
    writeText_calls: d.writeText_calls,
    writeText_sensitive: d.writeText_sensitive,
    execCommand_copy_calls: d.execCommand_copy_calls,
    click_tel_mailto: d.click_tel_mailto,
    static: d.static,
    no_chat_text_logged: true,
    no_dom_html_logged: true,
    evidence_scope: "json_only"
  };
}

function waPhoneDiagUninstall() {
  const w = window as unknown as { __hxPhoneDiag?: Record<string, unknown> };
  const d = w.__hxPhoneDiag;
  if (!d) return { uninstalled: false };
  try { (d.__mo as MutationObserver).disconnect(); } catch { /* */ }
  try { document.removeEventListener("copy", d.__copyListener as EventListener, true); } catch { /* */ }
  try { document.removeEventListener("click", d.__clickListener as EventListener, true); } catch { /* */ }
  try { const nav = navigator as unknown as { clipboard?: { writeText?: unknown } }; if (d.__origWrite && nav.clipboard) nav.clipboard.writeText = d.__origWrite as (t: string) => Promise<void>; } catch { /* */ }
  try { if (d.__origExec) (document as unknown as { execCommand: unknown }).execCommand = d.__origExec; } catch { /* */ }
  delete w.__hxPhoneDiag;
  return { uninstalled: true };
}

/*
 * M3.8 端到端验证：sink 探针。装在 enable(fix) 之前，包装真实 navigator.clipboard.writeText，
 * 计数"真正到达 OS 剪贴板"的内容是否仍敏感（应为 0：fix 已在其上层改写为脱敏文本）。call-through，不记录原文。
 */
function waClipboardSinkInstall(redactFn: RedactFn) {
  const w = window as unknown as { __hxClipSink?: Record<string, unknown> };
  if (w.__hxClipSink && (w.__hxClipSink as { installed?: boolean }).installed) return { already: true };
  const nav = navigator as unknown as { clipboard?: { writeText?: (t: string) => Promise<void> } };
  const sink: Record<string, unknown> = { installed: true, underlying_writes: 0, underlying_sensitive: 0 };
  if (nav.clipboard && typeof nav.clipboard.writeText === "function") {
    const real = nav.clipboard.writeText;
    sink.__real = real;
    nav.clipboard.writeText = (text: string): Promise<void> => {
      sink.underlying_writes = (sink.underlying_writes as number) + 1;
      try { const s = String(text); if (redactFn(s).redacted !== s) sink.underlying_sensitive = (sink.underlying_sensitive as number) + 1; } catch { /* */ }
      return real.call(nav.clipboard, text);
    };
  }
  w.__hxClipSink = sink;
  return { installed: true, wrappable: !!sink.__real };
}
function waClipboardSinkRead() {
  const w = window as unknown as { __hxClipSink?: Record<string, unknown> };
  const s = w.__hxClipSink;
  if (!s) return { error: "not_installed" };
  return { underlying_writes: s.underlying_writes, underlying_sensitive: s.underlying_sensitive, no_chat_text_logged: true, evidence_scope: "json_only" };
}
function waClipboardSinkUninstall() {
  const w = window as unknown as { __hxClipSink?: Record<string, unknown> };
  const s = w.__hxClipSink;
  if (!s) return { uninstalled: false };
  try { const nav = navigator as unknown as { clipboard?: { writeText?: unknown } }; if (s.__real && nav.clipboard) nav.clipboard.writeText = s.__real as (t: string) => Promise<void>; } catch { /* */ }
  delete w.__hxClipSink;
  return { uninstalled: true };
}

export function buildClipboardSinkInstallInjection(): string {
  return "(function(){" + buildRedactTextInjectionSource() + "return (" + waClipboardSinkInstall.toString() + ")(redactText);})()";
}
export function buildClipboardSinkReadInjection(): string {
  return "(function(){return (" + waClipboardSinkRead.toString() + ")();})()";
}
export function buildClipboardSinkUninstallInjection(): string {
  return "(function(){return (" + waClipboardSinkUninstall.toString() + ")();})()";
}

export function buildPhoneDiagInstallInjection(): string {
  return "(function(){" + buildRedactTextInjectionSource() + "return (" + waPhoneDiagInstall.toString() + ")(redactText);})()";
}
export function buildPhoneDiagReadInjection(): string {
  return "(function(){return (" + waPhoneDiagRead.toString() + ")();})()";
}
export function buildPhoneDiagUninstallInjection(): string {
  return "(function(){return (" + waPhoneDiagUninstall.toString() + ")();})()";
}
