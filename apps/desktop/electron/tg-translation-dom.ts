/**
 * Telegram 入站译文 DOM。
 * tweb 会重绘清掉气泡内节点，故：window 缓存 mid→译文 + 气泡内挂条 + 定时重绘恢复。
 * 不用 fixed overlay（宽屏/滚动时易漂到视口底部，看起来像「没贴在消息上」）。
 */

import {
  TG_ADAPTER_VERSION,
  TG_CONV_ROOT_SELS,
  TG_MSG_SELS,
  TG_TEXT_SELS,
  firstHit,
  getTgBubbleTextContainer,
  isTgFileOrVideoBubble,
  isTgOutgoingBubble,
  isTgVoiceOrAudioBubble,
  readTgBubbleText,
  resolveTgMessageId,
  sampleTgBubbleColors,
  sanitizeTgMessagePlainText,
  stripTgTextTranslationUi,
  stripTgTranslationUi
} from "./tg-adapter";

export interface TgTranslationTarget {
  trace_id: string;
  message_id: string;
  redacted_text: string;
  direction: "inbound" | "outbound";
  conversation_fingerprint_hash: string;
  message_fingerprint_hash: string;
  redacted_char_count: number;
  unsafe: boolean;
  locked: boolean;
}

export interface TgTranslationApplyResult {
  trace_id: string;
  ok: boolean;
  translated_text?: string;
  error_safe_message?: string;
  error_code?: string;
  retry_count?: number;
  skipped_same_language?: boolean;
  blocked_terms?: string[];
}

type TgPaintTone = "ok" | "same_lang" | "blocked" | "failed";

type BlockedTermPatternInject = { term: string; match_type?: string; term_hash?: string };

/** Vitest/Vite SSR 会把 import 调用改写成 `__vite_ssr_import_N.foo`，toString 注入后需还原为本地绑定名。 */
function inj(fn: Function): string {
  return scrubViteSsrImports(Function.prototype.toString.call(fn));
}

function scrubViteSsrImports(code: string): string {
  return String(code || "")
    .replace(/__vite_ssr_import_\d+__?\./g, "")
    .replace(/__vite_ssr_import_\d+__?\[["'](\w+)["']\]/g, "$1");
}

function djb2(str: string): string {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}

function lightRedact(text: string): string {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email masked]")
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, (m) => {
      const digits = m.replace(/\D/g, "");
      if (digits.length < 8) return m;
      return `${digits.slice(0, 2)}***${digits.slice(-4)}`;
    });
}

type TgTransStore = {
  byTrace: Record<string, { key: string; mid: string; message_id: string; text: string }>;
  byKey: Record<string, { trace_id: string; mid: string; text: string; sameLang?: boolean; tone?: TgPaintTone }>;
  expandedOriginalKeys: Record<string, true>;
  timer: ReturnType<typeof setInterval> | null;
  refreshMoTimer?: ReturnType<typeof setTimeout> | null;
  refreshing?: boolean;
};

function ensureTgTransStore(): TgTransStore {
  const w = window as unknown as { __hxTgTrans?: TgTransStore };
  if (!w.__hxTgTrans) {
    w.__hxTgTrans = { byTrace: {}, byKey: {}, expandedOriginalKeys: {}, timer: null, refreshMoTimer: null, refreshing: false };
  }
  if (!w.__hxTgTrans.expandedOriginalKeys) w.__hxTgTrans.expandedOriginalKeys = {};
  return w.__hxTgTrans;
}

const TG_ORIGINAL_COLLAPSE_LINE_COUNT = 2;

function measureTgOriginalCollapseLineHeight(el: HTMLElement): number {
  try {
    const cs = window.getComputedStyle(el);
    const fromLine = parseFloat(cs.lineHeight);
    if (Number.isFinite(fromLine) && fromLine > 0) return fromLine;
    const fontSize = parseFloat(cs.fontSize);
    if (Number.isFinite(fontSize) && fontSize > 0) return fontSize * 1.35;
  } catch {
    /* */
  }
  return 20;
}

/** 显式换行段数（无布局时的回退）；软换行靠 DOM 高度判断。 */
function countTgHardOriginalLines(text: string): number {
  return String(text || "")
    .replace(/\r/g, "\n")
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean).length;
}

/**
 * 读用于行数判断的原文。不能用 readTgBubbleText：它会把换行压成空格，导致多行被当成一行。
 */
function readTgTextForCollapseLines(textContainer: HTMLElement): string {
  try {
    const clone = textContainer.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(
        "[data-hx-tg-translation], [data-hx-ui], [data-hx-tg-original-expand-button], [data-hx-tg-original-collapse-button], .time, .time-inner, .message-status, .message-time, .reactions"
      )
      .forEach((n) => n.remove());
    clone.querySelectorAll("br").forEach((br) => {
      br.replaceWith(document.createTextNode("\n"));
    });
    const raw = clone.textContent || "";
    return raw
      .replace(/\u200b/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch {
    return "";
  }
}

/** 原文视觉是否超过折叠行数：硬换行优先；否则看 DOM 高度（软换行）。 */
function tgOriginalExceedsCollapseLineLimit(el: HTMLElement, fallbackText: string): boolean {
  if (countTgHardOriginalLines(fallbackText) > TG_ORIGINAL_COLLAPSE_LINE_COUNT) return true;
  try {
    const lineHeight = measureTgOriginalCollapseLineHeight(el);
    const fullHeight = Math.max(el.scrollHeight || 0, el.offsetHeight || 0);
    if (fullHeight > 0 && lineHeight > 0) {
      return fullHeight > lineHeight * TG_ORIGINAL_COLLAPSE_LINE_COUNT + 1;
    }
  } catch {
    /* */
  }
  return false;
}

function shouldCollapseTgOriginal(input: {
  sameLanguage: boolean;
  exceedsLineLimit: boolean;
  hasTranslation: boolean;
}): boolean {
  return !input.sameLanguage && input.hasTranslation && input.exceedsLineLimit;
}

function applyTgOriginalLineClampStyles(el: HTMLElement): void {
  el.style.display = "-webkit-box";
  el.style.webkitBoxOrient = "vertical";
  el.style.webkitLineClamp = String(TG_ORIGINAL_COLLAPSE_LINE_COUNT);
  el.style.overflow = "hidden";
  el.style.textOverflow = "ellipsis";
  el.style.wordBreak = "break-word";
  el.style.whiteSpace = "normal";
}

function clearTgOriginalLineClampStyles(el: HTMLElement): void {
  el.style.removeProperty("display");
  el.style.removeProperty("-webkit-box-orient");
  el.style.removeProperty("-webkit-line-clamp");
  el.style.removeProperty("overflow");
  el.style.removeProperty("text-overflow");
  el.style.removeProperty("word-break");
  el.style.removeProperty("white-space");
  el.style.removeProperty("max-height");
}

function unwrapLegacyTgOriginalCollapse(textContainer: Element): void {
  const children = Array.from(textContainer.children) as HTMLElement[];
  for (const child of children) {
    if (child.hasAttribute("data-hx-tg-original-collapse-body")) {
      while (child.firstChild) textContainer.insertBefore(child.firstChild, child);
      child.remove();
      continue;
    }
    if (
      child.hasAttribute("data-hx-tg-original-expand-button") ||
      child.hasAttribute("data-hx-tg-original-collapse-button") ||
      child.hasAttribute("data-hx-tg-original-collapse-fade")
    ) {
      child.remove();
    }
  }
}

function clearTgOriginalCollapseCss(textContainer: HTMLElement): void {
  clearTgOriginalLineClampStyles(textContainer);
  textContainer.removeAttribute("data-hx-tg-original-collapsible");
  textContainer.removeAttribute("data-hx-tg-original-collapsed");
}

function restoreTgOriginalCollapse(textContainer: Element | null): void {
  if (!textContainer) return;
  unwrapLegacyTgOriginalCollapse(textContainer);
  if (textContainer instanceof HTMLElement) clearTgOriginalCollapseCss(textContainer);
}

function removeTgOriginalToggleButtons(bubble: Element): void {
  bubble
    .querySelectorAll("[data-hx-tg-original-expand-button],[data-hx-tg-original-collapse-button]")
    .forEach((n) => n.remove());
}

function styleTgOriginalToggleButton(btn: HTMLButtonElement, night: boolean): void {
  btn.style.cssText =
    "flex:0 0 auto;border:0;background:transparent;padding:0;margin:0 0 4px;cursor:pointer;" +
    "font:600 12px/1.35 system-ui,-apple-system,sans-serif;text-decoration:underline;text-underline-offset:3px;" +
    "text-decoration-thickness:1.5px;color:" +
    (night ? "#93c5fd" : "#2563eb") +
    ";";
}

function ensureTgOriginalToggleButton(
  bubble: Element,
  textContainer: HTMLElement,
  collapseKey: string,
  mode: "expand" | "collapse"
): void {
  const panel = bubble.querySelector("[data-hx-tg-translation='1']") as HTMLElement | null;
  if (!panel) return;
  removeTgOriginalToggleButtons(bubble);
  const night =
    document.documentElement.classList.contains("night") ||
    document.documentElement.classList.contains("dark");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = mode === "expand" ? "展开原文" : "收起原文";
  btn.setAttribute(mode === "expand" ? "data-hx-tg-original-expand-button" : "data-hx-tg-original-collapse-button", "1");
  btn.setAttribute("data-hx-ui", "1");
  styleTgOriginalToggleButton(btn, night);
  btn.addEventListener(
    "click",
    (ev) => {
      try {
        ev.preventDefault();
        ev.stopPropagation();
      } catch {
        /* */
      }
      const store = ensureTgTransStore();
      if (mode === "expand") {
        store.expandedOriginalKeys[collapseKey] = true;
        clearTgOriginalCollapseCss(textContainer);
        ensureTgOriginalToggleButton(bubble, textContainer, collapseKey, "collapse");
      } else {
        delete store.expandedOriginalKeys[collapseKey];
        applyTgOriginalCollapse(
          bubble,
          textContainer,
          readTgBubbleText(bubble),
          false,
          true,
          collapseKey
        );
      }
    },
    true
  );
  const textEl = panel.querySelector("[data-hx-tg-translation-text]");
  panel.insertBefore(btn, textEl || panel.firstChild);
}

function applyTgOriginalCollapse(
  bubble: Element,
  textContainer: Element | null,
  originalText: string,
  sameLanguage: boolean,
  hasTranslation: boolean,
  collapseKey: string
): void {
  if (!textContainer || !(textContainer instanceof HTMLElement)) return;
  unwrapLegacyTgOriginalCollapse(textContainer);
  const store = ensureTgTransStore();
  const wasExpanded = !!store.expandedOriginalKeys[collapseKey];
  // 量高前去掉 clamp，避免被裁切高度误判为「未超两行」
  clearTgOriginalCollapseCss(textContainer);
  const textForLines = readTgTextForCollapseLines(textContainer) || originalText;
  const exceedsLineLimit = tgOriginalExceedsCollapseLineLimit(textContainer, textForLines);
  const shouldCollapse = shouldCollapseTgOriginal({ sameLanguage, exceedsLineLimit, hasTranslation });
  if (!shouldCollapse) {
    delete store.expandedOriginalKeys[collapseKey];
    removeTgOriginalToggleButtons(bubble);
    return;
  }
  if (wasExpanded) {
    ensureTgOriginalToggleButton(bubble, textContainer, collapseKey, "collapse");
    return;
  }
  applyTgOriginalLineClampStyles(textContainer);
  textContainer.setAttribute("data-hx-tg-original-collapsible", "1");
  textContainer.setAttribute("data-hx-tg-original-collapsed", "1");
  ensureTgOriginalToggleButton(bubble, textContainer, collapseKey, "expand");
}

function currentPeerId(): string {
  return (
    document.querySelector(".chat.active")?.getAttribute("data-peer-id") ||
    document.querySelector("#column-center .chat")?.getAttribute("data-peer-id") ||
    document.querySelector(".chat")?.getAttribute("data-peer-id") ||
    "tg_peer_unknown"
  );
}

function extractMid(messageId: string, bubble?: Element | null): string {
  if (bubble) {
    const m =
      bubble.getAttribute("data-mid") ||
      bubble.querySelector("[data-mid]")?.getAttribute("data-mid") ||
      "";
    if (m) return m;
  }
  const m = String(messageId || "").match(/^tg_(\d+)/);
  return m ? m[1] : "";
}

function cacheKey(peer: string, mid: string): string {
  return String(peer || "p") + "|" + String(mid || "");
}

/** 清掉气泡时间旁被拼进 DOM 的字面量 undefined / 未定义 */
function scrubTgTimeUndefined(): void {
  document.querySelectorAll(".time, .time-inner, .message-time, .message-status").forEach((el) => {
    const raw = el.textContent || "";
    if (!/\bundefined\b/i.test(raw) && !/未定义/.test(raw)) return;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let n: Node | null = walk.nextNode();
    while (n) {
      nodes.push(n as Text);
      n = walk.nextNode();
    }
    for (const tn of nodes) {
      const v = tn.nodeValue || "";
      if (!/undefined|未定义/i.test(v)) continue;
      tn.nodeValue = v.replace(/\s*\bundefined\b/gi, "").replace(/\s*未定义/g, "").replace(/\s{2,}/g, " ");
    }
  });
}

function findBubbleByMid(mid: string): HTMLElement | null {
  if (!mid) return null;
  const raw = String(mid).replace(/^tg_/, "");
  const full = raw.indexOf("tg_") === 0 ? raw : "tg_" + raw;
  // 优先我们打的稳定标记（虚拟列表重绘后仍可能保留在节点上）
  try {
    const tagged =
      document.querySelector('[data-hx-tg-msg-id="' + full.replace(/"/g, "") + '"]') ||
      document.querySelector('[data-hx-tg-msg-id="' + raw.replace(/"/g, "") + '"]');
    if (tagged) {
      return (tagged.classList.contains("bubble") ? tagged : tagged.closest(".bubble") || tagged) as HTMLElement;
    }
  } catch {
    /* */
  }
  const sels = [
    `.bubble[data-mid="${raw}"]`,
    `[data-mid="${raw}"].bubble`,
    `.bubbles [data-mid="${raw}"]`
  ];
  for (const s of sels) {
    try {
      const el = document.querySelector(s);
      if (el) return (el.classList.contains("bubble") ? el : el.closest(".bubble")) as HTMLElement;
    } catch {
      /* */
    }
  }
  return null;
}

const TG_RETRANSLATE_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';

function panelStyleForTone(tone: TgPaintTone, colors?: { bg: string; color: string }): string {
  const bg = colors && colors.bg ? colors.bg : "#ffffff";
  const fg = colors && colors.color ? colors.color : "#000000";
  // 原文与译文之间用顶部分隔线；线色跟随气泡文字色，避免日夜主题看不清
  const base =
    "margin-top:8px;padding:8px 0 2px 8px;border-radius:0;font:13px/1.45 system-ui,-apple-system,sans-serif;" +
    "border-top:1px solid color-mix(in srgb, " +
    fg +
    " 45%, transparent);";
  if (tone === "blocked") {
    return (
      base +
      "background:" +
      bg +
      ";border:1px solid rgba(220,38,38,0.45);border-top:1px solid rgba(220,38,38,0.7);color:#b91c1c;padding:8px;"
    );
  }
  if (tone === "failed") {
    return (
      base +
      "background:" +
      bg +
      ";border:1px solid rgba(217,119,6,0.45);border-top:1px solid rgba(217,119,6,0.7);color:#b45309;padding:8px;"
    );
  }
  if (tone === "same_lang") {
    return base + "background:" + bg + ";border-top:1px dashed " + fg + ";color:" + fg + ";";
  }
  return base + "background:" + bg + ";color:" + fg + ";";
}

function paintInBubblePanel(
  bubble: Element,
  text: string,
  sameLang = false,
  tone: TgPaintTone = "ok",
  collapseKey = ""
): void {
  if (isTgVoiceOrAudioBubble(bubble)) {
    try {
      stripTgTextTranslationUi(bubble);
    } catch {
      /* */
    }
    return;
  }
  if (isTgFileOrVideoBubble(bubble)) {
    try {
      stripTgTranslationUi(bubble);
    } catch {
      /* */
    }
    return;
  }
  const mount =
    getTgBubbleTextContainer(bubble)?.parentElement ||
    bubble.querySelector(".bubble-content .message, .bubble-content, .message") ||
    bubble;
  let panel = bubble.querySelector("[data-hx-tg-translation='1']") as HTMLElement | null;
  if (!panel) {
    panel = document.createElement("div");
    panel.setAttribute("data-hx-tg-translation", "1");
    panel.setAttribute("data-hx-ui", "1");
    mount.appendChild(panel);
  }
  const resolved: TgPaintTone = sameLang ? "same_lang" : tone;
  panel.setAttribute("data-hx-tg-translation-state", resolved);
  const colors = sampleTgBubbleColors(bubble);
  panel.style.cssText =
    panelStyleForTone(resolved, colors) +
    "display:flex;flex-direction:column;align-items:flex-start;gap:8px;white-space:normal;pointer-events:auto;";

  let textEl = panel.querySelector("[data-hx-tg-translation-text]") as HTMLElement | null;
  if (!textEl) {
    textEl = document.createElement("span");
    textEl.setAttribute("data-hx-tg-translation-text", "1");
    textEl.style.cssText = "flex:1 1 auto;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;";
    panel.insertBefore(textEl, panel.firstChild);
  }
  textEl.textContent = text;

  let btn = panel.querySelector("[data-hx-tg-retranslate-button]") as HTMLButtonElement | null;
  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-hx-tg-retranslate-button", "1");
    btn.setAttribute("data-hx-ui", "1");
    btn.setAttribute("title", "重新翻译");
    btn.setAttribute("aria-label", "重新翻译");
    btn.innerHTML = TG_RETRANSLATE_ICON_SVG;
    btn.style.cssText =
      "flex:0 0 auto;border:0;background:transparent;padding:2px;cursor:pointer;color:inherit;display:inline-flex;align-items:center;justify-content:center;line-height:1;opacity:0.92;";
    btn.addEventListener(
      "click",
      (ev) => {
        try {
          ev.preventDefault();
          ev.stopPropagation();
        } catch {
          /* */
        }
        (bubble as HTMLElement).setAttribute("data-hx-tg-retranslate-requested", "1");
        try {
          const store = ensureTgTransStore();
          const mid = extractMid("", bubble);
          const key = mid ? cacheKey(currentPeerId(), mid) : "";
          if (key) {
            delete store.byKey[key];
            Object.keys(store.byTrace).forEach((tid) => {
              if (store.byTrace[tid]?.key === key) delete store.byTrace[tid];
            });
          }
        } catch {
          /* */
        }
      },
      true
    );
    panel.appendChild(btn);
  }
  applyTgOriginalCollapse(
    bubble,
    getTgBubbleTextContainer(bubble),
    readTgBubbleText(bubble),
    sameLang,
    resolved === "ok",
    collapseKey || extractMid("", bubble)
  );
}

function paintCachedTranslation(key: string, mid: string, text: string, sameLang = false, tone: TgPaintTone = "ok"): void {
  const bubble = findBubbleByMid(mid);
  if (!bubble) return;
  if (isTgVoiceOrAudioBubble(bubble) || isTgFileOrVideoBubble(bubble)) return;
  paintInBubblePanel(bubble, text, sameLang, tone, key);
  // 清掉历史 fixed overlay（旧版残留会漂在视口底部）
  try {
    const root = document.getElementById("hx-tg-translation-layer");
    root?.querySelectorAll('[data-hx-tg-key="' + key.replace(/"/g, "") + '"]').forEach((n) => n.remove());
    if (root && !root.childElementCount) root.remove();
  } catch {
    /* */
  }
}

function refreshAllTranslationPanels(): void {
  const store = ensureTgTransStore();
  if (store.refreshing) return;
  store.refreshing = true;
  try {
    try {
      scrubTgTimeUndefined();
    } catch {
      /* */
    }
    try {
      document.getElementById("hx-tg-translation-layer")?.remove();
    } catch {
      /* */
    }
    const keys = Object.keys(store.byKey);
    for (const key of keys) {
      const entry = store.byKey[key];
      if (!entry) continue;
      const bubble = findBubbleByMid(entry.mid);
      if (bubble && isTgVoiceOrAudioBubble(bubble)) {
        try {
          stripTgTextTranslationUi(bubble);
        } catch {
          /* */
        }
        delete store.byKey[key];
        continue;
      }
      if (bubble && isTgFileOrVideoBubble(bubble)) {
        try {
          stripTgTranslationUi(bubble);
        } catch {
          /* */
        }
        delete store.byKey[key];
        continue;
      }
      if (entry.text) paintCachedTranslation(key, entry.mid, entry.text, !!entry.sameLang, entry.tone || "ok");
    }
  } finally {
    store.refreshing = false;
  }
}

function scheduleTranslationPanelRefresh(): void {
  const store = ensureTgTransStore();
  if (store.refreshing) return;
  if (store.refreshMoTimer) return;
  store.refreshMoTimer = setTimeout(() => {
    store.refreshMoTimer = null;
    try {
      refreshAllTranslationPanels();
    } catch {
      /* */
    }
  }, 80);
}

function startTranslationKeeper(): void {
  const store = ensureTgTransStore();
  if (store.timer) return;
  store.timer = setInterval(() => {
    try {
      refreshAllTranslationPanels();
    } catch {
      /* */
    }
  }, 600);
  window.addEventListener("scroll", scheduleTranslationPanelRefresh, true);
  window.addEventListener("resize", scheduleTranslationPanelRefresh, true);
  // 新气泡进 DOM（含虚拟列表滚回）时立刻重贴译文
  try {
    const w = window as unknown as { __hxTgTransMo?: MutationObserver };
    if (!w.__hxTgTransMo) {
      w.__hxTgTransMo = new MutationObserver((mutations) => {
        for (const m of mutations) {
          const raw = m.target as Node | null;
          const el =
            raw && (raw as Element).closest
              ? (raw as Element)
              : raw && (raw as Node).parentElement
                ? (raw as Node).parentElement
                : null;
          if (el && el.closest && el.closest("[data-hx-ui],[data-hx-tg-translation]")) continue;
          scheduleTranslationPanelRefresh();
          return;
        }
      });
      const root = document.querySelector("#column-center .bubbles, #column-center, .bubbles") || document.body;
      w.__hxTgTransMo.observe(root, { childList: true, subtree: true });
    }
  } catch {
    /* */
  }
}

function collectDriver(limit: number): {
  targets: TgTranslationTarget[];
  requested: number;
  skipped: number;
  adapter_version: string;
  debug_root: boolean;
  debug_bubbles: number;
  debug_raw: number;
  debug_mid: number;
  debug_href: string;
  mode: string;
} {
  const href = String((typeof location !== "undefined" && location.href) || "").slice(0, 80);
  const midAll = Array.from(document.querySelectorAll("[data-mid]"));
  const debugMid = midAll.length;

  // 全页扫描：不依赖易空的 root（旧逻辑常命中空的 bubbles-inner）
  const set = new Set<Element>();
  for (const sel of TG_MSG_SELS) {
    try {
      document.querySelectorAll(sel).forEach((e) => set.add(e));
    } catch {
      /* */
    }
  }
  if (set.size === 0) {
    midAll.forEach((e) => {
      const b = e.classList.contains("bubble") ? e : e.closest(".bubble");
      if (b) set.add(b);
      else set.add(e);
    });
  }
  if (set.size === 0) {
    document.querySelectorAll(".bubbles .bubble, #column-center .bubble, .bubble").forEach((e) => set.add(e));
  }

  const debugRaw = set.size;
  let bubbles = Array.from(set).filter((b) => {
    if (!b || !(b instanceof Element)) return false;
    if (b.classList.contains("service") || b.classList.contains("service-msg") || b.closest(".bubble.service, .service-msg"))
      return false;
    if (b.closest(".chatlist, #column-left, .chat-input, .sidebar-left, .folders-tabs")) return false;
    // 只要在主栏或带 data-mid
    if (!b.closest("#column-center, .bubbles, .chat") && !b.getAttribute("data-mid") && !b.querySelector("[data-mid]"))
      return false;
    return true;
  });
  // 新消息优先：按 mid 数值从大到小（临时负 mid 放最后）
  bubbles.sort((a, b) => {
    const ma = Number(extractMid("", a) || 0);
    const mb = Number(extractMid("", b) || 0);
    const aNeg = Number.isFinite(ma) && ma < 0;
    const bNeg = Number.isFinite(mb) && mb < 0;
    if (aNeg !== bNeg) return aNeg ? 1 : -1;
    return (mb || 0) - (ma || 0);
  });

  const peer = currentPeerId();
  const convHash = "tg_conv_hash_" + djb2(peer);
  const store = ensureTgTransStore();
  const out: TgTranslationTarget[] = [];
  let skipped = 0;

  try {
    scrubTgTimeUndefined();
  } catch {
    /* */
  }

  for (const bubble of bubbles) {
    if (out.length >= limit) break;
    if (isTgVoiceOrAudioBubble(bubble)) {
      // 语音：只清文本绿条，绝不能动媒体按钮/识别结果（否则按钮闪烁、译文消失）
      try {
        stripTgTextTranslationUi(bubble);
      } catch {
        /* */
      }
      const midDrop = extractMid("", bubble);
      if (midDrop) {
        const dropKey = cacheKey(peer, midDrop);
        delete store.byKey[dropKey];
      }
      skipped += 1;
      continue;
    }
    if (isTgFileOrVideoBubble(bubble)) {
      try {
        stripTgTranslationUi(bubble);
      } catch {
        /* */
      }
      const midDrop = extractMid("", bubble);
      if (midDrop) {
        const dropKey = cacheKey(peer, midDrop);
        delete store.byKey[dropKey];
      }
      skipped += 1;
      continue;
    }
    const outgoing = isTgOutgoingBubble(bubble);
    const mid = extractMid("", bubble);
    // 无 data-mid 无法可靠贴回，跳过避免空转 apply
    if (!mid) {
      skipped += 1;
      continue;
    }
    const key = cacheKey(peer, mid);
    const retry = (bubble as HTMLElement).getAttribute("data-hx-tg-retranslate-requested") === "1";
    if (retry) {
      if (key) {
        delete store.byKey[key];
        Object.keys(store.byTrace).forEach((tid) => {
          if (store.byTrace[tid]?.key === key) delete store.byTrace[tid];
        });
      }
      bubble.querySelector("[data-hx-tg-translation='1']")?.remove();
      (bubble as HTMLElement).removeAttribute("data-hx-tg-retranslate-requested");
    } else if (key && store.byKey[key]) {
      // 缓存有译文且气泡内已挂条 → 跳过；被 tweb 清掉则放行重收/重绘
      const hasInBubble = !!bubble.querySelector("[data-hx-tg-translation='1']");
      if (hasInBubble) {
        skipped += 1;
        continue;
      }
      // 缓存仍在：直接重绘，不重复打翻译 API
      const cached = store.byKey[key];
      if (cached?.text) {
        paintCachedTranslation(key, cached.mid, cached.text, !!cached.sameLang, cached.tone || "ok");
        skipped += 1;
        continue;
      }
      delete store.byKey[key];
    }
    const raw = readTgBubbleText(bubble);
    if (!raw || raw.length < 1) {
      skipped += 1;
      continue;
    }
    const messageId = resolveTgMessageId(bubble);
    try {
      (bubble as HTMLElement).setAttribute("data-hx-tg-msg-id", messageId);
    } catch {
      /* */
    }
    const redacted = lightRedact(raw);
    const msgHash = "tg_msg_hash_" + djb2(messageId + "|" + djb2(redacted) + (retry ? "|retry" : ""));
    store.byTrace[msgHash] = {
      key,
      mid,
      message_id: messageId,
      text: ""
    };
    out.push({
      trace_id: msgHash,
      message_id: messageId,
      redacted_text: redacted,
      // 自己发送的也挂译文条（同源则绿条提示）；direction 仅作元数据
      direction: outgoing ? "outbound" : "inbound",
      conversation_fingerprint_hash: convHash,
      message_fingerprint_hash: msgHash,
      redacted_char_count: redacted.length,
      unsafe: false,
      locked: false
    });
  }
  startTranslationKeeper();
  return {
    targets: out,
    requested: out.length,
    skipped,
    adapter_version: TG_ADAPTER_VERSION,
    debug_root: !!document.querySelector(".bubbles, #column-center"),
    debug_bubbles: bubbles.length,
    debug_raw: debugRaw,
    debug_mid: debugMid,
    debug_href: href,
    mode: "in_bubble_mid_cache"
  };
}

function applyDriver(results: TgTranslationApplyResult[]): {
  applied: number;
  skipped: number;
  failed: number;
  mode: string;
  skip_no_pending?: number;
  skip_media?: number;
  skip_empty?: number;
} {
  const store = ensureTgTransStore();
  let applied = 0;
  let skipped = 0;
  let failed = 0;
  let skipNoPending = 0;
  let skipMedia = 0;
  let skipEmpty = 0;
  for (const r of results) {
    const pending = store.byTrace[r.trace_id];
    const mid = pending?.mid || extractMid(String(r.trace_id || ""), null) || "";
    const key = pending?.key || (mid ? cacheKey(currentPeerId(), mid) : "");
    if (!mid || !key) {
      skipped += 1;
      skipNoPending += 1;
      continue;
    }
    const bubble = findBubbleByMid(mid);
    if (bubble && isTgVoiceOrAudioBubble(bubble)) {
      try {
        stripTgTextTranslationUi(bubble);
      } catch {
        /* */
      }
      delete store.byKey[key];
      skipped += 1;
      skipMedia += 1;
      continue;
    }
    if (bubble && isTgFileOrVideoBubble(bubble)) {
      try {
        stripTgTranslationUi(bubble);
      } catch {
        /* */
      }
      delete store.byKey[key];
      skipped += 1;
      skipMedia += 1;
      continue;
    }

    const sameLang = !!r.skipped_same_language;
    if (r.ok) {
      const text = sameLang
        ? "已是目标语言，未调用翻译"
        : sanitizeTgMessagePlainText(String(r.translated_text || ""));
      if (!text) {
        skipped += 1;
        skipEmpty += 1;
        continue;
      }
      store.byKey[key] = { trace_id: r.trace_id, mid, text, sameLang, tone: sameLang ? "same_lang" : "ok" };
      if (pending) pending.text = text;
      if (bubble) {
        try {
          bubble.setAttribute("data-hx-tg-msg-id", pending?.message_id || "tg_" + mid);
        } catch {
          /* */
        }
      }
      paintCachedTranslation(key, mid, text, sameLang, sameLang ? "same_lang" : "ok");
      applied += 1;
      continue;
    }

    const isBlocked = r.error_code === "BLOCKED_TERM_DETECTED";
    const safe = r.error_safe_message || (isBlocked ? "翻译结果含有黑名单词，已拦截展示" : "翻译失败，可重试");
    const failText = `${safe} · ${r.error_code || "UNKNOWN_ERROR"}${typeof r.retry_count === "number" ? ` · retry ${r.retry_count}` : ""}`;
    const tone: TgPaintTone = isBlocked ? "blocked" : "failed";
    store.byKey[key] = { trace_id: r.trace_id, mid, text: failText, sameLang: false, tone };
    if (pending) pending.text = failText;
    if (bubble) {
      try {
        bubble.setAttribute("data-hx-tg-msg-id", pending?.message_id || "tg_" + mid);
      } catch {
        /* */
      }
    }
    paintCachedTranslation(key, mid, failText, false, tone);
    failed += 1;
  }
  startTranslationKeeper();
  refreshAllTranslationPanels();
  return {
    applied,
    skipped,
    failed,
    mode: "in_bubble_mid_cache",
    skip_no_pending: skipNoPending,
    skip_media: skipMedia,
    skip_empty: skipEmpty
  };
}

function configureBlockedTermsDriver(input: { terms?: BlockedTermPatternInject[] }): Record<string, unknown> {
  const terms = Array.isArray(input?.terms) ? input.terms : [];
  const cleaned: BlockedTermPatternInject[] = [];
  for (const row of terms) {
    const term = typeof row?.term === "string" ? row.term.trim() : "";
    if (!term || term.length > 500) continue;
    cleaned.push({
      term,
      match_type: typeof row.match_type === "string" ? row.match_type : "contains",
      term_hash: typeof row.term_hash === "string" ? row.term_hash : undefined
    });
    if (cleaned.length >= 1000) break;
  }
  try {
    (window as Window & { __hxBlockedTermPatterns?: BlockedTermPatternInject[] }).__hxBlockedTermPatterns = cleaned;
  } catch {
    /* */
  }
  return { ok: true, count: cleaned.length, platform: "telegram", no_chat_text_logged: true };
}

function restoreDriver(): { restored: number } {
  const store = ensureTgTransStore();
  const n = Object.keys(store.byKey).length;
  store.byKey = {};
  store.byTrace = {};
  store.expandedOriginalKeys = {};
  if (store.timer) {
    clearInterval(store.timer);
    store.timer = null;
  }
  document.getElementById("hx-tg-translation-layer")?.remove();
  document.querySelectorAll("[data-hx-tg-translation='1']").forEach((n) => n.remove());
  document.querySelectorAll("[data-hx-tg-original-collapsible],[data-hx-tg-original-collapsed]").forEach((node) => {
    restoreTgOriginalCollapse(node);
  });
  document.querySelectorAll("[data-hx-tg-original-expand-button],[data-hx-tg-original-collapse-button]").forEach((n) => n.remove());
  return { restored: n };
}

function statusDriver(): { panels: number; cached: number; adapter_version: string; mode: string } {
  const store = ensureTgTransStore();
  return {
    panels: document.querySelectorAll("[data-hx-tg-translation='1']").length,
    cached: Object.keys(store.byKey).length,
    adapter_version: TG_ADAPTER_VERSION,
    mode: "in_bubble_mid_cache"
  };
}

export const buildTgCollectTranslationTargetsInjection = (limit = 20): string =>
  scrubViteSsrImports(`(function(){
    var TG_ADAPTER_VERSION=${JSON.stringify(TG_ADAPTER_VERSION)};
    var TG_CONV_ROOT_SELS=${JSON.stringify(TG_CONV_ROOT_SELS)};
    var TG_MSG_SELS=${JSON.stringify(TG_MSG_SELS)};
    var TG_TEXT_SELS=${JSON.stringify(TG_TEXT_SELS)};
    var firstHit=${inj(firstHit)};
    var isTgOutgoingBubble=${inj(isTgOutgoingBubble)};
    var isTgFileOrVideoBubble=${inj(isTgFileOrVideoBubble)};
    var isTgVoiceOrAudioBubble=${inj(isTgVoiceOrAudioBubble)};
    var stripTgTextTranslationUi=${inj(stripTgTextTranslationUi)};
    var stripTgTranslationUi=${inj(stripTgTranslationUi)};
    var resolveTgMessageId=${inj(resolveTgMessageId)};
    var getTgBubbleTextContainer=${inj(getTgBubbleTextContainer)};
    var sampleTgBubbleColors=${inj(sampleTgBubbleColors)};
    var sanitizeTgMessagePlainText=${inj(sanitizeTgMessagePlainText)};
    var readTgBubbleText=${inj(readTgBubbleText)};
    var djb2=${inj(djb2)};
    var lightRedact=${inj(lightRedact)};
    var ensureTgTransStore=${inj(ensureTgTransStore)};
    var currentPeerId=${inj(currentPeerId)};
    var extractMid=${inj(extractMid)};
    var cacheKey=${inj(cacheKey)};
    var scrubTgTimeUndefined=${inj(scrubTgTimeUndefined)};
    var findBubbleByMid=${inj(findBubbleByMid)};
    var TG_RETRANSLATE_ICON_SVG=${JSON.stringify(TG_RETRANSLATE_ICON_SVG)};
    var countTgHardOriginalLines=${inj(countTgHardOriginalLines)};
    var readTgTextForCollapseLines=${inj(readTgTextForCollapseLines)};
    var measureTgOriginalCollapseLineHeight=${inj(measureTgOriginalCollapseLineHeight)};
    var tgOriginalExceedsCollapseLineLimit=${inj(tgOriginalExceedsCollapseLineLimit)};
    var shouldCollapseTgOriginal=${inj(shouldCollapseTgOriginal)};
    var unwrapLegacyTgOriginalCollapse=${inj(unwrapLegacyTgOriginalCollapse)};
    var TG_ORIGINAL_COLLAPSE_LINE_COUNT=${TG_ORIGINAL_COLLAPSE_LINE_COUNT};
    var applyTgOriginalLineClampStyles=${inj(applyTgOriginalLineClampStyles)};
    var clearTgOriginalLineClampStyles=${inj(clearTgOriginalLineClampStyles)};
    var clearTgOriginalCollapseCss=${inj(clearTgOriginalCollapseCss)};
    var restoreTgOriginalCollapse=${inj(restoreTgOriginalCollapse)};
    var removeTgOriginalToggleButtons=${inj(removeTgOriginalToggleButtons)};
    var styleTgOriginalToggleButton=${inj(styleTgOriginalToggleButton)};
    var ensureTgOriginalToggleButton=${inj(ensureTgOriginalToggleButton)};
    var applyTgOriginalCollapse=${inj(applyTgOriginalCollapse)};
    var panelStyleForTone=${inj(panelStyleForTone)};
    var paintInBubblePanel=${inj(paintInBubblePanel)};
    var paintCachedTranslation=${inj(paintCachedTranslation)};
    var refreshAllTranslationPanels=${inj(refreshAllTranslationPanels)};
    var scheduleTranslationPanelRefresh=${inj(scheduleTranslationPanelRefresh)};
    var startTranslationKeeper=${inj(startTranslationKeeper)};
    var collectDriver=${inj(collectDriver)};
    var tg_adapter_1={
      TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,
      TG_MSG_SELS:TG_MSG_SELS,
      TG_TEXT_SELS:TG_TEXT_SELS,
      TG_ADAPTER_VERSION:TG_ADAPTER_VERSION,
      firstHit:firstHit,
      isTgOutgoingBubble:isTgOutgoingBubble,
      isTgFileOrVideoBubble:isTgFileOrVideoBubble,
      isTgVoiceOrAudioBubble:isTgVoiceOrAudioBubble,
      stripTgTextTranslationUi:stripTgTextTranslationUi,
      stripTgTranslationUi:stripTgTranslationUi,
      resolveTgMessageId:resolveTgMessageId,
      getTgBubbleTextContainer:getTgBubbleTextContainer,
      sampleTgBubbleColors:sampleTgBubbleColors,
      sanitizeTgMessagePlainText:sanitizeTgMessagePlainText,
      readTgBubbleText:readTgBubbleText
    };
    var exports={
      TG_TEXT_SELS:TG_TEXT_SELS,
      TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,
      TG_MSG_SELS:TG_MSG_SELS,
      TG_ADAPTER_VERSION:TG_ADAPTER_VERSION,
      sanitizeTgMessagePlainText:sanitizeTgMessagePlainText,
      isTgFileOrVideoBubble:isTgFileOrVideoBubble,
      isTgVoiceOrAudioBubble:isTgVoiceOrAudioBubble,
      stripTgTextTranslationUi:stripTgTextTranslationUi,
      stripTgTranslationUi:stripTgTranslationUi
    };
    try { return collectDriver(${JSON.stringify(limit)}); }
    catch (e) { return { targets: [], requested: 0, skipped: 0, adapter_version: TG_ADAPTER_VERSION, error: String(e).slice(0, 160), mode: "in_bubble_mid_cache" }; }
  })()`);

export const buildTgApplyTranslationResultsInjection = (results: TgTranslationApplyResult[]): string =>
  scrubViteSsrImports(`(function(){
    var TG_TEXT_SELS=${JSON.stringify(TG_TEXT_SELS)};
    var firstHit=${inj(firstHit)};
    var getTgBubbleTextContainer=${inj(getTgBubbleTextContainer)};
    var isTgOutgoingBubble=${inj(isTgOutgoingBubble)};
    var sampleTgBubbleColors=${inj(sampleTgBubbleColors)};
    var sanitizeTgMessagePlainText=${inj(sanitizeTgMessagePlainText)};
    var readTgBubbleText=${inj(readTgBubbleText)};
    var isTgFileOrVideoBubble=${inj(isTgFileOrVideoBubble)};
    var isTgVoiceOrAudioBubble=${inj(isTgVoiceOrAudioBubble)};
    var stripTgTextTranslationUi=${inj(stripTgTextTranslationUi)};
    var stripTgTranslationUi=${inj(stripTgTranslationUi)};
    var djb2=${inj(djb2)};
    var ensureTgTransStore=${inj(ensureTgTransStore)};
    var currentPeerId=${inj(currentPeerId)};
    var extractMid=${inj(extractMid)};
    var cacheKey=${inj(cacheKey)};
    var scrubTgTimeUndefined=${inj(scrubTgTimeUndefined)};
    var findBubbleByMid=${inj(findBubbleByMid)};
    var TG_RETRANSLATE_ICON_SVG=${JSON.stringify(TG_RETRANSLATE_ICON_SVG)};
    var countTgHardOriginalLines=${inj(countTgHardOriginalLines)};
    var readTgTextForCollapseLines=${inj(readTgTextForCollapseLines)};
    var measureTgOriginalCollapseLineHeight=${inj(measureTgOriginalCollapseLineHeight)};
    var tgOriginalExceedsCollapseLineLimit=${inj(tgOriginalExceedsCollapseLineLimit)};
    var shouldCollapseTgOriginal=${inj(shouldCollapseTgOriginal)};
    var unwrapLegacyTgOriginalCollapse=${inj(unwrapLegacyTgOriginalCollapse)};
    var TG_ORIGINAL_COLLAPSE_LINE_COUNT=${TG_ORIGINAL_COLLAPSE_LINE_COUNT};
    var applyTgOriginalLineClampStyles=${inj(applyTgOriginalLineClampStyles)};
    var clearTgOriginalLineClampStyles=${inj(clearTgOriginalLineClampStyles)};
    var clearTgOriginalCollapseCss=${inj(clearTgOriginalCollapseCss)};
    var restoreTgOriginalCollapse=${inj(restoreTgOriginalCollapse)};
    var removeTgOriginalToggleButtons=${inj(removeTgOriginalToggleButtons)};
    var styleTgOriginalToggleButton=${inj(styleTgOriginalToggleButton)};
    var ensureTgOriginalToggleButton=${inj(ensureTgOriginalToggleButton)};
    var applyTgOriginalCollapse=${inj(applyTgOriginalCollapse)};
    var panelStyleForTone=${inj(panelStyleForTone)};
    var paintInBubblePanel=${inj(paintInBubblePanel)};
    var paintCachedTranslation=${inj(paintCachedTranslation)};
    var refreshAllTranslationPanels=${inj(refreshAllTranslationPanels)};
    var scheduleTranslationPanelRefresh=${inj(scheduleTranslationPanelRefresh)};
    var startTranslationKeeper=${inj(startTranslationKeeper)};
    var applyDriver=${inj(applyDriver)};
    var tg_adapter_1={
      TG_TEXT_SELS:TG_TEXT_SELS,
      firstHit:firstHit,
      getTgBubbleTextContainer:getTgBubbleTextContainer,
      isTgOutgoingBubble:isTgOutgoingBubble,
      sampleTgBubbleColors:sampleTgBubbleColors,
      sanitizeTgMessagePlainText:sanitizeTgMessagePlainText,
      isTgFileOrVideoBubble:isTgFileOrVideoBubble,
      isTgVoiceOrAudioBubble:isTgVoiceOrAudioBubble,
      stripTgTextTranslationUi:stripTgTextTranslationUi,
      stripTgTranslationUi:stripTgTranslationUi
    };
    var exports={
      TG_TEXT_SELS:TG_TEXT_SELS,
      sanitizeTgMessagePlainText:sanitizeTgMessagePlainText,
      isTgFileOrVideoBubble:isTgFileOrVideoBubble,
      isTgVoiceOrAudioBubble:isTgVoiceOrAudioBubble,
      stripTgTextTranslationUi:stripTgTextTranslationUi,
      stripTgTranslationUi:stripTgTranslationUi
    };
    try { return applyDriver(${JSON.stringify(results)}); }
    catch (e) { return { applied: 0, skipped: 0, failed: 0, error: String(e).slice(0, 160), mode: "in_bubble_mid_cache" }; }
  })()`);

export const buildTgConfigureBlockedTermsInjection = (terms: BlockedTermPatternInject[]): string =>
  scrubViteSsrImports(`(function(){
    var configureBlockedTermsDriver=${inj(configureBlockedTermsDriver)};
    return configureBlockedTermsDriver(${JSON.stringify({ terms })});
  })()`);

export const buildTgRestoreTranslationInjection = (): string =>
  scrubViteSsrImports(`(function(){
    var ensureTgTransStore=${inj(ensureTgTransStore)};
    var restoreDriver=${inj(restoreDriver)};
    return restoreDriver();
  })()`);

export const buildTgTranslationDomStatusInjection = (): string =>
  scrubViteSsrImports(`(function(){
    var TG_ADAPTER_VERSION=${JSON.stringify(TG_ADAPTER_VERSION)};
    var ensureTgTransStore=${inj(ensureTgTransStore)};
    var statusDriver=${inj(statusDriver)};
    return statusDriver();
  })()`);
