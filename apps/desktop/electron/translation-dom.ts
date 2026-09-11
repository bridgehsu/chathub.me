import { redactText, buildRedactTextInjectionSource } from "./redaction";

export interface TranslationTarget {
  trace_id: string;
  redacted_text: string;
  target_lang: string;
  source_lang?: string;
  conversation_fingerprint_hash: string;
  message_fingerprint_hash: string;
  redacted_char_count: number;
  unsafe: boolean;
  locked: boolean;
  segment?: "body" | "quote";
}

export interface TranslationApplyResult {
  trace_id: string;
  ok: boolean;
  translated_text?: string;
  provider?: string;
  fallback_used?: boolean;
  fallback_provider?: string | null;
  retry_count?: number;
  error_code?: string;
  error_safe_message?: string;
  low_confidence_language?: boolean;
  skipped_same_language?: boolean;
  /** 命中的黑名单词（仅「查看安全状态」提示） */
  blocked_terms?: string[];
}

type RedactFn = typeof redactText;

function stableHash(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}

/** WhatsApp 气泡右下角时间/已读勾为 absolute，末行需预留右侧空间，避免「复制译文」等操作文案遮挡时间 */
const WA_BUBBLE_META_CLEARANCE_PX = "88px";

type HxThemePalette = {
  dark: boolean;
  muted: string;
  body: string;
  action: string;
  translated: string;
  warning: string;
  danger: string;
  sameLang: string;
  panelBg: string;
  panelBorder: string;
  divider: string;
};

function parseCssRgb(color: string): { r: number; g: number; b: number } | null {
  const s = String(color || "").trim();
  if (!s || s === "transparent") return null;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3
      ? hex[1].split("").map((c) => c + c).join("")
      : hex[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  }
  const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) };
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const toLin = (c: number) => {
    const x = Math.max(0, Math.min(255, c)) / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(rgb.r) + 0.7152 * toLin(rgb.g) + 0.0722 * toLin(rgb.b);
}

/** 判断宿主表面是否偏暗（气泡绿底 / 聊天暗背景），用于选对比色 */
function isDarkSurface(host?: Element | null): boolean {
  const candidates: Element[] = [];
  if (host) candidates.push(host);
  const bubble = host?.closest?.('[data-testid="msg-container"]') || null;
  if (bubble) candidates.push(bubble);
  const app = document.querySelector("#app, #main, body");
  if (app) candidates.push(app);
  for (const el of candidates) {
    try {
      const bg = getComputedStyle(el as Element).backgroundColor;
      const rgb = parseCssRgb(bg);
      if (!rgb) continue;
      // 透明/近透明则跳过，继续向上找
      const alphaMatch = String(bg).match(/rgba?\([^)]*,\s*([\d.]+)\s*\)/i);
      if (alphaMatch && Number(alphaMatch[1]) < 0.2) continue;
      return relativeLuminance(rgb) < 0.45;
    } catch { /* ignore */ }
  }
  try {
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return true;
  } catch { /* ignore */ }
  const root = document.documentElement;
  const body = document.body;
  if (root?.classList?.contains("dark") || body?.classList?.contains("dark")) return true;
  if (root?.getAttribute("data-theme") === "dark" || body?.getAttribute("data-theme") === "dark") return true;
  return false;
}

function hxThemePalette(host?: Element | null): HxThemePalette {
  const dark = isDarkSurface(host);
  if (dark) {
    return {
      dark: true,
      muted: "#cbd5e1",
      body: "#f1f5f9",
      action: "#7dd3fc",
      translated: "#4ade80",
      warning: "#fbbf24",
      danger: "#f87171",
      sameLang: "#94a3b8",
      panelBg: "rgba(15, 23, 42, 0.72)",
      panelBorder: "rgba(148, 163, 184, 0.28)",
      divider: "rgba(226, 232, 240, 0.35)"
    };
  }
  return {
    dark: false,
    muted: "#697586",
    body: "#2d3642",
    action: "#13b06e",
    translated: "#16c47f",
    warning: "#ffb020",
    danger: "#ff4d4f",
    sameLang: "#8e98a3",
    panelBg: "rgba(255, 255, 255, 0.96)",
    panelBorder: "rgba(228, 231, 236, 0.95)",
    divider: "rgba(244, 246, 248, 1)"
  };
}

function styleTranslationControlsRow(controls: HTMLElement): void {
  controls.style.display = "flex";
  controls.style.flexWrap = "wrap";
  controls.style.alignItems = "center";
  controls.style.gap = "6px";
  controls.style.boxSizing = "border-box";
  controls.style.width = "100%";
  controls.style.marginTop = "6px";
  controls.style.paddingRight = WA_BUBBLE_META_CLEARANCE_PX;
  controls.style.position = "relative";
  controls.style.zIndex = "0";
}

/** 操作链（重新翻译图标）：按气泡明暗选高对比色，避免黑夜绿气泡上黑字看不见 */
function styleTranslationActionButton(btn: HTMLElement, host?: Element | null): void {
  const p = hxThemePalette(host || btn);
  btn.style.border = "0";
  btn.style.background = "transparent";
  btn.style.padding = "2px 4px";
  btn.style.margin = "0";
  btn.style.cursor = "pointer";
  btn.style.font = "600 12px/1.35 system-ui, -apple-system, sans-serif";
  btn.style.color = p.action;
  btn.style.textDecoration = "underline";
  btn.style.textUnderlineOffset = "2px";
  btn.style.opacity = "1";
}

function styleRetranslateIconButton(btn: HTMLElement, host?: Element | null): void {
  const p = hxThemePalette(host || btn);
  btn.style.border = "0";
  btn.style.background = "transparent";
  btn.style.padding = "2px";
  btn.style.margin = "0";
  btn.style.cursor = "pointer";
  btn.style.flex = "0 0 auto";
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.justifyContent = "center";
  btn.style.color = p.action;
  btn.style.lineHeight = "1";
  btn.style.opacity = "0.92";
  btn.style.textDecoration = "none";
  btn.style.alignSelf = "flex-start";
}

const RETRANSLATE_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';

function createRetranslateIconButton(bubble: HTMLElement, onClick: () => void): HTMLButtonElement {
  const retry = document.createElement("button");
  retry.type = "button";
  retry.setAttribute("data-hx-retranslate-button", "");
  retry.setAttribute("title", "重新翻译");
  retry.setAttribute("aria-label", "重新翻译");
  retry.innerHTML = RETRANSLATE_ICON_SVG;
  styleRetranslateIconButton(retry, bubble);
  retry.addEventListener("click", (ev) => {
    try {
      ev.preventDefault();
      ev.stopPropagation();
    } catch {
      /* */
    }
    onClick();
  });
  return retry;
}

const ORIGINAL_COLLAPSE_LINE_COUNT = 2;

/** WA 原文常拆成多个 block 级 selectable-text，外层 -webkit-line-clamp 无效；用精确两行 max-height 裁切。 */
function measureOriginalCollapseLineHeight(el: HTMLElement): number {
  const sample =
    (el.querySelector("span.selectable-text, [data-testid='msg-text']") as HTMLElement | null) || el;
  try {
    const cs = window.getComputedStyle(sample);
    const fromLine = parseFloat(cs.lineHeight);
    if (Number.isFinite(fromLine) && fromLine > 0) return fromLine;
    const fontSize = parseFloat(cs.fontSize);
    if (Number.isFinite(fontSize) && fontSize > 0) return fontSize * 1.35;
  } catch {
    /* */
  }
  return 20;
}

function ensureOriginalCollapseEllipsis(el: HTMLElement): void {
  let mark = el.querySelector("[data-hx-original-collapse-ellipsis]") as HTMLElement | null;
  if (!mark) {
    mark = document.createElement("span");
    mark.setAttribute("data-hx-original-collapse-ellipsis", "");
    mark.setAttribute("data-hx-ui", "1");
    mark.textContent = "…";
    el.appendChild(mark);
  }
  mark.style.cssText =
    "position:absolute;right:0;bottom:0;pointer-events:none;padding:0 1px 0 6px;" +
    "margin:0;border:0;background:transparent;box-shadow:none;font:inherit;line-height:inherit;color:inherit;";
}

function applyOriginalLineClampStyles(el: HTMLElement): void {
  const lineHeight = measureOriginalCollapseLineHeight(el);
  el.style.display = "block";
  el.style.position = "relative";
  el.style.overflow = "hidden";
  el.style.maxHeight = `${Math.ceil(lineHeight * ORIGINAL_COLLAPSE_LINE_COUNT)}px`;
  el.style.removeProperty("-webkit-box-orient");
  el.style.removeProperty("-webkit-line-clamp");
  el.style.removeProperty("text-overflow");
  el.style.wordBreak = "break-word";
  ensureOriginalCollapseEllipsis(el);
}

function clearOriginalLineClampStyles(el: HTMLElement): void {
  el.style.removeProperty("display");
  el.style.removeProperty("position");
  el.style.removeProperty("-webkit-box-orient");
  el.style.removeProperty("-webkit-line-clamp");
  el.style.removeProperty("overflow");
  el.style.removeProperty("text-overflow");
  el.style.removeProperty("word-break");
  el.style.removeProperty("white-space");
  el.style.removeProperty("max-height");
  el.querySelectorAll("[data-hx-original-collapse-ellipsis]").forEach((n) => n.remove());
}

/** 显式换行段数（无布局时的回退）；软换行靠 DOM 高度判断。 */
function countHardOriginalLines(text: string): number {
  return String(text || "")
    .replace(/\r/g, "\n")
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean).length;
}

/** 原文视觉是否超过折叠行数：硬换行优先；否则看 DOM 高度（软换行）。 */
function originalExceedsCollapseLineLimit(el: HTMLElement, fallbackText: string): boolean {
  if (countHardOriginalLines(fallbackText) > ORIGINAL_COLLAPSE_LINE_COUNT) return true;
  try {
    const lineHeight = measureOriginalCollapseLineHeight(el);
    const fullHeight = Math.max(el.scrollHeight || 0, el.offsetHeight || 0);
    if (fullHeight > 0 && lineHeight > 0) {
      return fullHeight > lineHeight * ORIGINAL_COLLAPSE_LINE_COUNT + 1;
    }
  } catch {
    /* */
  }
  return false;
}

function shouldCollapseOriginal(input: {
  sameLanguage: boolean;
  exceedsLineLimit: boolean;
  hasTranslation: boolean;
}): boolean {
  return !input.sameLanguage && input.hasTranslation && input.exceedsLineLimit;
}

/** WhatsApp 长文自带「阅读更多 / Read more」控件 */
function isWaNativeReadMoreControl(el: Element | null): boolean {
  if (!el) return false;
  try {
    if (el.closest("[data-hx-ui],[data-hx-original-expand-button],[data-hx-original-collapse-button]")) return false;
    const aria = (el.getAttribute("aria-label") || "").trim();
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    const sample = (aria || text).slice(0, 48);
    if (!sample) return false;
    if (/^(Read less|Show less|收起|查看更少)$/i.test(sample)) return false;
    return /^(Read more|See more|阅读更多|查看更多|続きを読む|Mehr lesen)$/i.test(sample)
      || (/read more|see more|阅读更多|查看更多/i.test(sample) && sample.length <= 32);
  } catch {
    return false;
  }
}

function findWaNativeReadMoreButton(scope: Element | null): HTMLElement | null {
  if (!scope) return null;
  const candidates = Array.from(
    scope.querySelectorAll(
      '[data-testid="read-more"], [data-testid*="read-more" i], span[role="button"], div[role="button"], button, a'
    )
  ) as HTMLElement[];
  for (const el of candidates) {
    if (!isWaNativeReadMoreControl(el)) continue;
    // 优先点可点击根节点
    const clickable = (el.closest("button,[role='button'],a") as HTMLElement | null) || el;
    if (isWaNativeReadMoreControl(clickable) || clickable.contains(el)) return clickable;
  }
  return null;
}

/** 展开 WA 原生长文折叠；返回是否点到了控件 */
function expandWaNativeReadMore(scope: Element | null, maxClicks = 3): boolean {
  if (!scope) return false;
  let clicked = false;
  for (let i = 0; i < maxClicks; i++) {
    const btn = findWaNativeReadMoreButton(scope);
    if (!btn) break;
    try {
      btn.click();
      clicked = true;
    } catch {
      break;
    }
  }
  return clicked;
}

function isHxBubbleChromeNode(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  try {
    if (el.hasAttribute("data-hx-ui")) return true;
    if (el.hasAttribute("data-hx-original-collapse-body")) return true;
    if (el.hasAttribute("data-hx-original-collapse-actions")) return true;
    if (el.hasAttribute("data-hx-original-expand-button")) return true;
    if (el.hasAttribute("data-hx-original-collapse-button")) return true;
    if (el.hasAttribute("data-hx-original-collapse-fade")) return true;
    if (el.hasAttribute("data-hx-original-collapse-ellipsis")) return true;
    if (
      el.hasAttribute("data-hx-translation-divider") ||
      el.hasAttribute("data-hx-translated") ||
      el.hasAttribute("data-hx-translation-failure") ||
      el.hasAttribute("data-hx-translation-controls") ||
      el.hasAttribute("data-hx-language-low-confidence") ||
      el.hasAttribute("data-hx-translation-same-lang") ||
      el.hasAttribute("data-hx-quote-translation-slot")
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * 读取用于行数判断的原文。
 * 禁止对 childNodes 做 join("\\n")：WA 常把同一词拆成多个 inline span，
 * 用换行拼接会被误判成多行，从而短消息也出现「展开原文」。
 */
function readWaOriginalTextForCollapse(container: Element): string {
  try {
    const working = container.cloneNode(true) as HTMLElement;
    const collapseBody = working.querySelector("[data-hx-original-collapse-body]");
    const root = (collapseBody as HTMLElement | null) || working;
    root
      .querySelectorAll(
        [
          "[data-hx-ui]",
          "[data-hx-original-collapse-fade]",
          "[data-hx-original-collapse-ellipsis]",
          "[data-hx-original-collapse-actions]",
          "[data-hx-original-expand-button]",
          "[data-hx-original-collapse-button]",
          "[data-hx-translation-divider]",
          "[data-hx-translated]",
          "[data-hx-translation-failure]",
          "[data-hx-translation-controls]",
          "[data-hx-language-low-confidence]",
          "[data-hx-translation-same-lang]",
          "[data-hx-quote-translation-slot]",
          '[data-testid="msg-meta"]',
          "time"
        ].join(",")
      )
      .forEach((n) => n.remove());
    const leaves = Array.from(
      root.querySelectorAll('span.selectable-text, [data-testid="msg-text"]')
    ) as HTMLElement[];
    const topLeaves = leaves.filter(
      (el) => !leaves.some((other) => other !== el && other.contains(el)) && !el.closest('[data-testid="quoted-message"]')
    );
    let text = "";
    if (topLeaves.length) {
      text = topLeaves
        .map((el) => (el.innerText != null ? el.innerText : el.textContent) || "")
        .map((part) => part.replace(/\u200b/g, "").trim())
        .filter(Boolean)
        .join("\n");
    } else {
      text = (root.innerText != null ? root.innerText : root.textContent) || "";
    }
    return text
      .replace(/\u200b/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch {
    return "";
  }
}

function restoreOriginalCollapseDom(container: Element): void {
  const children = Array.from(container.children) as HTMLElement[];
  for (const child of children) {
    if (child.hasAttribute("data-hx-original-collapse-body")) {
      while (child.firstChild) {
        const next = child.firstChild;
        if (
          next.nodeType === 1 &&
          ((next as Element).hasAttribute("data-hx-original-collapse-fade") ||
            (next as Element).hasAttribute("data-hx-original-collapse-ellipsis"))
        ) {
          child.removeChild(next);
          continue;
        }
        container.insertBefore(next, child);
      }
      child.remove();
      continue;
    }
    if (
      child.hasAttribute("data-hx-original-expand-button") ||
      child.hasAttribute("data-hx-original-collapse-button") ||
      child.hasAttribute("data-hx-original-collapse-fade") ||
      child.hasAttribute("data-hx-original-collapse-ellipsis") ||
      child.hasAttribute("data-hx-original-collapse-actions")
    ) {
      child.remove();
    }
  }
  if (container instanceof HTMLElement) {
    container.removeAttribute("data-hx-original-collapsible");
    container.removeAttribute("data-hx-original-collapsed");
  }
}

function originalExpandLinkColor(host?: Element | null): string {
  return hxThemePalette(host).dark ? "#93c5fd" : "#2563eb";
}

function styleOriginalExpandLink(btn: HTMLElement, host?: Element | null): void {
  btn.style.border = "0";
  btn.style.background = "transparent";
  btn.style.padding = "2px 0";
  btn.style.margin = "0";
  btn.style.cursor = "pointer";
  btn.style.font = "600 12px/1.35 system-ui, -apple-system, sans-serif";
  btn.style.color = originalExpandLinkColor(host || btn);
  btn.style.textDecoration = "underline";
  btn.style.textUnderlineOffset = "3px";
  btn.style.textDecorationThickness = "1.5px";
}

function createOriginalToggleButton(
  host: HTMLElement,
  mode: "expand" | "collapse",
  onClick: () => void
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = mode === "expand" ? "展开原文" : "收起原文";
  btn.setAttribute(mode === "expand" ? "data-hx-original-expand-button" : "data-hx-original-collapse-button", "");
  btn.setAttribute("data-hx-ui", "1");
  styleOriginalExpandLink(btn, host);
  btn.addEventListener("click", (ev) => {
    try {
      ev.preventDefault();
      ev.stopPropagation();
    } catch {
      /* */
    }
    onClick();
  });
  return btn;
}

function insertBeforeTranslationChrome(container: HTMLElement, node: Node): void {
  const chrome = Array.from(container.childNodes).find((child) => isHxBubbleChromeNode(child));
  if (chrome) container.insertBefore(node, chrome);
  else container.appendChild(node);
}

function applyCollapsedOriginalUi(
  bubble: HTMLElement,
  container: HTMLElement,
  originalText: string,
  sameLanguage: boolean,
  hasTranslation: boolean
): void {
  restoreOriginalCollapseDom(container);
  if (bubble.querySelector('[data-testid="quoted-message"]')) return;
  if (sameLanguage || !hasTranslation) {
    bubble.removeAttribute("data-hx-original-expanded");
    return;
  }
  const textForMeasure = (originalText || "").trim() || readWaOriginalTextForCollapse(container);
  container.setAttribute("data-hx-original-collapsible", "1");
  if (bubble.getAttribute("data-hx-original-expanded") === "1") {
    expandWaNativeReadMore(bubble);
    const actions = document.createElement("div");
    actions.setAttribute("data-hx-original-collapse-actions", "");
    actions.setAttribute("data-hx-ui", "1");
    actions.style.display = "flex";
    actions.style.flexWrap = "wrap";
    actions.style.alignItems = "center";
    actions.style.gap = "12px";
    actions.style.marginTop = "4px";
    actions.appendChild(
      createOriginalToggleButton(bubble, "collapse", () => {
        bubble.removeAttribute("data-hx-original-expanded");
        applyCollapsedOriginalUi(bubble, container, readWaOriginalTextForCollapse(container), sameLanguage, hasTranslation);
      })
    );
    insertBeforeTranslationChrome(container, actions);
    return;
  }
  const originalNodes = Array.from(container.childNodes).filter((node) => !isHxBubbleChromeNode(node));
  if (!originalNodes.length) {
    container.removeAttribute("data-hx-original-collapsible");
    return;
  }
  const body = document.createElement("div");
  body.setAttribute("data-hx-original-collapse-body", "");
  body.style.pointerEvents = "auto";
  for (const node of originalNodes) body.appendChild(node);
  insertBeforeTranslationChrome(container, body);
  // 先挂到 DOM 再量高度：超过约两行才折叠（不是按句数）
  const exceedsLineLimit = originalExceedsCollapseLineLimit(body, textForMeasure);
  const collapsible = shouldCollapseOriginal({ sameLanguage, exceedsLineLimit, hasTranslation });
  if (!collapsible) {
    restoreOriginalCollapseDom(container);
    bubble.removeAttribute("data-hx-original-expanded");
    container.removeAttribute("data-hx-original-collapsible");
    return;
  }
  applyOriginalLineClampStyles(body);
  const actions = document.createElement("div");
  actions.setAttribute("data-hx-original-collapse-actions", "");
  actions.setAttribute("data-hx-ui", "1");
  actions.style.display = "flex";
  actions.style.flexWrap = "wrap";
  actions.style.alignItems = "center";
  actions.style.gap = "12px";
  actions.style.marginTop = "4px";
  actions.appendChild(
    createOriginalToggleButton(bubble, "expand", () => {
      bubble.setAttribute("data-hx-original-expanded", "1");
      restoreOriginalCollapseDom(container);
      expandWaNativeReadMore(bubble);
      applyCollapsedOriginalUi(bubble, container, readWaOriginalTextForCollapse(container), sameLanguage, hasTranslation);
      try {
        setTimeout(() => {
          try {
            expandWaNativeReadMore(bubble);
          } catch {
            /* */
          }
        }, 80);
      } catch {
        /* */
      }
    })
  );
  insertBeforeTranslationChrome(container, actions);
  container.setAttribute("data-hx-original-collapsed", "1");
}

function isEmojiOnlyText(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (!compact) return false;
  const withoutEmoji = compact.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\uFE0F\u200D]/gu, "");
  return withoutEmoji.length === 0;
}

function isNonMediaImage(el: Element): boolean {
  // 气泡内真实图片区：缩略图经常很扁（宽 >> 高），绝不能按短边当头像剔除
  if (el.closest(
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"], [data-testid="sticker"], [data-testid="sticker-thumb"], [data-testid="media"]'
  )) {
    if (el.classList?.contains("emoji") || el.getAttribute("data-plain-text")) return true;
    return false;
  }
  if (el.closest(
    '[data-testid="author"],[data-testid="message-author"],[data-testid="contact-photo"],[data-testid="avatar"],[data-testid="default-user"],header,footer,#pane-side,[data-testid="conversation-info-header"],[data-testid="msg-meta"],[data-icon]'
  )) return true;
  if (el.classList?.contains("emoji") || el.getAttribute("data-plain-text")) return true;
  const img = el as HTMLImageElement;
  const w = img.naturalWidth || img.width || Number(img.getAttribute("width")) || 0;
  const h = img.naturalHeight || img.height || Number(img.getAttribute("height")) || 0;
  const dispW = img.offsetWidth || img.clientWidth || 0;
  const dispH = img.offsetHeight || img.clientHeight || 0;
  const maxEdge = Math.max(w, h, dispW, dispH);
  // 头像 / 小图标：最长边过小
  if (maxEdge > 0 && maxEdge < 72) return true;
  const alt = (img.getAttribute("alt") || "").toLowerCase();
  // 反应区/行内 emoji 才按 alt 剔除；消息贴图（sticker）本身是可翻译媒体，不能拦
  if (/avatar|profile|reaction/.test(alt)) return true;
  if (/(^|\b)(emoji)(\b|$)/.test(alt) && maxEdge < 120) return true;
  return false;
}

function findBubbleImageElement(bubble: HTMLElement): HTMLImageElement | null {
  const mediaSel =
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"], [data-testid="sticker"], [data-testid="sticker-thumb"], [data-testid="media"]';
  const preferred = bubble.querySelector(
    `${mediaSel} img, ${mediaSel}`
  ) as HTMLImageElement | null;
  if (preferred && preferred.tagName === "IMG" && !isNonMediaImage(preferred)) return preferred;
  const mediaRoot = bubble.querySelector(mediaSel);
  if (mediaRoot) {
    if (mediaRoot instanceof HTMLImageElement && !isNonMediaImage(mediaRoot)) return mediaRoot;
    const imgs = Array.from(mediaRoot.querySelectorAll("img")) as HTMLImageElement[];
    for (const img of imgs) {
      if (isNonMediaImage(img)) continue;
      const src = img.currentSrc || img.src || "";
      if (!src) continue;
      if (src.startsWith("blob:") || src.startsWith("data:") || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(src)) {
        return img;
      }
    }
    if (preferred && preferred.tagName === "IMG") return preferred;
    if (imgs[0]) return imgs[0];
  }
  // 素材/贴图偶发无 media wrapper：取气泡内足够大的 blob/webp 图
  const loose = Array.from(bubble.querySelectorAll("img")) as HTMLImageElement[];
  for (const img of loose) {
    if (isNonMediaImage(img)) continue;
    const src = img.currentSrc || img.src || "";
    if (!src || src.startsWith("data:image/svg")) continue;
    const edge = Math.max(
      img.naturalWidth || 0,
      img.naturalHeight || 0,
      img.offsetWidth || 0,
      img.offsetHeight || 0,
      Number(img.getAttribute("width")) || 0,
      Number(img.getAttribute("height")) || 0
    );
    if (edge >= 96 && (src.startsWith("blob:") || /\.webp(\?|$)/i.test(src) || src.startsWith("data:image"))) {
      return img;
    }
  }
  return null;
}

function mediaKindForBubble(bubble: HTMLElement): "image" | "audio" | null {
  // 必须是真实图片缩略图/媒体区/贴图；禁止把群聊头像、emoji img 误判成「翻译图片」
  if (bubble.querySelector(
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"], [data-testid="sticker"], [data-testid="sticker-thumb"], [data-testid="media"]'
  )) {
    return "image";
  }
  // 素材库贴图：可能只有大 blob/webp，无 image-thumb
  if (findBubbleImageElement(bubble)) return "image";
  if (bubble.querySelector('audio, [data-testid="audio-player"], [data-testid="ptt"], [data-icon="audio-play"], [data-icon="ptt-out-blue"], [data-icon="ptt-in-blue"], [aria-label*="Voice"], [aria-label*="语音"], [aria-label*="PTT"]')) return "audio";
  return null;
}

function resolveBubbleMessageId(bubble: HTMLElement): string {
  const candidates = [
    bubble.getAttribute("data-id") || "",
    // 仅取「自身或父级」的 data-id；勿用 querySelector 下钻，避免点到气泡内嵌套节点的 id
    bubble.parentElement?.getAttribute("data-id") || "",
    bubble.closest("[data-id]")?.getAttribute("data-id") || "",
    bubble.getAttribute("data-hx-media-msg-id") || ""
  ];
  for (const c of candidates) {
    if (c && !c.startsWith("hxmedia_")) return c;
  }
  const stamped = bubble.getAttribute("data-hx-media-msg-id") || "";
  if (stamped) return stamped;
  return (
    "hxmedia_" +
    Date.now().toString(36) +
    "_" +
    Math.random().toString(36).slice(2, 10)
  );
}

type HxOpenImageWindow = Window & {
  __hxImageOpenTrackerInstalled?: boolean;
  /** 用户点开大图时的原气泡 DOM（最可靠的回写目标） */
  __hxOpenImageBubble?: HTMLElement | null;
  __hxOpenImageJob?: string;
  /** 最近一次「指针落在图片气泡上」的位置，供大图打开后几何反查 */
  __hxLastImagePointer?: { x: number; y: number; at: number } | null;
  /** 大图页「翻译图片」排队请求（气泡被虚拟列表回收时仍可 drain） */
  __hxViewerMediaPending?: { message_id: string; at: number } | null;
};

/** 结果/提示挂载点：紧贴图片缩略图下方，避免落到气泡末尾或其它消息视觉区 */
function ensureMediaResultSlot(bubble: HTMLElement): HTMLElement {
  const existing = bubble.querySelector(":scope > [data-hx-media-result-slot], [data-hx-media-result-slot]") as HTMLElement | null;
  if (existing && bubble.contains(existing)) {
    // 已在图片块之后则复用
    const media = bubble.querySelector(
      '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"], [data-testid="sticker"], [data-testid="sticker-thumb"], [data-testid="media"]'
    );
    if (!media || existing.compareDocumentPosition(media) & Node.DOCUMENT_POSITION_PRECEDING) {
      return existing;
    }
  }
  bubble.querySelectorAll("[data-hx-media-result-slot]").forEach((n) => n.remove());
  const slot = document.createElement("div");
  slot.setAttribute("data-hx-media-result-slot", "1");
  slot.style.display = "block";
  slot.style.width = "100%";
  slot.style.boxSizing = "border-box";
  slot.style.marginTop = "6px";
  slot.style.clear = "both";

  const media = bubble.querySelector(
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"], [data-testid="sticker"], [data-testid="sticker-thumb"], [data-testid="media"], [data-testid="audio-player"]'
  ) as HTMLElement | null;
  if (media) {
    // 找到包含媒体、且为 bubble 直接子级（或 copyable-text）的锚点，插到其后
    let anchor: HTMLElement = media;
    while (anchor.parentElement && anchor.parentElement !== bubble) {
      const parent = anchor.parentElement as HTMLElement;
      if (
        parent.classList?.contains("copyable-text")
        || parent.getAttribute("data-testid") === "image-thumb"
        || parent.getAttribute("data-testid") === "sticker"
      ) {
        anchor = parent;
        break;
      }
      anchor = parent;
    }
    // 再升到 bubble 的直接子节点，保证 afterend 仍在气泡内
    while (anchor.parentElement && anchor.parentElement !== bubble) {
      anchor = anchor.parentElement as HTMLElement;
    }
    anchor.insertAdjacentElement("afterend", slot);
  } else {
    bubble.appendChild(slot);
  }
  return slot;
}

/** 优先用点击时保存的气泡引用，其次用 message id 查找 */
function resolveOpenImageBubble(main: Element, openMsgId: string): HTMLElement | undefined {
  const w = window as HxOpenImageWindow;
  const ref = w.__hxOpenImageBubble;
  if (ref && ref.isConnected && main.contains(ref)) {
    // 引用仍在且仍是图片气泡
    if (mediaKindForBubble(ref) === "image" || ref.querySelector("[data-hx-media-image-hint], [data-hx-media-result-slot]")) {
      return ref;
    }
  }
  if (!openMsgId) return undefined;
  const found = findBubbleByMessageId(main, openMsgId);
  if (found) return found;
  // data-id 在父级（message-out）上时：用父级 id 反查 msg-container
  const nodes = Array.from(main.querySelectorAll('[data-testid="msg-container"]')) as HTMLElement[];
  return nodes.find((n) => {
    const id = n.getAttribute("data-id") || n.parentElement?.getAttribute("data-id") || n.closest("[data-id]")?.getAttribute("data-id") || "";
    return id === openMsgId || bubbleMatchesMessageId(id, openMsgId);
  });
}

/** 是否为「发图预览 / 素材发送预览」对话框（不是聊天大图页） */
function isComposeMediaPreview(el: Element | null): boolean {
  if (!el) return false;
  // 聊天消息列表内的节点一律不算发送预览：WA 发送动画会在消息行上遗留
  // data-animate-media-preview（素材库发出的图常见），若误判会让点击追踪直接丢弃
  if (el.closest('#main [data-testid="msg-container"], #main [data-testid="conversation-panel-messages"]')) return false;
  return !!el.closest(
    '[data-testid="media-preview"], [data-animate-media-preview="true"], [data-testid="drawer-middle"], [data-testid="expression-panel"]'
  );
}

/** 始终复位大图页「翻译图片」按钮（不依赖气泡是否仍在 DOM） */
function resetViewerTranslateButton(): void {
  document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((node) => {
    const btn = node as HTMLButtonElement;
    btn.disabled = false;
    btn.textContent = "翻译图片";
  });
  document.documentElement.removeAttribute("data-hx-media-viewer-pending");
  (window as HxOpenImageWindow).__hxViewerMediaPending = null;
}

function queueViewerMediaPending(messageId: string): void {
  const id = String(messageId || "").trim();
  if (!id) return;
  document.documentElement.setAttribute("data-hx-media-viewer-pending", id);
  (window as HxOpenImageWindow).__hxViewerMediaPending = { message_id: id, at: Date.now() };
}

/** 清掉「点开大图」绑定（Esc / X 按钮 / 点击外部关闭后都必须清，避免下一张图误挂旧气泡） */
function clearOpenImageStamp(): void {
  const w = window as HxOpenImageWindow;
  w.__hxOpenImageBubble = null;
  w.__hxOpenImageJob = undefined;
  document.documentElement.removeAttribute("data-hx-open-image-msg-id");
  document.documentElement.removeAttribute("data-hx-open-image-job");
  document.documentElement.removeAttribute("data-hx-open-image-at");
  document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
  document.querySelectorAll("[data-hx-media-viewer-root]").forEach((n) => n.removeAttribute("data-hx-media-viewer-root"));
}

/** 把某条图片气泡标记为「当前点开大图的原气泡」，结果回写以它为最高优先级 */
function stampOpenImageBubble(bubble: HTMLElement | null): void {
  const w = window as HxOpenImageWindow;
  if (!bubble || !bubble.closest("#main")) return;
  if (mediaKindForBubble(bubble) !== "image") return;
  const msgId = resolveBubbleMessageId(bubble);
  const job = "job_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  bubble.setAttribute("data-hx-media-msg-id", msgId);
  bubble.setAttribute("data-hx-media-open-job", job);
  w.__hxOpenImageBubble = bubble;
  w.__hxOpenImageJob = job;
  document.documentElement.setAttribute("data-hx-open-image-msg-id", msgId);
  document.documentElement.setAttribute("data-hx-open-image-job", job);
  document.documentElement.setAttribute("data-hx-open-image-at", String(Date.now()));
}

/**
 * 大图已打开时反推被点开的原气泡并打戳：
 * URL 比对（大图 src ↔ 气泡缩略图 src）→ 最近点图坐标几何命中 → 单图兜底（需刚点过图）。
 */
function inferOpenImageBubbleFromViewer(): void {
  const w = window as HxOpenImageWindow;
  const main = document.querySelector("#main");
  if (!main) return;
  const viewer = findOpenMediaViewer();
  if (!viewer) return;
  const ref = w.__hxOpenImageBubble;
  const openAt = Number(document.documentElement.getAttribute("data-hx-open-image-at") || "0");
  const fresh = ref && ref.isConnected && main.contains(ref) && Date.now() - openAt < 8000;
  if (fresh) return;

  const urls = new Set<string>();
  const push = (u?: string | null) => {
    const s = String(u || "").trim();
    if (s && !s.startsWith("data:image/svg")) urls.add(s);
  };
  push(viewer.img?.currentSrc || viewer.img?.src);
  viewer.root.querySelectorAll("img").forEach((n) => {
    const im = n as HTMLImageElement;
    push(im.currentSrc || im.src);
  });

  const bubbles = Array.from(main.querySelectorAll('[data-testid="msg-container"]')) as HTMLElement[];
  for (const b of bubbles.slice().reverse()) {
    if (mediaKindForBubble(b) !== "image") continue;
    const imgs = Array.from(b.querySelectorAll("img")) as HTMLImageElement[];
    if (imgs.some((im) => urls.has(im.currentSrc || im.src))) {
      stampOpenImageBubble(b);
      return;
    }
  }

  // 几何反推：最近点在图片气泡上的指针坐标（大图遮罩下 elementFromPoint 穿透不了，改为比对气泡矩形）
  const ptr = w.__hxLastImagePointer;
  if (ptr && Date.now() - ptr.at < 30000) {
    const hit = bubbles.find((b) => {
      if (mediaKindForBubble(b) !== "image") return false;
      const r = b.getBoundingClientRect();
      return r.width > 0 && ptr.x >= r.left && ptr.x <= r.right && ptr.y >= r.top && ptr.y <= r.bottom;
    });
    if (hit) {
      stampOpenImageBubble(hit);
      return;
    }
    // 无法比对：只有一条可见图片消息且刚点过图，退而用之
    const imageBubbles = bubbles.filter((b) => mediaKindForBubble(b) === "image");
    if (imageBubbles.length === 1) stampOpenImageBubble(imageBubbles[0]);
  }
}

/** 记录用户从聊天气泡点开的图片，供大图页翻译后回写原气泡 */
function installImageOpenTracker(): void {
  const w = window as HxOpenImageWindow;
  if (w.__hxImageOpenTrackerInstalled) return;
  w.__hxImageOpenTrackerInstalled = true;

  /** 点击「聊天里的图」时，保存被点气泡；确保素材图（可能无 image-thumb）也能记上 */
  const stampFromEventTarget = (t: Element) => {
    // 1) 正常缩略图路径
    const thumb = t.closest(
      '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"], [data-testid="sticker"], [data-testid="sticker-thumb"], [data-testid="media"], [data-testid="image-thumb"] img'
    );
    if (thumb) {
      stampOpenImageBubble(thumb.closest('[data-testid="msg-container"]') as HTMLElement | null);
      return true;
    }
    // 2) 气泡内任何真实媒体 img（素材图可能缺 image-thumb）
    const img = t.closest("img") as HTMLImageElement | null;
    if (img && !isNonMediaImage(img)) {
      const bubble = img.closest('#main [data-testid="msg-container"]') as HTMLElement | null;
      if (bubble && bubble.querySelector('img') && mediaKindForBubble(bubble) === "image") {
        stampOpenImageBubble(bubble);
        return true;
      }
    }
    // 3) 退而求其次：点击目标本身就在某条消息里，且该消息被判定为图片
    const container = t.closest('#main [data-testid="msg-container"]') as HTMLElement | null;
    if (container && mediaKindForBubble(container) === "image") {
      stampOpenImageBubble(container);
      return true;
    }
    return false;
  };

  // pointerdown/mousedown/click 三路都记：WA 有时在 pointerdown 就开大图并重排 DOM，click 可能落空
  const onPointer = (ev: Event) => {
    const t = ev.target as Element | null;
    if (!t || typeof t.closest !== "function") return;
    if (t.closest("[data-hx-media-viewer-root], [data-hx-media-viewer-translate]")) return;
    if (isComposeMediaPreview(t)) return;
    if (!t.closest("#main")) return;
    const me = ev as MouseEvent;
    const bubble = t.closest('#main [data-testid="msg-container"]') as HTMLElement | null;
    if (bubble && mediaKindForBubble(bubble) === "image") {
      // 强指针记录：供大图打开后按几何位置反查被点气泡
      w.__hxLastImagePointer = { x: me.clientX || 0, y: me.clientY || 0, at: Date.now() };
    }
    stampFromEventTarget(t);
  };
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("mousedown", onPointer, true);
  document.addEventListener("click", onPointer, true);

  // 关闭大图（Esc）时清掉绑定，避免下次误用旧 id
  document.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key !== "Escape") return;
      clearOpenImageStamp();
    },
    true
  );

  // 大图开着时周期性兜底反推；大图关闭（X / 点击外部）时及时清掉旧绑定
  const tick = () => {
    const viewer = findOpenMediaViewer();
    if (!viewer) {
      const openAt = Number(document.documentElement.getAttribute("data-hx-open-image-at") || "0");
      if (openAt && Date.now() - openAt > 1200) clearOpenImageStamp();
      return;
    }
    inferOpenImageBubbleFromViewer();
  };
  setInterval(tick, 350);
}

type OpenMediaViewerHit = {
  root: HTMLElement;
  img: HTMLImageElement | null;
  canvas: HTMLCanvasElement | null;
};

/**
 * 判定是否打开了「聊天大图页」。
 * 必须：大面积展示 + 不在气泡内 + 不是发送预览；禁止用「高 naturalWidth 小头像」误判。
 * 贴图大图页常只有 ~200–350px，门槛需低于普通照片。
 */
function findOpenMediaViewer(): OpenMediaViewerHit | null {
  const inChatBubble = (el: Element) => !!el.closest('#main [data-testid="msg-container"]');
  const inChrome = (el: Element) =>
    !!el.closest(
      '#pane-side, header, footer, [data-hx-media-viewer-translate], [data-testid="contact-photo"], [data-testid="avatar"], [data-testid="default-user"]'
    );

  const vw = Math.max(320, window.innerWidth || 0);
  const vh = Math.max(320, window.innerHeight || 0);
  const w = window as HxOpenImageWindow;
  const openAt = Number(document.documentElement.getAttribute("data-hx-open-image-at") || "0");
  const ptr = w.__hxLastImagePointer;
  // 用户刚从聊天点过图 / 已有绑定：用贴图友好门槛（贴图大图通常远小于普通照片）
  const soft =
    !!(document.documentElement.getAttribute("data-hx-open-image-msg-id"))
    || !!(w.__hxOpenImageBubble && w.__hxOpenImageBubble.isConnected)
    || !!(ptr && Date.now() - ptr.at < 30000)
    || !!(openAt && Date.now() - openAt < 30000);
  // 普通照片：占视口较大比例；贴图：边长约 140+ 即可（即使尚未打戳，dialog 内也放宽）
  const minDisplayArea = soft
    ? Math.min(vw * vh * 0.04, 160 * 160)
    : Math.min(vw * vh * 0.10, 240 * 200);
  const minEdge = soft ? 140 : 200;

  type Cand = { root: HTMLElement; img: HTMLImageElement | null; canvas: HTMLCanvasElement | null; area: number; nat: number };
  const state: { best: Cand | null } = { best: null };
  const consider = (root: HTMLElement, img: HTMLImageElement | null, canvas: HTMLCanvasElement | null) => {
    if (isComposeMediaPreview(root)) return;
    if (img) {
      if (isNonMediaImage(img)) return;
      const r = img.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      const nat = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);
      // 关键：必须「屏幕上够大」；不能只靠 naturalWidth（群头像原图常 >320）
      if (area < minDisplayArea && (r.width < minEdge || r.height < minEdge * 0.55)) return;
      const score = area;
      const cur = state.best;
      if (!cur || score > cur.area) {
        state.best = { root, img, canvas: null, area, nat };
      }
      return;
    }
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      const nat = Math.max(canvas.width || 0, canvas.height || 0);
      if (area < minDisplayArea && (r.width < minEdge || r.height < minEdge * 0.55)) return;
      const score = area;
      const cur = state.best;
      if (!cur || score > cur.area) {
        state.best = { root, img: null, canvas, area, nat };
      }
    }
  };

  const scanRoot = (root: HTMLElement) => {
    if (isComposeMediaPreview(root)) return;
    const imgs = Array.from(root.querySelectorAll("img")) as HTMLImageElement[];
    for (const img of imgs) {
      if (inChatBubble(img) || inChrome(img)) continue;
      const src = img.currentSrc || img.src || "";
      if (!src && !(img.naturalWidth > 0)) continue;
      consider(root, img, null);
    }
    const canvases = Array.from(root.querySelectorAll("canvas")) as HTMLCanvasElement[];
    for (const canvas of canvases) {
      if (inChatBubble(canvas) || inChrome(canvas)) continue;
      if ((canvas.width || 0) < 120 || (canvas.height || 0) < 80) continue;
      consider(root, null, canvas);
    }
  };

  // 显式大图页标记（不含 interactive-image：群聊内也会出现，易误判）
  const explicit = document.querySelector(
    '[data-testid="media-viewer"], [data-testid="media-viewer-modal"], [data-testid="image-viewer"], [data-testid="sticker-viewer"], [data-testid="media-canvas-viewer"]'
  ) as HTMLElement | null;
  if (explicit && !inChatBubble(explicit) && !isComposeMediaPreview(explicit)) scanRoot(explicit);

  document.querySelectorAll('[role="dialog"], [aria-modal="true"]').forEach((node) => {
    const host = node as HTMLElement;
    if (inChatBubble(host) || isComposeMediaPreview(host)) return;
    scanRoot(host);
  });

  // 收紧兜底：仅接受挂在 dialog / media-viewer 下、且展示面积足够大的图（不再扫全页孤立 img）
  document.querySelectorAll(
    '[role="dialog"] img, [aria-modal="true"] img, [data-testid="media-viewer"] img, [data-testid="media-viewer-modal"] img, [data-testid="image-viewer"] img, [data-testid="sticker-viewer"] img'
  ).forEach((node) => {
    if (!(node instanceof HTMLImageElement)) return;
    if (inChatBubble(node) || inChrome(node) || isComposeMediaPreview(node)) return;
    const root = (node.closest('[role="dialog"], [aria-modal="true"], [data-testid="media-viewer"], [data-testid="media-viewer-modal"], [data-testid="image-viewer"], [data-testid="sticker-viewer"]') as HTMLElement | null)
      || node;
    consider(root, node, null);
  });

  // 贴图友好兜底：刚点过图时，接受视口中央足够大的孤立 img（部分 WA 贴图查看器无 dialog 角色）
  if (soft && !state.best) {
    document.querySelectorAll("body > div img, body img").forEach((node) => {
      if (!(node instanceof HTMLImageElement)) return;
      if (inChatBubble(node) || inChrome(node) || isComposeMediaPreview(node)) return;
      const r = node.getBoundingClientRect();
      if (r.width < 140 || r.height < 140) return;
      if (r.width * r.height < 140 * 140) return;
      // 大致居中（贴图查看器常见）
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < vw * 0.15 || cx > vw * 0.85 || cy < vh * 0.08 || cy > vh * 0.85) return;
      const root = (node.closest("div") as HTMLElement | null) || node;
      consider(root, node, null);
    });
  }

  const best = state.best;
  if (!best) return null;
  return { root: best.root, img: best.img, canvas: best.canvas };
}

async function extractImageFromOpenViewer(): Promise<{ base64: string; mime: string; bytes: number } | null> {
  const viewer = findOpenMediaViewer();
  if (!viewer) return null;
  const candidates: Array<{ base64: string; mime: string; bytes: number } | null> = [];
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const pushUrl = async (url: string) => {
    const u = String(url || "").trim();
    if (!u || u.startsWith("data:image/svg")) return;
    try {
      const fromUrl = await withTimeout(fetchUrlAsBase64(u), 9000, "viewer_fetch_timeout");
      if (fromUrl && fromUrl.bytes >= 1200) candidates.push(fromUrl);
    } catch { /* ignore */ }
  };

  // 等大图从 LQIP 升级到高清（naturalWidth 稳定）
  if (viewer.img) {
    const img = viewer.img;
    let last = 0;
    for (let i = 0; i < 12; i++) {
      const nw = img.naturalWidth || 0;
      if (nw >= 400 && nw === last && img.complete) break;
      last = nw;
      try {
        if (typeof img.decode === "function") await withTimeout(img.decode(), 2500, "viewer_decode_timeout");
      } catch { /* ignore */ }
      await sleep(220);
    }
    await pushUrl(img.currentSrc || img.src || "");
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if (nw >= 120 && nh >= 60) {
      candidates.push(canvasImageToJpegBase64(img, nw, nh));
    }
  }

  // 扫大图容器内所有 img / 背景图，取最大原文件
  const urlSet = new Set<string>();
  viewer.root.querySelectorAll("img").forEach((node) => {
    const img = node as HTMLImageElement;
    if (img.closest("#pane-side, [data-hx-media-viewer-translate]")) return;
    const src = img.currentSrc || img.src || "";
    if (src) urlSet.add(src);
  });
  viewer.root.querySelectorAll("[style*='blob:'], [style*='http']").forEach((el) => {
    const bg = getComputedStyle(el as Element).backgroundImage || "";
    const m = bg.match(/url\(["']?(blob:[^"')]+|https?:[^"')]+)["']?\)/i);
    if (m?.[1]) urlSet.add(m[1]);
  });
  for (const u of urlSet) await pushUrl(u);

  if (viewer.canvas) {
    const c = viewer.canvas;
    if (c.width >= 160 && c.height >= 100) {
      candidates.push(canvasImageToJpegBase64(c, c.width, c.height));
    }
  }

  const ok = candidates.filter((x): x is { base64: string; mime: string; bytes: number } =>
    Boolean(x && x.base64 && x.bytes >= 1200)
  );
  ok.sort((a, b) => b.bytes - a.bytes);
  return ok[0] || null;
}

/** 大图打开时，强制把「翻译图片」绑定到当前可视的图（素材图偶发不走缩略图点击）。 */
function ensureMediaViewerTranslateUi(): boolean {
  installImageOpenTracker();
  const viewer = findOpenMediaViewer();
  const w = window as HxOpenImageWindow;

  if (!viewer) {
    // 大图已关（X / 点击外部，非 Esc）：清掉残留绑定与按钮
    const openAt = Number(document.documentElement.getAttribute("data-hx-open-image-at") || "0");
    if (openAt && Date.now() - openAt > 1200) {
      clearOpenImageStamp();
    } else {
      document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
      document.querySelectorAll("[data-hx-media-viewer-root]").forEach((n) =>
        n.removeAttribute("data-hx-media-viewer-root")
      );
    }
    return false;
  }
  // 大图已开：立即尝试反推绑定（URL / 几何 / 单图兜底），不等 350ms 轮询
  inferOpenImageBubbleFromViewer();
  const openMsgIdNow = document.documentElement.getAttribute("data-hx-open-image-msg-id") || "";
  const hasRefNow = !!(w.__hxOpenImageBubble && w.__hxOpenImageBubble.isConnected && document.querySelector("#main")?.contains(w.__hxOpenImageBubble));
  // 必须：真大图页 + （已记打开的气泡 或 能即时反推出气泡）
  if (!openMsgIdNow && !hasRefNow) {
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
    return false;
  }
  const { root } = viewer;
  root.setAttribute("data-hx-media-viewer-root", "1");
  let btn = root.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
  if (!btn) {
    btn = document.querySelector("body > [data-hx-media-viewer-translate]") as HTMLButtonElement | null;
  }
  if (btn && btn.isConnected) {
    return true;
  }
  btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("data-hx-media-viewer-translate", "image");
  btn.textContent = "翻译图片";
  Object.assign(btn.style, {
    position: "fixed",
    right: "24px",
    bottom: "96px",
    zIndex: "2147483646",
    padding: "12px 18px",
    border: "0",
    borderRadius: "8px",
    background: "#2563eb",
    color: "#fff",
    font: "600 15px/1.2 system-ui, -apple-system, sans-serif",
    boxShadow: "0 8px 24px rgba(0,0,0,.28)",
    cursor: "pointer"
  } as CSSStyleDeclaration);
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
    if (btn!.disabled) return;
    const main = document.querySelector("#main");
    if (!main) return;
    if (!findOpenMediaViewer()) {
      showCopyToast("请先点开大图后再翻译", 2800, "danger");
      return;
    }
    const msgId = document.documentElement.getAttribute("data-hx-open-image-msg-id") || "";
    const bubble = resolveOpenImageBubble(main, msgId);
    if (!bubble) {
      showCopyToast("找不到原消息，请关闭大图后重新点开图片", 2800, "danger");
      return;
    }
    // 以当前气泡真实 id 为准（避免父级/残留 id 串台）
    const liveId = resolveBubbleMessageId(bubble);
    const job = document.documentElement.getAttribute("data-hx-open-image-job") || ("job_" + Date.now().toString(36));
    bubble.setAttribute("data-hx-media-msg-id", liveId);
    bubble.setAttribute("data-hx-media-awaiting-id", liveId);
    bubble.setAttribute("data-hx-media-open-job", job);
    bubble.setAttribute("data-hx-media-prefer-viewer", "1");
    bubble.setAttribute("data-hx-media-translation-requested", "image");
    document.documentElement.setAttribute("data-hx-open-image-msg-id", liveId);
    (window as HxOpenImageWindow).__hxOpenImageBubble = bubble;
    // 全局排队：大图打开时气泡可能被虚拟列表回收，drain 仍能拿到请求
    queueViewerMediaPending(liveId);
    btn!.disabled = true;
    btn!.textContent = "识别翻译中…";
    showCopyToast("已开始识别大图文字…", 1800);
  });
  document.body.appendChild(btn);
  return true;
}

function ensureMediaTranslationButton(bubble: HTMLElement): boolean {
  const kind = mediaKindForBubble(bubble);
  if (!kind) return false;
  tryFlushPendingMediaResult(bubble);
  installImageOpenTracker();

  // 图片：气泡内不再放「点击翻译图片」（缩略图常裁切）；提示用户点开大图
  if (kind === "image") {
    bubble.querySelectorAll('[data-hx-media-translate-button="image"]').forEach((n) => n.remove());
    const slot = ensureMediaResultSlot(bubble);
    let hint = slot.querySelector("[data-hx-media-image-hint]") as HTMLElement | null;
    if (!hint) {
      // 清掉气泡内其它位置的旧 hint，避免看起来像下一条消息
      bubble.querySelectorAll("[data-hx-media-image-hint]").forEach((n) => {
        if (!slot.contains(n)) n.remove();
      });
      hint = document.createElement("div");
      hint.setAttribute("data-hx-media-image-hint", "1");
      hint.style.font = "12px/1.4 system-ui,-apple-system,sans-serif";
      hint.style.color = hxThemePalette(bubble).muted;
      hint.textContent = "点开大图后可翻译";
      slot.appendChild(hint);
    }
    ensureMediaViewerTranslateUi();
    return true;
  }

  const existing = bubble.querySelector("[data-hx-media-translate-button]") as HTMLButtonElement | null;
  if (existing?.getAttribute("data-hx-media-ux") === "v2") return true;
  existing?.remove();
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("data-hx-media-translate-button", kind);
  button.setAttribute("data-hx-media-kind", kind);
  button.setAttribute("data-hx-media-ux", "v2");
  button.style.display = "inline-flex";
  button.style.alignItems = "center";
  button.style.gap = "6px";
  button.style.marginTop = "8px";
  button.style.padding = "8px 12px";
  button.style.border = "0";
  button.style.borderRadius = "6px";
  button.style.background = "#2563eb";
  button.style.color = "#fff";
  button.style.font = "600 14px/1.2 system-ui,-apple-system,sans-serif";
  button.textContent = "点击翻译语音";
  button.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
    if (button.disabled || bubble.getAttribute("data-hx-media-translation-state") === "pending") {
      showCopyToast("正在处理中，请稍候…", 1600);
      return;
    }
    const msgId = resolveBubbleMessageId(bubble);
    bubble.setAttribute("data-hx-media-msg-id", msgId);
    bubble.setAttribute("data-hx-media-awaiting-id", msgId);
    bubble.setAttribute("data-hx-media-translation-requested", kind);
    button.disabled = true;
    button.textContent = "转写翻译中…";
    showCopyToast("已开始识别语音文字…", 1800);
  });
  const mount = bubble.querySelector(".copyable-text") || bubble.querySelector('[data-testid="audio-player"]')?.parentElement || bubble;
  mount.appendChild(button);
  return true;
}

function targetDriver(opts: { targetLang: string; sourceLang?: string; limit: number }, redactFn: RedactFn) {
  const main = document.querySelector("#main");
  const out = {
    requested: 0,
    skipped: 0,
    targets: [] as TranslationTarget[],
    scope_main_only: true,
    pane_side_touched: false,
    no_chat_text_logged: true,
    no_dom_html_logged: true
  };
  if (!main) return out;
  // 尽早安装点图追踪 + 大图按钮（贴图会话可能尚无 image-thumb，也要能出按钮）
  try {
    installImageOpenTracker();
    ensureMediaViewerTranslateUi();
  } catch { /* ignore */ }
  const conversationHash = "conv_hash_" + stableHash((main.getAttribute("data-id") || main.getAttribute("aria-label") || "main").slice(0, 64));
  const nodes = main.querySelectorAll('[data-testid="msg-container"]');
  for (let i = 0; i < nodes.length && out.targets.length < opts.limit; i++) {
    const bubble = nodes[i] as HTMLElement;
    const state = bubble.getAttribute("data-hx-translation-state");
    const manualRetryRequested = bubble.getAttribute("data-hx-retranslate-requested") === "1";
    if (state && !manualRetryRequested) {
      out.skipped++;
      continue;
    }
    if (bubble.closest("#pane-side") || bubble.closest("header") || bubble.closest("footer")) {
      out.skipped++;
      continue;
    }
    const locked = !!bubble.closest("[data-hx-chat-locked], [data-hx-recentdlp-locked]") || bubble.getAttribute("data-hx-locked") === "1";
    const hasMediaButton = ensureMediaTranslationButton(bubble);
    if (manualRetryRequested) {
      bubble.querySelectorAll("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-quote-translation-slot]").forEach((n) => n.remove());
      bubble.removeAttribute("data-hx-wa-expand-pass");
      bubble.removeAttribute("data-hx-original-expanded");
    }
    // WhatsApp 长文自带「阅读更多」：先展开再采集，避免首译只拿到截断正文
    if (expandWaNativeReadMore(bubble) && bubble.getAttribute("data-hx-wa-expand-pass") !== "1") {
      bubble.setAttribute("data-hx-wa-expand-pass", "1");
      out.skipped++;
      continue;
    }
    const quoteSelectors = '[data-testid="quoted-message"],[data-testid="quoted-mention"],.quoted-mention,[aria-label*="Quoted"],[aria-label*="引用"]';
    const primaryQuoteSelector = '[data-testid="quoted-message"],[data-testid="quoted-mention"],.quoted-mention';
    const authorMetaSelectors =
      '[data-testid="author"],[data-testid="message-author"],[data-testid="msg-meta"],[data-testid="msg-meta-time"],time,[data-icon="msg-dblcheck"],[data-icon="msg-check"],[data-icon="msg-time"],[data-icon="status-dblcheck"]';
    const hxUiSelectors =
      "[data-hx-translated],[data-hx-translation-divider],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-translation-same-lang],[data-hx-quote-translation-slot]";
    const visibleText = (el: Element | null) => (el?.textContent || "").replace(/\s+/g, " ").trim();
    const isAuthorOrMeta = (el: Element | null) => !!(el && el.closest(authorMetaSelectors));
    const isInsideQuote = (el: Element | null) => !!(el && el.closest(quoteSelectors));
    /** 每个气泡只保留一个引用根，避免长引用 DOM 多节点导致译文挂三次 */
    const uniqueQuoteRoots = (bubbleEl: HTMLElement): HTMLElement[] => {
      const preferred = Array.from(bubbleEl.querySelectorAll(primaryQuoteSelector)) as HTMLElement[];
      const fallback = preferred.length
        ? preferred
        : (Array.from(bubbleEl.querySelectorAll(quoteSelectors)) as HTMLElement[]);
      const outermost = fallback.filter((node) => !fallback.some((other) => other !== node && other.contains(node)));
      if (!outermost.length) return [];
      // WhatsApp 回复预览通常只有一层引用；取第一个最外层即可
      return [outermost[0]];
    };
    const readableLeavesIn = (root: Element, opts?: { excludeQuotes?: boolean }): HTMLElement[] => {
      const readableSelector = "span.selectable-text,.selectable-text,[dir='auto'],[dir='ltr'],[dir='rtl']";
      const candidates = Array.from(root.querySelectorAll(readableSelector)) as HTMLElement[];
      const leaves: HTMLElement[] = [];
      for (const candidate of candidates) {
        if (isAuthorOrMeta(candidate)) continue;
        if (opts?.excludeQuotes && isInsideQuote(candidate)) continue;
        if (candidate.closest(hxUiSelectors)) continue;
        const text = visibleText(candidate);
        if (!text) continue;
        const hasReadableChild = Array.from(candidate.querySelectorAll(readableSelector)).some((child) => {
          if (child === candidate) return false;
          if (opts?.excludeQuotes && isInsideQuote(child)) return false;
          return !!visibleText(child);
        });
        if (!hasReadableChild) leaves.push(candidate);
      }
      return leaves;
    };
    const firstReadable = (root: Element, opts?: { excludeQuotes?: boolean }): HTMLElement | null => {
      const leaves = readableLeavesIn(root, opts).slice().sort((a, b) => visibleText(b).length - visibleText(a).length);
      if (leaves[0]) return leaves[0];
      if (opts?.excludeQuotes) return null;
      return visibleText(root) ? (root as HTMLElement) : null;
    };
    /** 拼出 copyable 内全部正文（排除引用/元数据）。
     * 优先 clone 整容器读 innerText：真实 WA 长文常只有标题在 span.selectable-text，
     * 其余为同 dir=auto 下的兄弟文本节点；只走 leaf 会只译「1. Definitions」这类首行。 */
    const collectBodyText = (root: HTMLElement): string => {
      const normalizeBody = (s: string): string =>
        String(s || "")
          .replace(/\u200b/g, "")
          .replace(/\r\n/g, "\n")
          .replace(/[ \t]+\n/g, "\n")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
      const clone = root.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(quoteSelectors).forEach((n) => n.remove());
      clone.querySelectorAll(authorMetaSelectors).forEach((n) => n.remove());
      clone.querySelectorAll(hxUiSelectors).forEach((n) => n.remove());
      clone
        .querySelectorAll(
          "[data-hx-original-collapse-chrome],[data-hx-original-expand-button],[data-hx-original-collapse-button],[data-hx-original-collapse-ellipsis],[data-hx-original-collapse-fade],[data-testid='read-more-button'],.read-more-button"
        )
        .forEach((n) => n.remove());
      let full = "";
      try {
        full = normalizeBody((clone as HTMLElement).innerText || clone.textContent || "");
      } catch {
        full = normalizeBody(clone.textContent || "");
      }
      if (full) return full;

      const leaves = readableLeavesIn(root, { excludeQuotes: true });
      if (leaves.length) {
        const seen = new Set<string>();
        const parts: string[] = [];
        for (const leaf of leaves) {
          const t = visibleText(leaf);
          if (!t || seen.has(t)) continue;
          if (leaves.some((other) => other !== leaf && other.contains(leaf))) continue;
          seen.add(t);
          parts.push(t);
        }
        if (parts.length) return parts.join("\n");
      }
      return "";
    };
    const segments: Array<{ kind: "body" | "quote"; text: string; mountContainer: HTMLElement }> = [];
    for (const quoteRoot of uniqueQuoteRoots(bubble)) {
      const quoteLeaf = firstReadable(quoteRoot);
      const quote = visibleText(quoteLeaf);
      if (!quoteLeaf || !quote || isEmojiOnlyText(quote)) continue;
      // 译文挂在引用块后方的独立 slot，避免塞进 WA 引用 flex/line-clamp 里出现「右侧+截断+正文前」三次
      let slot = quoteRoot.nextElementSibling as HTMLElement | null;
      if (!slot || !slot.hasAttribute("data-hx-quote-translation-slot")) {
        slot = document.createElement("div");
        slot.setAttribute("data-hx-quote-translation-slot", "");
        Object.assign(slot.style, {
          display: "block",
          width: "100%",
          flex: "0 0 auto",
          clear: "both",
          boxSizing: "border-box",
          marginTop: "4px"
        } as CSSStyleDeclaration);
        quoteRoot.insertAdjacentElement("afterend", slot);
      }
      // 清掉引用块内部误挂的旧译文（历史 bug / 重新翻译）
      quoteRoot.querySelectorAll(hxUiSelectors).forEach((n) => n.remove());
      segments.push({ kind: "quote", text: quote, mountContainer: slot });
    }
    // 正文只在 .copyable-text 内采集，且必须排除嵌套的引用块（否则会把引用长文当成回复正文）
    const copyableRoots = Array.from(bubble.querySelectorAll(".copyable-text")) as HTMLElement[];
    let bestBody: { text: string; mountContainer: HTMLElement } | null = null;
    for (const root of copyableRoots) {
      if (root.closest(quoteSelectors)) continue;
      if (isAuthorOrMeta(root)) continue;
      const text = collectBodyText(root);
      if (!text || isEmojiOnlyText(text)) continue;
      if (!bestBody || text.length > bestBody.text.length) {
        bestBody = { text, mountContainer: root };
      }
    }
    if (bestBody) {
      segments.push({ kind: "body", text: bestBody.text, mountContainer: bestBody.mountContainer });
    }
    if (!segments.length || locked) {
      if (!hasMediaButton) out.skipped++;
      continue;
    }
    // 引用+正文必须同批采集：若只采到引用就标记 translated，正文会被永久跳过
    const remaining = opts.limit - out.targets.length;
    if (segments.length > remaining) {
      continue;
    }
    for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
      const segment = segments[segmentIndex];
      const redacted = redactFn(segment.text);
      if (isEmojiOnlyText(redacted.redacted)) {
        out.skipped++;
        continue;
      }
      const fp = "msg_hash_" + stableHash((bubble.getAttribute("data-id") || redacted.redacted + ":" + i) + ":" + segment.kind + ":" + segmentIndex);
      const trace = "trace_" + fp + "_" + stableHash(opts.targetLang + ":" + (opts.sourceLang || "auto") + ":" + segment.kind);
      segment.mountContainer.setAttribute("data-hx-translation-trace-id", trace);
      segment.mountContainer.setAttribute("data-hx-translation-segment", segment.kind);
      bubble.setAttribute("data-hx-message-fingerprint", fp);
      bubble.setAttribute("data-hx-translation-state", "pending");
      out.targets.push({
        trace_id: trace,
        redacted_text: redacted.redacted,
        target_lang: opts.targetLang,
        source_lang: opts.sourceLang,
        conversation_fingerprint_hash: conversationHash,
        message_fingerprint_hash: fp,
        redacted_char_count: redacted.redacted.length,
        unsafe: false,
        locked,
        segment: segment.kind
      });
      out.requested++;
    }
    if (manualRetryRequested) bubble.removeAttribute("data-hx-retranslate-requested");
  }
  out.pane_side_touched = document.querySelectorAll("#pane-side [data-hx-translation-state]").length > 0;
  return out;
}

function removeExistingTranslation(container: Element): void {
  restoreOriginalCollapseDom(container);
  // 只清当前挂载点的直接译文子节点；引用 slot 由引用 segment 管理，清正文时不得删掉
  Array.from(container.children).forEach((node) => {
    const el = node as HTMLElement;
    if (el.matches("[data-hx-quote-translation-slot]")) return;
    if (el.matches("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-translation-same-lang]")) {
      el.remove();
    }
  });
}

function waTranslationDividerBorderTop(fg: string): string {
  const mix = "1px solid color-mix(in srgb, " + fg + " 45%, transparent)";
  try {
    const probe = document.createElement("div");
    probe.style.borderTop = mix;
    if (probe.style.borderTop && probe.style.borderTop.indexOf("color-mix") >= 0) return mix;
  } catch {
    /* */
  }
  const m = String(fg).match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (m) return "1px solid rgba(" + m[1] + ", " + m[2] + ", " + m[3] + ", 0.45)";
  return "1px solid " + fg;
}

function sampleWaBubbleTextColor(container: Element, bubble?: Element | null): string {
  const host = (bubble || container.closest('[data-testid="msg-container"]') || container) as Element;
  const textEl =
    (container.querySelector("span.selectable-text, [data-testid='msg-text']") as HTMLElement | null) ||
    (host.querySelector("span.selectable-text, [data-testid='msg-text']") as HTMLElement | null);
  try {
    if (textEl) {
      const color = window.getComputedStyle(textEl).color;
      if (color && color !== "transparent") return color;
    }
  } catch {
    /* */
  }
  return hxThemePalette(host).body;
}

function appendTranslationDivider(container: Element, bubble?: Element | null): void {
  const divider = document.createElement("span");
  divider.setAttribute("data-hx-translation-divider", "");
  divider.setAttribute("data-hx-ui", "1");
  divider.style.display = "block";
  divider.style.width = "100%";
  divider.style.height = "0";
  divider.style.boxSizing = "border-box";
  divider.style.border = "0";
  const fg = sampleWaBubbleTextColor(container, bubble);
  divider.style.borderTop = waTranslationDividerBorderTop(fg);
  divider.style.margin = "8px 0 6px";
  divider.style.padding = "0";
  divider.style.opacity = "1";
  container.appendChild(divider);
}

function isUserReadingHistory(main: Element): boolean {
  const panel = (main.querySelector('[data-testid="conversation-panel-messages"]') || main) as HTMLElement;
  if (!panel || !panel.clientHeight) return false;
  const distanceFromBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight;
  return distanceFromBottom > Math.max(180, panel.clientHeight * 0.3);
}

function scrollMainToLatestMessage(main: Element): boolean {
  if (main.getAttribute("data-hx-translation-auto-scroll-done") === "1") return false;
  main.setAttribute("data-hx-translation-auto-scroll-done", "1");
  if (isUserReadingHistory(main)) return false;
  const latest = Array.from(main.querySelectorAll('[data-testid="msg-container"]')).pop() as HTMLElement | undefined;
  if (!latest) return false;
  const candidates = [
    main.querySelector('[data-testid="conversation-panel-messages"]') as HTMLElement | null,
    latest.parentElement as HTMLElement | null,
    main as HTMLElement
  ].filter((node, index, all): node is HTMLElement => !!node && all.indexOf(node) === index);
  for (const node of candidates) {
    try {
      if (typeof node.scrollTo === "function") node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
      else node.scrollTop = node.scrollHeight;
      node.scrollTop = node.scrollHeight;
    } catch {
      /* Ignore non-scrollable WhatsApp internals. */
    }
  }
  try {
    if (typeof latest.scrollIntoView === "function") latest.scrollIntoView({ block: "end", inline: "nearest" });
  } catch {
    /* scrollIntoView is best-effort only. */
  }
  return true;
}

function showCopyToast(message: string, ms = 1000, tone: "info" | "danger" = "info"): void {
  let toast = document.querySelector("[data-hx-copy-toast]") as HTMLElement | null;
  if (!toast) {
    toast = document.createElement("div");
    toast.setAttribute("data-hx-copy-toast", "");
    Object.assign(toast.style, {
      position: "fixed",
      left: "50%",
      bottom: "96px",
      transform: "translateX(-50%)",
      zIndex: "2147483646",
      color: "#f8fafc",
      padding: "10px 16px",
      borderRadius: "8px",
      font: "14px/1.3 system-ui, -apple-system, sans-serif",
      pointerEvents: "none",
      opacity: "0",
      transition: "opacity 0.18s ease",
      maxWidth: "min(420px, 90vw)",
      textAlign: "center",
      boxShadow: "0 8px 24px rgba(0,0,0,.28)"
    } as CSSStyleDeclaration);
    document.body.appendChild(toast);
  }
  toast.style.background = tone === "danger" ? "rgba(127, 29, 29, 0.94)" : "rgba(15, 23, 42, 0.92)";
  toast.textContent = message;
  toast.style.opacity = "1";
  const prev = Number(toast.getAttribute("data-hx-timer") || "0");
  if (prev) window.clearTimeout(prev);
  const timer = window.setTimeout(() => {
    toast!.style.opacity = "0";
    window.setTimeout(() => toast?.remove(), 200);
  }, ms);
  toast.setAttribute("data-hx-timer", String(timer));
}

type BlockedTermPatternInject = { term: string; match_type?: string; term_hash?: string };

function configureBlockedTermsDriver(input: { terms?: BlockedTermPatternInject[] }): Record<string, unknown> {
  const terms = Array.isArray(input?.terms) ? input.terms : [];
  const cleaned: BlockedTermPatternInject[] = [];
  for (const t of terms) {
    const term = typeof t?.term === "string" ? t.term.trim() : "";
    if (!term || term.length > 500) continue;
    cleaned.push({
      term,
      match_type: typeof t.match_type === "string" ? t.match_type : "contains",
      term_hash: typeof t.term_hash === "string" ? t.term_hash : undefined
    });
    if (cleaned.length >= 1000) break;
  }
  try {
    (window as Window & { __hxBlockedTermPatterns?: BlockedTermPatternInject[] }).__hxBlockedTermPatterns = cleaned;
  } catch {
    /* */
  }
  return { ok: true, count: cleaned.length, no_chat_text_logged: true };
}

function applyDriver(results: TranslationApplyResult[]) {
  const main = document.querySelector("#main");
  const out = {
    applied: 0,
    failed: 0,
    skipped: 0,
    idempotent: true,
    scrolled_to_latest: false,
    no_overlay_translation: true,
    no_chat_text_logged: true,
    no_dom_html_logged: true
  };
  if (!main) return out;
  for (const result of results) {
    const container = Array.from(main.querySelectorAll("[data-hx-translation-trace-id]"))
      .find((node) => node.getAttribute("data-hx-translation-trace-id") === result.trace_id) as HTMLElement | undefined;
    const bubble = container?.closest('[data-testid="msg-container"]') as HTMLElement | null;
    if (!bubble || !container) {
      out.skipped++;
      continue;
    }
    const isQuoteSegment = container.getAttribute("data-hx-translation-segment") === "quote";
    removeExistingTranslation(container);
    const blockedTerms = Array.isArray(result.blocked_terms)
      ? result.blocked_terms.map((t) => String(t || "").trim()).filter(Boolean)
      : [];
    if (blockedTerms.length) bubble.setAttribute("data-hx-blocked-terms", blockedTerms.join("\u0001"));
    else bubble.removeAttribute("data-hx-blocked-terms");
    const mk = (attr: string, text: string, css?: Partial<CSSStyleDeclaration>): HTMLElement => {
      const el = document.createElement("span");
      el.setAttribute(attr, "");
      el.style.display = "block";
      if (css) Object.assign(el.style, css);
      el.textContent = text;
      return el;
    };
    const theme = hxThemePalette(bubble);
    let contentEl: HTMLElement | null = null;
    if (result.ok && result.skipped_same_language) {
      contentEl = mk("data-hx-translation-same-lang", "已是目标语言，未调用翻译", {
        color: theme.sameLang,
        fontSize: "12px",
        marginTop: ""
      });
      bubble.setAttribute("data-hx-translation-state", "skipped_same_lang");
      bubble.setAttribute("data-hx-provider-status", "same_language");
      out.applied++;
    } else if (result.ok && result.translated_text) {
      contentEl = mk("data-hx-translated", result.translated_text, {
        color: theme.translated,
        clear: isQuoteSegment ? "both" : "",
        marginTop: "",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere"
      });
      bubble.setAttribute("data-hx-translation-state", "translated");
      bubble.setAttribute("data-hx-provider-status", result.fallback_used ? "fallback" : "ok");
      out.applied++;
    } else {
      const safe = result.error_safe_message || "翻译失败，可重试";
      const isBlocked = result.error_code === "BLOCKED_TERM_DETECTED";
      contentEl = mk("data-hx-translation-failure", `${safe} · ${result.error_code || "UNKNOWN_ERROR"} · retry ${result.retry_count || 0}`, {
        color: isBlocked ? theme.danger : theme.warning
      });
      bubble.setAttribute("data-hx-translation-state", isBlocked ? "blocked_term" : "failed");
      bubble.setAttribute("data-hx-provider-status", isBlocked ? "blocked" : "failed");
      out.failed++;
    }
    if (isQuoteSegment) {
      if (contentEl) {
        if (contentEl.hasAttribute("data-hx-translated") || contentEl.hasAttribute("data-hx-translation-failure")) {
          contentEl.style.clear = "both";
          contentEl.style.marginTop = "5px";
        } else {
          contentEl.style.marginTop = "5px";
        }
        container.appendChild(contentEl);
      }
      continue;
    }
    applyCollapsedOriginalUi(
      bubble,
      container,
      readWaOriginalTextForCollapse(container),
      !!result.skipped_same_language,
      !!(result.ok && result.translated_text)
    );
    appendTranslationDivider(container, bubble);
    if (result.ok && result.low_confidence_language) {
      container.appendChild(
        mk("data-hx-language-low-confidence", "语言检测不确定，已使用 auto；可手动选择源语言", { color: theme.warning })
      );
    }
    // 译文/提示与刷新图标同一行：文案在左，图标在右
    const row = document.createElement("span");
    row.setAttribute("data-hx-translation-controls", "");
    row.style.display = "flex";
    row.style.flexWrap = "nowrap";
    row.style.alignItems = "flex-start";
    row.style.gap = "8px";
    row.style.boxSizing = "border-box";
    row.style.width = "100%";
    row.style.marginTop = "2px";
    row.style.paddingRight = WA_BUBBLE_META_CLEARANCE_PX;
    row.style.position = "relative";
    row.style.zIndex = "0";
    if (contentEl) {
      contentEl.style.flex = "1 1 auto";
      contentEl.style.minWidth = "0";
      row.appendChild(contentEl);
    }
    row.appendChild(
      createRetranslateIconButton(bubble, () => bubble.setAttribute("data-hx-retranslate-requested", "1"))
    );
    container.appendChild(row);
  }
  if (out.applied > 0 || out.failed > 0) out.scrolled_to_latest = scrollMainToLatestMessage(main);
  out.no_overlay_translation = Array.from(document.querySelectorAll("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls]")).every((node) => {
    const el = node as HTMLElement;
    const style = getComputedStyle(el);
    return style.position !== "absolute" && style.position !== "fixed" && !!el.closest('[data-testid="msg-container"]') && !!el.closest("#main");
  });
  return out;
}

function restoreDriver() {
  const main = document.querySelector("#main");
  if (!main) return { restored: 0, no_chat_text_logged: true, no_dom_html_logged: true };
  let restored = 0;
  main.querySelectorAll("[data-hx-translation-state]").forEach((bubble) => {
    bubble.querySelectorAll("[data-hx-translation-trace-id],[data-hx-quote-translation-slot]").forEach((node) => {
      removeExistingTranslation(node);
      node.removeAttribute("data-hx-translation-trace-id");
      node.removeAttribute("data-hx-translation-segment");
      if ((node as HTMLElement).hasAttribute("data-hx-quote-translation-slot")) node.remove();
    });
    bubble.removeAttribute("data-hx-translation-state");
    bubble.removeAttribute("data-hx-provider-status");
    bubble.removeAttribute("data-hx-retranslate-requested");
    bubble.removeAttribute("data-hx-blocked-terms");
    bubble.removeAttribute("data-hx-wa-expand-pass");
    bubble.removeAttribute("data-hx-original-expanded");
    restored++;
  });
  return { restored, no_chat_text_logged: true, no_dom_html_logged: true };
}

function statusDriver() {
  const main = document.querySelector("#main");
  const all = main ? main.querySelectorAll("[data-hx-translation-state]") : [];
  const failed = main ? main.querySelectorAll('[data-hx-translation-state="failed"]') : [];
  const translated = main ? main.querySelectorAll('[data-hx-translation-state="translated"]') : [];
  const low = main ? main.querySelectorAll("[data-hx-language-low-confidence]") : [];
  const pane = document.querySelectorAll("#pane-side [data-hx-translation-state]");
  return {
    active: all.length,
    translated: translated.length,
    failed: failed.length,
    low_confidence_count: low.length,
    pane_side_touched: pane.length > 0,
    no_chat_text_logged: true,
    no_dom_html_logged: true
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    // 避免 String.fromCharCode(...hugeArray) 触发调用栈溢出
    const slice = bytes.subarray(i, i + chunk);
    let part = "";
    for (let j = 0; j < slice.length; j++) part += String.fromCharCode(slice[j]!);
    binary += part;
  }
  return btoa(binary);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label = "timeout"): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

async function fetchUrlAsBase64(url: string): Promise<{ base64: string; mime: string; bytes: number } | null> {
  try {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
    const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res.ok) return null;
    const mime = (res.headers.get("content-type") || "").split(";")[0].trim() || "application/octet-stream";
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) return null;
    return { base64: arrayBufferToBase64(buf), mime, bytes: buf.byteLength };
  } catch {
    return null;
  }
}

/** 将图片压到 OCR 足够清晰的体积，避免 IPC/JSON 传输超大 base64 失败后界面卡住。 */
function canvasImageToJpegBase64(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxEdge = 2400,
  quality = 0.92
): { base64: string; mime: string; bytes: number } | null {
  if (!(srcW > 0 && srcH > 0)) return null;
  // 过小预览图（模糊占位）不适合 OCR——按最长边判断，避免扁长截图被误杀
  if (Math.max(srcW, srcH) < 48) return null;
  try {
    // 小图放大再送 OCR，提升截图缩略图识别率
    const minEdgeTarget = 720;
    const upscale = Math.max(srcW, srcH) < minEdgeTarget
      ? Math.min(3, minEdgeTarget / Math.max(srcW, srcH))
      : 1;
    const scale = Math.min(upscale, maxEdge / Math.max(srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    // 白底，避免透明 PNG 被压成近黑图导致 OCR 失败
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, w, h);
    // 仅拒绝「未解码白画布 / 纯黑空帧」；低对比度真实截图仍放行
    try {
      const sample = ctx.getImageData(0, 0, w, h).data;
      const step = Math.max(1, Math.floor((w * h) / 400));
      let n = 0;
      let sum = 0;
      let sumSq = 0;
      for (let i = 0; i < sample.length; i += 4 * step) {
        const y = 0.299 * sample[i]! + 0.587 * sample[i + 1]! + 0.114 * sample[i + 2]!;
        sum += y;
        sumSq += y * y;
        n += 1;
      }
      if (n >= 8) {
        const mean = sum / n;
        const variance = sumSq / n - mean * mean;
        if (variance < 12 && mean > 248) return null;
        if (variance < 8 && mean < 6) return null;
      }
    } catch {
      // getImageData 在污染画布上会抛错，交给上层改走 fetch
      return null;
    }
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const base64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
    if (!base64 || base64.length < 800) return null;
    return { base64, mime: "image/jpeg", bytes: Math.floor((base64.length * 3) / 4) };
  } catch {
    return null;
  }
}

async function waitImageDecoded(img: HTMLImageElement, timeoutMs = 5000): Promise<boolean> {
  const ready = () => Math.max(img.naturalWidth, img.naturalHeight) >= 48;
  if (img.complete && ready()) return true;
  try {
    if (typeof img.decode === "function") {
      await withTimeout(img.decode(), timeoutMs, "image_decode_timeout");
    } else {
      await withTimeout(
        new Promise<void>((resolve, reject) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const onLoad = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error("image_load_failed"));
          };
          const cleanup = () => {
            img.removeEventListener("load", onLoad);
            img.removeEventListener("error", onErr);
          };
          img.addEventListener("load", onLoad);
          img.addEventListener("error", onErr);
        }),
        timeoutMs,
        "image_load_timeout"
      );
    }
  } catch {
    return false;
  }
  return ready();
}

/** 从 WA Store 拉取完整原图（与语音路径一致；DOM 缩略图常被裁切/模糊） */
async function extractImageFromWaStore(bubble: HTMLElement): Promise<{ base64: string; mime: string; bytes: number } | null> {
  const messageId =
    bubble.getAttribute("data-id") ||
    (() => {
      const parent = bubble.closest("[data-id]");
      return parent?.getAttribute("data-id") || "";
    })() ||
    (() => {
      const stamped = bubble.getAttribute("data-hx-media-msg-id") || "";
      return stamped.startsWith("hxmedia_") ? "" : stamped;
    })();
  if (!messageId || messageId.startsWith("hxmedia_")) return null;
  const w = window as Window & {
    Store?: { Msg?: { get?: (key: unknown) => unknown; models?: unknown[]; _models?: unknown[]; find?: (key: unknown) => unknown }; DownloadManager?: Record<string, unknown> };
    require?: (name: string) => unknown;
  };
  const serialized = (value: unknown): string => {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      const o = value as { _serialized?: string; id?: unknown };
      if (typeof o._serialized === "string") return o._serialized;
      if (o.id != null && o.id !== value) return serialized(o.id);
    }
    return String(value);
  };
  const getMsgCollection = () => {
    if (w.Store?.Msg) return w.Store.Msg;
    try {
      if (typeof w.require === "function") {
        const cols = w.require("WAWebCollections") as { Msg?: NonNullable<typeof w.Store>["Msg"] };
        if (cols?.Msg) return cols.Msg;
      }
    } catch { /* ignore */ }
    return null;
  };
  const Msg = getMsgCollection();
  if (!Msg) return null;
  const tryGet = (key: unknown) => {
    if (key == null) return null;
    try {
      if (typeof Msg.get === "function") {
        const hit = Msg.get(key) as Record<string, unknown> | undefined;
        if (hit) return hit;
      }
    } catch { /* ignore */ }
    try {
      if (typeof Msg.find === "function") {
        const hit = Msg.find(key) as Record<string, unknown> | undefined;
        if (hit) return hit;
      }
    } catch { /* ignore */ }
    return null;
  };
  let msg = tryGet(messageId) as Record<string, unknown> | null;
  if (!msg) {
    try {
      if (typeof w.require === "function") {
        const MsgKeyMod = w.require("WAWebMsgKey") as unknown;
        if (typeof (MsgKeyMod as { fromString?: (s: string) => unknown }).fromString === "function") {
          msg = tryGet((MsgKeyMod as { fromString: (s: string) => unknown }).fromString(messageId));
        }
        if (!msg) {
          const m = messageId.match(/^(true|false)_(.+)_([^_]+)$/);
          if (m && typeof MsgKeyMod === "function") {
            let remote: unknown = m[2];
            try {
              const WidFactory = w.require("WAWebWidFactory") as { createWid?: (s: string) => unknown };
              if (typeof WidFactory?.createWid === "function") remote = WidFactory.createWid(m[2]!);
            } catch { /* ignore */ }
            const key = new (MsgKeyMod as new (opts: Record<string, unknown>) => unknown)({
              fromMe: m[1] === "true",
              remote,
              id: m[3]
            });
            msg = tryGet(key);
          }
        }
      }
    } catch { /* ignore */ }
  }
  if (!msg) {
    const models = (Msg._models || Msg.models || []) as Array<Record<string, unknown>>;
    const tail = messageId.includes("_") ? messageId.slice(messageId.lastIndexOf("_") + 1) : messageId;
    for (const candidate of models) {
      const sid = serialized(candidate.id) || serialized(candidate.__x_id);
      if (!sid) continue;
      if (sid === messageId || sid.endsWith("_" + tail) || messageId.endsWith(sid)) {
        const type = String(candidate.type || candidate.__x_type || "").toLowerCase();
        if (type === "image" || type === "sticker" || !type) {
          msg = candidate;
          break;
        }
      }
    }
  }
  if (!msg) return null;

  const md = (msg.mediaData || msg.__x_mediaData || {}) as Record<string, unknown>;
  const mime = String(md.mimetype || msg.mimetype || "image/jpeg").split(";")[0].trim() || "image/jpeg";
  const readBlobLike = async (blob: unknown): Promise<{ base64: string; mime: string; bytes: number } | null> => {
    if (!blob) return null;
    try {
      if (typeof (blob as Blob).arrayBuffer === "function") {
        const buf = await (blob as Blob).arrayBuffer();
        if (buf.byteLength >= 400) {
          return {
            base64: arrayBufferToBase64(buf),
            mime: ((blob as Blob).type || mime).split(";")[0].trim() || mime,
            bytes: buf.byteLength
          };
        }
      }
    } catch { /* ignore */ }
    try {
      if (typeof (blob as { url?: () => string }).url === "function") {
        const u = (blob as { url: () => string }).url();
        if (u) return await fetchUrlAsBase64(u);
      }
    } catch { /* ignore */ }
    return null;
  };

  try {
    if (typeof md.download === "function") await (md.download as () => Promise<unknown>)();
    else if (typeof (msg as { downloadMedia?: () => Promise<unknown> }).downloadMedia === "function") {
      await (msg as { downloadMedia: () => Promise<unknown> }).downloadMedia();
    }
  } catch { /* ignore */ }

  const renderable = String(md.renderableUrl || msg.renderableUrl || "");
  if (renderable) {
    const got = await fetchUrlAsBase64(renderable);
    if (got && got.bytes >= 400) {
      got.mime = got.mime.startsWith("image/") ? got.mime : mime;
      return got;
    }
  }
  const fromBlob = await readBlobLike(md.mediaBlob || msg.mediaBlob);
  if (fromBlob) return fromBlob;

  try {
    const downloadMedia = msg.downloadMedia;
    if (typeof downloadMedia === "function") {
      const decrypted = await (downloadMedia as (opts?: Record<string, unknown>) => Promise<unknown>).call(msg, {
        downloadEvenIfExpensive: true,
        rmrReason: 1
      });
      const fromDl = await readBlobLike(decrypted);
      if (fromDl) return fromDl;
      if (decrypted instanceof ArrayBuffer && decrypted.byteLength >= 400) {
        return { base64: arrayBufferToBase64(decrypted), mime, bytes: decrypted.byteLength };
      }
    }
  } catch { /* ignore */ }

  let DM = w.Store?.DownloadManager;
  if (!DM && typeof w.require === "function") {
    try { DM = w.require("WAWebDownloadManager") as Record<string, unknown>; } catch { /* ignore */ }
  }
  const download = DM && (DM.downloadAndMaybeDecrypt || DM.downloadAndDecrypt);
  if (typeof download === "function" && (msg.mediaKey || md.mediaKey || msg.directPath || md.directPath)) {
    try {
      const decrypted = await (download as (this: unknown, opts: Record<string, unknown>) => Promise<unknown>).call(DM, {
        directPath: msg.directPath || md.directPath,
        encFilehash: msg.encFilehash || md.encFilehash,
        filehash: msg.filehash || md.filehash,
        mediaKey: msg.mediaKey || md.mediaKey,
        mediaKeyTimestamp: msg.mediaKeyTimestamp || md.mediaKeyTimestamp,
        mimetype: mime,
        type: msg.type || md.type || "image"
      });
      if (decrypted instanceof ArrayBuffer && decrypted.byteLength >= 400) {
        return { base64: arrayBufferToBase64(decrypted), mime, bytes: decrypted.byteLength };
      }
      const fromDec = await readBlobLike(decrypted);
      if (fromDec) return fromDec;
    } catch { /* ignore */ }
  }
  return null;
}

async function extractImagePayload(bubble: HTMLElement): Promise<{ base64: string; mime: string; bytes: number } | null> {
  const pickBest = (
    items: Array<{ base64: string; mime: string; bytes: number } | null | undefined>
  ): { base64: string; mime: string; bytes: number } | null => {
    const ok = items.filter((x): x is { base64: string; mime: string; bytes: number } =>
      Boolean(x && x.base64 && x.bytes >= 400)
    );
    if (!ok.length) return null;
    ok.sort((a, b) => b.bytes - a.bytes);
    return ok[0] || null;
  };

  const candidates: Array<{ base64: string; mime: string; bytes: number } | null> = [];
  const preferViewer = bubble.getAttribute("data-hx-media-prefer-viewer") === "1";
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // 大图翻译模式：只允许大图/Store 原图，禁止回退到气泡缩略（否则必裁切/NO_TEXT）
  // 重试次数压到 3：外层 drain 还有 20s 墙钟，避免「识别翻译中」空转过久
  if (preferViewer) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const fromViewer = await withTimeout(extractImageFromOpenViewer(), 6000, "viewer_extract_timeout");
        // 贴纸/素材图常 <2.5KB，降到 800 仍优先用原图
        if (fromViewer && fromViewer.bytes >= 800) return fromViewer;
      } catch { /* retry */ }
      try {
        const fromStore = await withTimeout(extractImageFromWaStore(bubble), 8000, "image_store_timeout");
        if (fromStore && fromStore.bytes >= 800) return fromStore;
      } catch { /* retry */ }
      await sleep(200);
    }
    return null;
  }

  // 0a) 大图页打开时优先抽大图
  try {
    const openId = document.documentElement.getAttribute("data-hx-open-image-msg-id") || "";
    const bubbleId = bubble.getAttribute("data-id") || bubble.getAttribute("data-hx-media-msg-id") || "";
    if (openId && bubbleId && openId === bubbleId && findOpenMediaViewer()) {
      const fromViewer = await withTimeout(extractImageFromOpenViewer(), 12000, "viewer_extract_timeout");
      if (fromViewer && fromViewer.bytes >= 2500) candidates.push(fromViewer);
    }
  } catch {
    /* ignore */
  }

  // 0b) WA Store 完整原图（优先于 DOM 缩略）
  try {
    const fromStore = await withTimeout(extractImageFromWaStore(bubble), 15000, "image_store_timeout");
    if (fromStore && fromStore.bytes >= 400) candidates.push(fromStore);
  } catch {
    /* Store 未就绪 */
  }

  const mediaRoot = (bubble.querySelector(
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]'
  ) as HTMLElement | null) || null;
  const img = findBubbleImageElement(bubble);

  const tryFetchUrl = async (url: string) => {
    if (!url) return;
    try {
      const fromUrl = await withTimeout(fetchUrlAsBase64(url), 9000, "image_fetch_timeout");
      if (!(fromUrl && fromUrl.bytes >= 600)) return;
      if (fromUrl.bytes > 1_200_000 && fromUrl.mime.startsWith("image/")) {
        const rebuilt = new Image();
        try {
          const loaded = await withTimeout(
            new Promise<HTMLImageElement>((resolve, reject) => {
              rebuilt.onload = () => resolve(rebuilt);
              rebuilt.onerror = () => reject(new Error("image_reload_failed"));
              rebuilt.src = `data:${fromUrl.mime};base64,${fromUrl.base64}`;
            }),
            8000,
            "image_reload_timeout"
          );
          const compressed = canvasImageToJpegBase64(
            loaded,
            loaded.naturalWidth || loaded.width,
            loaded.naturalHeight || loaded.height
          );
          candidates.push(compressed || fromUrl);
        } catch {
          candidates.push(fromUrl);
        }
        return;
      }
      if (fromUrl.mime.startsWith("image/") || fromUrl.mime === "application/octet-stream") {
        // 小图优先保留原始 blob（完整像素）；再附带放大版供 OCR。勿因体积小改用屏幕裁切预览。
        candidates.push(fromUrl);
        const rebuilt = new Image();
        try {
          const loaded = await withTimeout(
            new Promise<HTMLImageElement>((resolve, reject) => {
              rebuilt.onload = () => resolve(rebuilt);
              rebuilt.onerror = () => reject(new Error("image_reload_failed"));
              rebuilt.src = `data:${fromUrl.mime === "application/octet-stream" ? "image/jpeg" : fromUrl.mime};base64,${fromUrl.base64}`;
            }),
            8000,
            "image_reload_timeout"
          );
          const nw = loaded.naturalWidth || 0;
          const nh = loaded.naturalHeight || 0;
          if (nw >= 48 && nh >= 24) {
            const prepared = canvasImageToJpegBase64(loaded, nw, nh);
            if (prepared) candidates.push(prepared);
          }
        } catch {
          /* keep fromUrl only */
        }
        return;
      }
      candidates.push(fromUrl);
    } catch {
      /* timeout / fetch fail */
    }
  };

  // 1) 优先 fetch 原始 blob/data
  if (img?.src) await tryFetchUrl(img.src);
  if (img?.currentSrc && img.currentSrc !== img.src) await tryFetchUrl(img.currentSrc);

  // CSS background-image（部分缩略图不用 <img src>）
  if (mediaRoot) {
    const nodes = [mediaRoot, ...Array.from(mediaRoot.querySelectorAll("*"))].slice(0, 40);
    for (const node of nodes) {
      try {
        const bg = getComputedStyle(node as Element).backgroundImage || "";
        const m = bg.match(/url\(\s*["']?(blob:[^"')]+|data:image[^"')]+)["']?\s*\)/i);
        if (m?.[1]) await tryFetchUrl(m[1]);
      } catch {
        /* ignore */
      }
    }
  }

  // 2) 仅在真实解码完成后才 canvas 抓取
  if (img && await waitImageDecoded(img)) {
    candidates.push(canvasImageToJpegBase64(img, img.naturalWidth, img.naturalHeight));
  }

  // 3) 媒体区内 canvas 预览
  const canvasRoot = mediaRoot || bubble;
  const canvasCandidates = Array.from(canvasRoot.querySelectorAll("canvas")) as HTMLCanvasElement[];
  for (const canvasEl of canvasCandidates) {
    if (Math.max(canvasEl.width, canvasEl.height) < 48) continue;
    candidates.push(canvasImageToJpegBase64(canvasEl, canvasEl.width, canvasEl.height));
  }

  return pickBest(candidates);
}

function mediaCaptureRectForBubble(bubble: HTMLElement): { x: number; y: number; width: number; height: number } | null {
  const el = (bubble.querySelector(
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]'
  ) as HTMLElement | null) || bubble;
  const r = el.getBoundingClientRect();
  if (!(r.width >= 40 && r.height >= 24)) return null;
  return {
    x: Math.max(0, Math.floor(r.x)),
    y: Math.max(0, Math.floor(r.y)),
    width: Math.floor(r.width),
    height: Math.floor(r.height)
  };
}

/** 截图前隐藏本扩展控件，避免把按钮/译文面板截进去；并滚入可视区 */
function prepareMediaImageCapture(bubble: HTMLElement): { x: number; y: number; width: number; height: number } | null {
  bubble.querySelectorAll(
    "[data-hx-media-translate-button], [data-hx-media-translation-panel], [data-hx-translation-controls], [data-hx-translation-text], [data-hx-translation-root], [data-hx-media-image-hint]"
  ).forEach((el) => {
    const node = el as HTMLElement;
    node.setAttribute("data-hx-capture-hide", "1");
    node.style.setProperty("visibility", "hidden", "important");
  });
  document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((el) => {
    const node = el as HTMLElement;
    node.setAttribute("data-hx-capture-hide", "1");
    node.style.setProperty("visibility", "hidden", "important");
  });

  // 大图模式：截大图区域，绝不用气泡缩略 rect
  if (bubble.getAttribute("data-hx-media-prefer-viewer") === "1") {
    const viewer = findOpenMediaViewer();
    const mediaEl = viewer?.img || viewer?.canvas || null;
    if (mediaEl) {
      try {
        mediaEl.scrollIntoView({ block: "center", inline: "nearest" });
      } catch { /* ignore */ }
      const r = mediaEl.getBoundingClientRect();
      if (r.width >= 40 && r.height >= 24) {
        return {
          x: Math.max(0, Math.floor(r.x)),
          y: Math.max(0, Math.floor(r.y)),
          width: Math.floor(r.width),
          height: Math.floor(r.height)
        };
      }
    }
    return null;
  }

  const media = (bubble.querySelector(
    '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]'
  ) as HTMLElement | null) || bubble;
  try {
    media.scrollIntoView({ block: "center", inline: "nearest" });
  } catch {
    /* ignore */
  }
  return mediaCaptureRectForBubble(bubble);
}

function restoreMediaImageCapture(bubble: HTMLElement): void {
  bubble.querySelectorAll("[data-hx-capture-hide]").forEach((el) => {
    const node = el as HTMLElement;
    node.removeAttribute("data-hx-capture-hide");
    node.style.removeProperty("visibility");
  });
  document.querySelectorAll("[data-hx-capture-hide]").forEach((el) => {
    const node = el as HTMLElement;
    node.removeAttribute("data-hx-capture-hide");
    node.style.removeProperty("visibility");
  });
}

async function extractAudioPayload(bubble: HTMLElement): Promise<{ base64: string; mime: string; bytes: number } | null> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const pushUnique = (list: string[], url: string) => {
    const u = String(url || "").trim();
    if (!u || list.includes(u)) return;
    list.push(u);
  };
  const sniffMimeFromBytes = (buf: ArrayBuffer | Uint8Array): string | null => {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 12) return null;
    if (u8[0] === 0x4f && u8[1] === 0x67 && u8[2] === 0x67 && u8[3] === 0x53) return "audio/ogg";
    if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46) return "audio/wav";
    if ((u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) || (u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0)) return "audio/mpeg";
    if (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) return "audio/webm";
    if (u8[4] === 0x66 && u8[5] === 0x74 && u8[6] === 0x79 && u8[7] === 0x70) return "audio/mp4";
    return null;
  };
  const finalizeAudio = (got: { base64: string; mime: string; bytes: number } | null) => {
    if (!got || got.bytes < 64) return null;
    try {
      const bin = atob(got.base64.slice(0, 160));
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const sniffed = sniffMimeFromBytes(u8);
      if (sniffed) got.mime = sniffed;
    } catch { /* ignore */ }
    if (!got.mime.startsWith("audio/") && got.mime !== "application/ogg") {
      got.mime = "audio/ogg";
    }
    if (got.mime === "application/ogg") got.mime = "audio/ogg";
    return got;
  };
  const normalizeAudioMime = (mime: string, url: string) => {
    if (mime.startsWith("audio/") || mime.includes("ogg") || mime.includes("mpeg") || mime.includes("opus")) {
      return mime.split(";")[0].trim() || "audio/ogg";
    }
    return url.includes(".mp3") ? "audio/mpeg" : "audio/ogg";
  };
  const collectDomAudioUrls = (root: Element): string[] => {
    const candidates: string[] = [];
    root.querySelectorAll("audio, source").forEach((el) => {
      const media = el as HTMLMediaElement & HTMLSourceElement;
      pushUnique(candidates, media.currentSrc || media.src || el.getAttribute("src") || "");
    });
    root.querySelectorAll("a[href^='blob:'], a[href*='.ogg'], a[href*='.opus'], a[href*='.mp3']").forEach((el) => {
      pushUnique(candidates, (el as HTMLAnchorElement).href || "");
    });
    root.querySelectorAll("[data-url], [data-src], [data-blob-url]").forEach((el) => {
      pushUnique(candidates, el.getAttribute("data-url") || el.getAttribute("data-src") || el.getAttribute("data-blob-url") || "");
    });
    return candidates;
  };
  const collectPageAudioUrls = (): string[] => {
    const candidates: string[] = [];
    document.querySelectorAll("audio, source").forEach((el) => {
      const media = el as HTMLMediaElement & HTMLSourceElement;
      pushUnique(candidates, media.currentSrc || media.src || el.getAttribute("src") || "");
    });
    return candidates.filter((u) => u.startsWith("blob:") || /\.(ogg|opus|mp3|m4a)(\?|$)/i.test(u));
  };
  const tryFetchCandidates = async (candidates: string[]) => {
    for (const url of candidates) {
      const got = await fetchUrlAsBase64(url);
      if (!got) continue;
      got.mime = normalizeAudioMime(got.mime, url);
      const finalized = finalizeAudio(got);
      if (finalized) return finalized;
    }
    return null;
  };
  const readBlobLike = async (blob: unknown, fallbackMime: string) => {
    if (!blob) return null;
    try {
      if (typeof (blob as Blob).arrayBuffer === "function") {
        const buf = await (blob as Blob).arrayBuffer();
        if (buf.byteLength > 0) {
          const mime = ((blob as Blob).type || fallbackMime).split(";")[0].trim() || "audio/ogg";
          return { base64: arrayBufferToBase64(buf), mime, bytes: buf.byteLength };
        }
      }
    } catch { /* ignore */ }
    try {
      if (typeof (blob as { url?: () => string }).url === "function") {
        const u = (blob as { url: () => string }).url();
        const got = u ? await fetchUrlAsBase64(u) : null;
        if (got) {
          got.mime = normalizeAudioMime(got.mime || fallbackMime, u);
          return got;
        }
      }
    } catch { /* ignore */ }
    return null;
  };
  const extractFromStoreMessage = async (msg: Record<string, unknown>) => {
    const md = (msg.mediaData || msg.__x_mediaData || {}) as Record<string, unknown>;
    const mime = String(md.mimetype || msg.mimetype || "audio/ogg; codecs=opus");

    // 触发 WA 侧拉媒体（若有）
    try {
      if (typeof md.download === "function") {
        await (md.download as () => Promise<unknown>)();
      } else if (typeof (msg as { downloadMedia?: () => Promise<unknown> }).downloadMedia === "function") {
        await (msg as { downloadMedia: () => Promise<unknown> }).downloadMedia();
      }
    } catch { /* ignore */ }

    const renderable = String(md.renderableUrl || msg.renderableUrl || "");
    if (renderable) {
      const got = await fetchUrlAsBase64(renderable);
      if (got) {
        got.mime = normalizeAudioMime(got.mime, renderable);
        return got;
      }
    }
    const fromBlob = await readBlobLike(md.mediaBlob || msg.mediaBlob, mime);
    if (fromBlob) return fromBlob;

    const w = window as Window & {
      Store?: { DownloadManager?: Record<string, unknown> };
      require?: (name: string) => unknown;
    };
    try {
      const downloadMedia = msg.downloadMedia;
      if (typeof downloadMedia === "function") {
        const decrypted = await (downloadMedia as (opts?: Record<string, unknown>) => Promise<unknown>).call(msg, {
          downloadEvenIfExpensive: true,
          rmrReason: 1
        });
        const fromDl = await readBlobLike(decrypted, mime);
        if (fromDl) return fromDl;
        if (decrypted instanceof ArrayBuffer && decrypted.byteLength > 0) {
          return { base64: arrayBufferToBase64(decrypted), mime: mime.split(";")[0] || "audio/ogg", bytes: decrypted.byteLength };
        }
      }
    } catch { /* ignore */ }

    let DM = w.Store?.DownloadManager;
    if (!DM && typeof w.require === "function") {
      try { DM = w.require("WAWebDownloadManager") as Record<string, unknown>; } catch { /* ignore */ }
    }
    const download = DM && (DM.downloadAndMaybeDecrypt || DM.downloadAndDecrypt);
    if (typeof download === "function" && (msg.mediaKey || md.mediaKey || msg.directPath || md.directPath)) {
      const decrypted = await (download as (this: unknown, opts: Record<string, unknown>) => Promise<unknown>).call(DM, {
        directPath: msg.directPath || md.directPath,
        encFilehash: msg.encFilehash || md.encFilehash,
        filehash: msg.filehash || md.filehash,
        mediaKey: msg.mediaKey || md.mediaKey,
        mediaKeyTimestamp: msg.mediaKeyTimestamp || md.mediaKeyTimestamp,
        mimetype: mime,
        type: msg.type || md.type || "ptt"
      });
      if (decrypted instanceof ArrayBuffer && decrypted.byteLength > 0) {
        return { base64: arrayBufferToBase64(decrypted), mime: mime.split(";")[0] || "audio/ogg", bytes: decrypted.byteLength };
      }
      const fromDec = await readBlobLike(decrypted, mime);
      if (fromDec) return fromDec;
    }
    return null;
  };
  const findStoreMessage = (id: string): Record<string, unknown> | null => {
    if (!id) return null;
    const w = window as Window & {
      Store?: { Msg?: { get?: (key: unknown) => unknown; models?: unknown[]; _models?: unknown[]; find?: (key: unknown) => unknown } };
      require?: (name: string) => unknown;
    };
    const getMsgCollection = () => {
      if (w.Store?.Msg) return w.Store.Msg;
      try {
        if (typeof w.require === "function") {
          const cols = w.require("WAWebCollections") as { Msg?: NonNullable<typeof w.Store>["Msg"] };
          if (cols?.Msg) return cols.Msg;
        }
      } catch { /* ignore */ }
      return null;
    };
    const serialized = (value: unknown): string => {
      if (!value) return "";
      if (typeof value === "string") return value;
      if (typeof value === "object") {
        const o = value as { _serialized?: string; id?: unknown };
        if (typeof o._serialized === "string") return o._serialized;
        if (o.id != null && o.id !== value) return serialized(o.id);
      }
      return String(value);
    };
    const Msg = getMsgCollection();
    if (!Msg) return null;
    const tryGet = (key: unknown) => {
      if (key == null) return null;
      try {
        if (typeof Msg.get === "function") {
          const hit = Msg.get(key) as Record<string, unknown> | undefined;
          if (hit) return hit;
        }
      } catch { /* ignore */ }
      try {
        if (typeof Msg.find === "function") {
          const hit = Msg.find(key) as Record<string, unknown> | undefined;
          if (hit) return hit;
        }
      } catch { /* ignore */ }
      return null;
    };
    let hit = tryGet(id);
    if (hit) return hit;
    try {
      if (typeof w.require === "function") {
        const MsgKeyMod = w.require("WAWebMsgKey") as unknown;
        if (typeof (MsgKeyMod as { fromString?: (s: string) => unknown }).fromString === "function") {
          hit = tryGet((MsgKeyMod as { fromString: (s: string) => unknown }).fromString(id));
          if (hit) return hit;
        }
        // data-id: true_<jid>_<msgid>（jid 可能含 @）
        const m = id.match(/^(true|false)_(.+)_([^_]+)$/);
        if (m && typeof MsgKeyMod === "function") {
          let remote: unknown = m[2];
          try {
            const WidFactory = w.require("WAWebWidFactory") as { createWid?: (s: string) => unknown };
            if (typeof WidFactory?.createWid === "function") remote = WidFactory.createWid(m[2]);
          } catch { /* ignore */ }
          const key = new (MsgKeyMod as new (opts: Record<string, unknown>) => unknown)({
            fromMe: m[1] === "true",
            remote,
            id: m[3]
          });
          hit = tryGet(key);
          if (hit) return hit;
        }
      }
    } catch { /* ignore */ }
    const models = (Msg._models || Msg.models || []) as Array<Record<string, unknown>>;
    const tail = id.includes("_") ? id.slice(id.lastIndexOf("_") + 1) : id;
    for (const msg of models) {
      const sid = serialized(msg.id) || serialized(msg.__x_id);
      if (!sid) continue;
      if (sid === id || sid.endsWith("_" + tail) || id.endsWith(sid) || sid.endsWith(tail)) return msg;
      const inner = msg.id && typeof msg.id === "object" ? String((msg.id as { id?: string }).id || "") : "";
      if (inner && (inner === tail || id.endsWith("_" + inner))) return msg;
      const type = String(msg.type || msg.__x_type || "").toLowerCase();
      // 最后兜底：当前聊天里同 id 尾部的 ptt/audio
      if ((type === "ptt" || type === "audio") && inner === tail) return msg;
    }
    return null;
  };

  // 1) 已有 DOM audio/blob
  const first = finalizeAudio(await tryFetchCandidates(collectDomAudioUrls(bubble)));
  if (first) return first;

  // 2) WA Store / DownloadManager（语音气泡常无 <audio src>，必须走内部解密）
  try {
    const messageId = bubble.getAttribute("data-id") || "";
    const msg = findStoreMessage(messageId);
    if (msg) {
      const fromStore = finalizeAudio(await extractFromStoreMessage(msg));
      if (fromStore) return fromStore;
    }
  } catch {
    /* Store 未就绪时忽略 */
  }

  // 3) 点击播放前挂钩：保留 Blob 本体（勿只记 URL，WA 常立刻 revoke）
  const hookedUrls: string[] = [];
  const hookedBlobs: Blob[] = [];
  const rememberUrl = (url: string) => {
    const u = String(url || "").trim();
    if (u) pushUnique(hookedUrls, u);
  };
  const rememberBlob = (obj: unknown) => {
    if (obj instanceof Blob && obj.size > 0) hookedBlobs.push(obj);
  };
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  const mediaProto = HTMLMediaElement.prototype as HTMLMediaElement & {
    play: (...args: unknown[]) => Promise<void>;
  };
  const origPlay = mediaProto.play;
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
  const srcObjectDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "srcObject");
  let hooksInstalled = false;
  try {
    URL.createObjectURL = ((obj: Blob | MediaSource) => {
      const u = origCreateObjectURL(obj);
      try {
        rememberUrl(u);
        // WA 语音 blob 常为 application/octet-stream / 空 type，不能按 audio/* 过滤
        if (obj instanceof Blob) rememberBlob(obj);
      } catch { /* ignore */ }
      return u;
    }) as typeof URL.createObjectURL;
    // 抽取窗口内禁止 revoke，避免 fetch(blob) 竞态失败
    URL.revokeObjectURL = ((url: string) => {
      rememberUrl(url);
      /* defer revoke */
    }) as typeof URL.revokeObjectURL;
    mediaProto.play = function (this: HTMLMediaElement, ...args: unknown[]) {
      try {
        rememberUrl(this.currentSrc || this.src || "");
        const so = this.srcObject;
        if (so && typeof (so as Blob).arrayBuffer === "function") rememberBlob(so);
      } catch { /* ignore */ }
      return origPlay.apply(this, args as []);
    };
    if (srcDesc?.set && srcDesc.get) {
      Object.defineProperty(HTMLMediaElement.prototype, "src", {
        configurable: true,
        enumerable: srcDesc.enumerable,
        get(this: HTMLMediaElement) {
          return srcDesc.get!.call(this);
        },
        set(this: HTMLMediaElement, value: string) {
          rememberUrl(String(value || ""));
          return srcDesc.set!.call(this, value);
        }
      });
    }
    if (srcObjectDesc?.set && srcObjectDesc.get) {
      Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
        configurable: true,
        enumerable: srcObjectDesc.enumerable,
        get(this: HTMLMediaElement) {
          return srcObjectDesc.get!.call(this);
        },
        set(this: HTMLMediaElement, value: MediaProvider | null) {
          try {
            if (value && typeof (value as Blob).arrayBuffer === "function") rememberBlob(value);
          } catch { /* ignore */ }
          return srcObjectDesc.set!.call(this, value);
        }
      });
    }
    hooksInstalled = true;
  } catch { /* ignore */ }

  const restoreHooks = () => {
    if (!hooksInstalled) return;
    try { URL.createObjectURL = origCreateObjectURL; } catch { /* ignore */ }
    try { URL.revokeObjectURL = origRevokeObjectURL; } catch { /* ignore */ }
    try { mediaProto.play = origPlay; } catch { /* ignore */ }
    try {
      if (srcDesc) Object.defineProperty(HTMLMediaElement.prototype, "src", srcDesc);
      if (srcObjectDesc) Object.defineProperty(HTMLMediaElement.prototype, "srcObject", srcObjectDesc);
    } catch { /* ignore */ }
  };

  const readHookedBlobs = async () => {
    const score = (blob: Blob) => {
      const t = String(blob.type || "").toLowerCase();
      if (t.startsWith("audio/") || t.includes("ogg") || t.includes("opus") || t.includes("mpeg")) return 4;
      if (!t || t === "application/octet-stream" || t === "application/ogg") return 3;
      if (t.startsWith("image/") || t.startsWith("video/") || t.startsWith("text/")) return 0;
      return 1;
    };
    const sorted = hookedBlobs.slice().sort((a, b) => score(b) - score(a) || b.size - a.size);
    for (const blob of sorted) {
      if (blob.size < 64 || score(blob) === 0) continue;
      const got = await readBlobLike(blob, blob.type || "audio/ogg");
      if (got && got.bytes >= 64) {
        if (!got.mime.startsWith("audio/") && !got.mime.includes("ogg")) {
          got.mime = "audio/ogg";
        }
        return got;
      }
    }
    return null;
  };
  const collectPlayingAudioUrls = (): string[] => {
    const candidates: string[] = [];
    document.querySelectorAll("audio").forEach((a) => {
      pushUnique(candidates, a.currentSrc || a.src || "");
    });
    return candidates.filter(Boolean);
  };

  const player = bubble.querySelector('[data-testid="audio-player"], [data-testid="ptt"], audio') as HTMLElement | null;
  const playBtn = (
    bubble.querySelector(
      '[data-icon="audio-play"], [data-testid="audio-play"], [data-icon="ptt-out-blue"], [data-icon="ptt-in-blue"], button[aria-label*="Play"], button[aria-label*="播放"], [role="button"][aria-label*="Voice"], [role="button"][aria-label*="语音"]'
    ) || player?.querySelector("button, [role='button'], [data-icon]") || player
  ) as HTMLElement | null;
  if (playBtn) {
    try { playBtn.click(); } catch { /* ignore */ }
  }

  const deadline = Date.now() + 9000;
  try {
    let clickedAgain = false;
    while (Date.now() < deadline) {
      await sleep(200);
      const fromBlob = finalizeAudio(await readHookedBlobs());
      if (fromBlob) return fromBlob;
      const fromHook = await tryFetchCandidates(hookedUrls.slice());
      if (fromHook) return fromHook;
      const fromDom = await tryFetchCandidates([
        ...collectDomAudioUrls(bubble),
        ...collectPageAudioUrls(),
        ...collectPlayingAudioUrls()
      ]);
      if (fromDom) return fromDom;
      try {
        const messageId = bubble.getAttribute("data-id") || "";
        const msg = findStoreMessage(messageId);
        if (msg) {
          const again = finalizeAudio(await extractFromStoreMessage(msg));
          if (again) return again;
        }
      } catch { /* ignore */ }
      // 约 1.5s 仍无数据：再点一次播放（部分气泡首次点击只展开控件）
      if (!clickedAgain && Date.now() > deadline - 7500) {
        clickedAgain = true;
        try { playBtn?.click(); } catch { /* ignore */ }
      }
    }
    const lateBlob = finalizeAudio(await readHookedBlobs());
    if (lateBlob) return lateBlob;
    return tryFetchCandidates([...hookedUrls, ...collectPlayingAudioUrls(), ...collectPageAudioUrls()]);
  } finally {
    restoreHooks();
  }
}

export interface MediaTranslationApplyPayload {
  message_id: string;
  kind: "image" | "audio";
  ok: boolean;
  recognized_text?: string;
  translated_text?: string;
  skipped_same_language?: boolean;
  error_safe_message?: string;
  error_code?: string;
  /** 流式中间态：不弹「识别翻译完成」toast */
  quiet?: boolean;
}

type HxMediaResultsWindow = Window & {
  __hxMediaResults?: Record<string, MediaTranslationApplyPayload>;
  /** 被「清除结果 / 重新识别」标记忽略的 message_id → epoch */
  __hxMediaIgnoreEpoch?: Record<string, number>;
};

function mediaMessageIdKeys(messageId: string): string[] {
  const id = String(messageId || "").trim();
  if (!id) return [];
  const keys = [id];
  // 仅用足够长的尾段做辅助索引，避免短后缀碰撞（如 MSG1/MSG2 被当成不同消息却共享误匹配）
  const tail = id.includes("_") ? id.slice(id.lastIndexOf("_") + 1) : "";
  if (tail && tail.length >= 10 && tail !== id) keys.push(tail);
  return keys;
}

/** 严格匹配：优先精确相等；模糊只允许「完整 id 以 _尾段 结尾」且尾段足够长。禁止 endsWith 整串互包含。 */
function bubbleMatchesMessageId(bubbleId: string, messageId: string): boolean {
  const id = String(bubbleId || "").trim();
  const mid = String(messageId || "").trim();
  if (!id || !mid) return false;
  if (id === mid) return true;
  const idKeys = mediaMessageIdKeys(id);
  const midKeys = mediaMessageIdKeys(mid);
  for (const k of midKeys) {
    if (k === id) return true;
    if (k.length >= 10 && (idKeys.includes(k) || id.endsWith("_" + k))) return true;
  }
  for (const k of idKeys) {
    if (k === mid) return true;
    if (k.length >= 10 && mid.endsWith("_" + k)) return true;
  }
  return false;
}

function findBubbleByMessageId(main: Element, messageId: string): HTMLElement | undefined {
  const mid = String(messageId || "").trim();
  if (!mid) return undefined;
  const nodes = Array.from(main.querySelectorAll('[data-testid="msg-container"]')) as HTMLElement[];
  const rowId = (n: HTMLElement) =>
    n.getAttribute("data-id")
    || n.parentElement?.getAttribute("data-id")
    || n.closest("[data-id]")?.getAttribute("data-id")
    || "";

  // 0) 进行中的 open-job（点开大图时绑定的气泡，最优先）
  const openJob = document.documentElement.getAttribute("data-hx-open-image-job") || "";
  if (openJob) {
    const byJob = nodes.find((n) => n.getAttribute("data-hx-media-open-job") === openJob);
    if (byJob) return byJob;
  }

  // 1) 精确 awaiting：当前进行中的请求目标（避免命中已完成气泡的残留 msg-id）
  const byAwaitingExact = nodes.find((n) => n.getAttribute("data-hx-media-awaiting-id") === mid);
  if (byAwaitingExact) return byAwaitingExact;

  // 2) 精确 data-id（含父级 message-out 上的 data-id）
  const byDataIdExact = nodes.find((n) => rowId(n) === mid);
  if (byDataIdExact) return byDataIdExact;

  // 3) 精确 msg-id：优先 pending，其次非 done
  const byMsgExact = nodes.filter((n) => n.getAttribute("data-hx-media-msg-id") === mid);
  const pendingExact = byMsgExact.find((n) => n.getAttribute("data-hx-media-translation-state") === "pending");
  if (pendingExact) return pendingExact;
  const notDoneExact = byMsgExact.find((n) => n.getAttribute("data-hx-media-translation-state") !== "done");
  if (notDoneExact) return notDoneExact;
  if (byMsgExact.length === 1) return byMsgExact[0];

  // 4) 仅「正在请求 / 待处理」的图片气泡才可模糊接管；禁用任意 data-id 模糊（防串台到下一条）
  const fuzzyCandidates = nodes.filter((n) => {
    if (mediaKindForBubble(n) !== "image") return false;
    const state = n.getAttribute("data-hx-media-translation-state");
    if (state === "done") return false;
    const awaiting = n.getAttribute("data-hx-media-awaiting-id") || "";
    const msgStamp = n.getAttribute("data-hx-media-msg-id") || "";
    if (awaiting && bubbleMatchesMessageId(awaiting, mid)) return true;
    if (state === "pending" && msgStamp && bubbleMatchesMessageId(msgStamp, mid)) return true;
    return false;
  });
  if (fuzzyCandidates.length === 1) return fuzzyCandidates[0];
  const awaitingFuzzy = fuzzyCandidates.find((n) => {
    const awaiting = n.getAttribute("data-hx-media-awaiting-id") || "";
    return awaiting && bubbleMatchesMessageId(awaiting, mid);
  });
  return awaitingFuzzy;
}

function stashMediaResult(result: MediaTranslationApplyPayload): void {
  const w = window as HxMediaResultsWindow;
  if (!w.__hxMediaResults) w.__hxMediaResults = {};
  // 只按完整 message_id 暂存，避免短尾缀键把结果串到其它气泡
  const id = String(result.message_id || "").trim();
  if (!id) return;
  w.__hxMediaResults[id] = result;
}

function clearStashedMediaResult(messageId: string): void {
  const w = window as HxMediaResultsWindow;
  const map = w.__hxMediaResults;
  if (!map) return;
  const id = String(messageId || "").trim();
  if (!id) return;
  delete map[id];
  for (const key of Object.keys(map)) {
    if (bubbleMatchesMessageId(id, key) || bubbleMatchesMessageId(id, map[key]!.message_id)) {
      delete map[key];
    }
  }
}

/** 忽略迟到的 apply（清除结果 / 重新识别后旧任务仍可能返回）。 */
function markMediaResultIgnored(messageId: string): void {
  const w = window as HxMediaResultsWindow;
  if (!w.__hxMediaIgnoreEpoch) w.__hxMediaIgnoreEpoch = {};
  const id = String(messageId || "").trim();
  if (!id) return;
  w.__hxMediaIgnoreEpoch[id] = (w.__hxMediaIgnoreEpoch[id] || 0) + 1;
  clearStashedMediaResult(id);
}

function clearMediaResultIgnored(messageId: string): void {
  const w = window as HxMediaResultsWindow;
  const id = String(messageId || "").trim();
  if (!id || !w.__hxMediaIgnoreEpoch) return;
  delete w.__hxMediaIgnoreEpoch[id];
}

function isMediaResultIgnored(messageId: string): boolean {
  const w = window as HxMediaResultsWindow;
  const id = String(messageId || "").trim();
  return Boolean(id && w.__hxMediaIgnoreEpoch?.[id]);
}

function requestMediaCancel(bubble: HTMLElement, kind: "image" | "audio", messageId: string): void {
  const msgId = String(messageId || "").trim();
  if (msgId) {
    bubble.setAttribute("data-hx-media-msg-id", msgId);
    markMediaResultIgnored(msgId);
  }
  bubble.setAttribute("data-hx-media-cancel-requested", kind);
  bubble.removeAttribute("data-hx-media-translation-requested");
  bubble.removeAttribute("data-hx-media-awaiting-id");
  bubble.removeAttribute("data-hx-media-prefer-viewer");
  bubble.removeAttribute("data-hx-media-translation-state");
  bubble.querySelectorAll("[data-hx-media-translation-panel]").forEach((n) => n.remove());
  resetMediaButtonDriver(bubble, kind);
}

function takeStashedMediaResult(bubble: HTMLElement): MediaTranslationApplyPayload | null {
  const w = window as HxMediaResultsWindow;
  const map = w.__hxMediaResults;
  if (!map) return null;
  const candidates = [
    bubble.getAttribute("data-hx-media-awaiting-id") || "",
    bubble.getAttribute("data-hx-media-msg-id") || "",
    bubble.getAttribute("data-id") || ""
  ].filter(Boolean);
  for (const cand of candidates) {
    const hitExact = map[cand];
    if (hitExact) {
      delete map[cand];
      return hitExact;
    }
  }
  for (const cand of candidates) {
    for (const [key, hit] of Object.entries(map)) {
      if (!bubbleMatchesMessageId(cand, key) && !bubbleMatchesMessageId(cand, hit.message_id)) continue;
      delete map[key];
      return hit;
    }
  }
  return null;
}

function mountMediaTranslationResult(bubble: HTMLElement, result: MediaTranslationApplyPayload): boolean {
  bubble.removeAttribute("data-hx-media-translation-requested");
  bubble.removeAttribute("data-hx-media-awaiting-id");
  bubble.removeAttribute("data-hx-media-prefer-viewer");
  bubble.querySelectorAll("[data-hx-media-translation-panel]").forEach((n) => n.remove());
  // 紧贴原图下方挂载；若该气泡并非图片消息，放弃挂载（防串台）
  if (result.kind === "image" && mediaKindForBubble(bubble) !== "image") {
    return false;
  }
  const mount = ensureMediaResultSlot(bubble);
  // 提示与结果同槽：先清 hint 再挂 panel，避免重复堆叠
  mount.querySelectorAll("[data-hx-media-image-hint]").forEach((n) => n.remove());
  const theme = hxThemePalette(bubble);
  const panel = document.createElement("div");
  panel.setAttribute("data-hx-media-translation-panel", result.kind);
  panel.style.display = "block";
  panel.style.marginTop = "4px";
  panel.style.padding = "8px 10px";
  panel.style.borderRadius = "8px";
  panel.style.background = theme.panelBg;
  panel.style.border = "1px solid " + theme.panelBorder;
  panel.style.font = "13px/1.45 system-ui, -apple-system, sans-serif";
  panel.style.maxWidth = "100%";
  panel.style.boxSizing = "border-box";
  panel.style.color = theme.body;

  try {
    bubble.scrollIntoView({ block: "nearest", inline: "nearest" });
  } catch { /* ignore */ }

  const btn = bubble.querySelector("[data-hx-media-translate-button]") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = false;
    btn.textContent = result.kind === "image" ? "点击翻译图片" : "点击翻译语音";
  }
  if (result.kind === "image") resetViewerTranslateButton();

  if (!result.ok) {
    const fail = document.createElement("div");
    fail.setAttribute("data-hx-translation-failure", "");
    fail.style.color = theme.warning;
    fail.textContent = `${result.error_safe_message || "识别/翻译失败"} · ${result.error_code || "ERROR"}`;
    panel.appendChild(fail);
    bubble.setAttribute("data-hx-media-translation-state", "failed");
    mount.appendChild(panel);
    showCopyToast(result.error_safe_message || "识别/翻译失败", 3200, "danger");
    return true;
  }

  const labelRec = document.createElement("div");
  labelRec.style.color = theme.muted;
  labelRec.style.fontSize = "12px";
  labelRec.style.marginBottom = "4px";
  labelRec.textContent = result.kind === "image" ? "识别文本（OCR）" : "识别文本（语音转写）";
  panel.appendChild(labelRec);

  const rec = document.createElement("div");
  rec.setAttribute("data-hx-media-recognized", "");
  rec.style.whiteSpace = "pre-wrap";
  rec.style.overflowWrap = "anywhere";
  rec.style.color = theme.body;
  rec.style.marginBottom = "8px";
  rec.textContent = result.recognized_text || "—";
  panel.appendChild(rec);

  const labelTr = document.createElement("div");
  labelTr.style.color = theme.muted;
  labelTr.style.fontSize = "12px";
  labelTr.style.marginBottom = "4px";
  labelTr.textContent = result.skipped_same_language ? "译文（已是目标语言）" : "译文";
  panel.appendChild(labelTr);

  const tr = document.createElement("div");
  tr.setAttribute("data-hx-translated", "");
  tr.style.whiteSpace = "pre-wrap";
  tr.style.overflowWrap = "anywhere";
  tr.style.color = theme.translated;
  tr.textContent = result.translated_text || result.recognized_text || "—";
  panel.appendChild(tr);

  const controls = document.createElement("div");
  styleTranslationControlsRow(controls);
  controls.style.gap = "8px";
  controls.style.marginTop = "8px";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "重新识别翻译";
  styleTranslationActionButton(retry, bubble);
  retry.addEventListener("click", () => {
    const msgId = bubble.getAttribute("data-id") || result.message_id;
    // 忽略旧任务迟到结果；新任务由 ClientShell beginMediaJob 自动掐断同气泡旧请求
    if (msgId) {
      markMediaResultIgnored(msgId);
      bubble.setAttribute("data-hx-media-msg-id", msgId);
      bubble.setAttribute("data-hx-media-awaiting-id", msgId);
      document.documentElement.setAttribute("data-hx-open-image-msg-id", msgId);
    }
    if (result.kind === "image") {
      bubble.setAttribute("data-hx-media-prefer-viewer", "1");
      if (!findOpenMediaViewer()) {
        showCopyToast("请先点开大图，再点重新识别", 2800, "danger");
        return;
      }
    }
    bubble.setAttribute("data-hx-media-translation-requested", result.kind);
    panel.remove();
  });
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "复制译文";
  styleTranslationActionButton(copy, bubble);
  copy.addEventListener("click", () => {
    const text = tr.textContent || "";
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    showCopyToast("已复制译文", 1000);
  });
  const restore = document.createElement("button");
  restore.type = "button";
  restore.textContent = "清除结果";
  styleTranslationActionButton(restore, bubble);
  restore.addEventListener("click", () => {
    const msgId = bubble.getAttribute("data-id") || result.message_id;
    requestMediaCancel(bubble, result.kind, msgId);
    showCopyToast("已清除，并中断识别翻译", 1400);
  });
  controls.appendChild(retry);
  controls.appendChild(copy);
  controls.appendChild(restore);
  panel.appendChild(controls);

  bubble.setAttribute("data-hx-media-translation-state", "done");
  mount.appendChild(panel);
  if (!result.quiet) {
    showCopyToast(result.kind === "image" ? "图片识别翻译完成" : "语音识别翻译完成", 1800);
  }
  return true;
}

function tryFlushPendingMediaResult(bubble: HTMLElement): boolean {
  if (bubble.getAttribute("data-hx-media-translation-state") === "done") return false;
  if (bubble.querySelector("[data-hx-media-translation-panel]")) return false;
  const stashed = takeStashedMediaResult(bubble);
  if (!stashed) return false;
  if (isMediaResultIgnored(stashed.message_id)) return false;
  const ownership = [
    bubble.getAttribute("data-hx-media-awaiting-id") || "",
    bubble.getAttribute("data-hx-media-msg-id") || "",
    bubble.getAttribute("data-id") || ""
  ].filter(Boolean);
  const owned = ownership.some((id) => id === stashed.message_id);
  if (!owned) {
    // 误取到其它气泡的暂存：放回，避免串台
    stashMediaResult(stashed);
    return false;
  }
  return mountMediaTranslationResult(bubble, stashed);
}

function applyMediaTranslationDriver(results: MediaTranslationApplyPayload[]) {
  const main = document.querySelector("#main");
  const out = { applied: 0, failed: 0, skipped: 0, stashed: 0 };
  if (!main) {
    // 即便 #main 暂时不可用，也必须复位大图按钮，避免永远卡在「识别翻译中」
    if (results.some((r) => r.kind === "image")) resetViewerTranslateButton();
    return out;
  }
  for (const result of results) {
    const w = window as HxOpenImageWindow;
    const ref = w.__hxOpenImageBubble;
    let bubble: HTMLElement | undefined;

    // 1) 优先点开大图时保存的气泡引用：直接作为回写目标，避免 id 漂移
    if (ref && ref.isConnected && main.contains(ref)) {
      const refIds = [
        ref.getAttribute("data-hx-media-awaiting-id") || "",
        ref.getAttribute("data-hx-media-msg-id") || "",
        ref.getAttribute("data-id") || "",
        resolveBubbleMessageId(ref)
      ].filter(Boolean);
      const match = refIds.some((id) => id === result.message_id || bubbleMatchesMessageId(id, result.message_id));
      if (match) {
        bubble = ref;
      } else if (result.kind === "image") {
        // 引用还在但 id 对不上：宁可暂存，也不要猜到别的气泡
        stashMediaResult(result);
        out.stashed++;
        out.skipped++;
        resetViewerTranslateButton();
        continue;
      }
    }
    // 2) 无引用（音频等）：按 id 查找
    if (!bubble) {
      bubble = findBubbleByMessageId(main, result.message_id);
    }
    if (!bubble) {
      // 历史消息常被虚拟列表回收：先暂存，气泡再次出现时自动挂载
      stashMediaResult(result);
      out.stashed++;
      out.skipped++;
      if (result.kind === "image") resetViewerTranslateButton();
      showCopyToast(
        result.ok
          ? "识别已完成，气泡暂不可见；滚回该消息即可看到译文"
          : (result.error_safe_message || "识别失败，滚回该消息可查看详情"),
        3600,
        result.ok ? "info" : "danger"
      );
      continue;
    }
    if (mountMediaTranslationResult(bubble, result)) {
      if (result.ok) out.applied++;
      else out.failed++;
    } else {
      out.skipped++;
      if (result.kind === "image") resetViewerTranslateButton();
    }
  }
  return out;
}

function resetMediaButtonDriver(bubble: HTMLElement, kind: "image" | "audio") {
  const btn = bubble.querySelector("[data-hx-media-translate-button]") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = false;
    btn.textContent = kind === "image" ? "点击翻译图片" : "点击翻译语音";
  }
  if (kind === "image") resetViewerTranslateButton();
  bubble.removeAttribute("data-hx-media-translation-requested");
  bubble.removeAttribute("data-hx-media-prefer-viewer");
  if (bubble.getAttribute("data-hx-media-translation-state") === "pending") {
    bubble.removeAttribute("data-hx-media-translation-state");
  }
}

function setMediaButtonBusyDriver(messageId: string, kind: "image" | "audio", busy: boolean) {
  const main = document.querySelector("#main");
  const w = window as HxOpenImageWindow;
  let bubble: HTMLElement | undefined =
    (main ? findBubbleByMessageId(main, messageId) : undefined)
    || (w.__hxOpenImageBubble && w.__hxOpenImageBubble.isConnected ? w.__hxOpenImageBubble : undefined);
  // 图片：无论气泡是否仍在 DOM，都必须同步大图页按钮状态（否则会永远卡在「识别翻译中」）
  if (kind === "image") {
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
    if (viewerBtn) {
      viewerBtn.disabled = busy;
      viewerBtn.textContent = busy ? "识别翻译中…" : "翻译图片";
    }
    if (!busy) {
      document.documentElement.removeAttribute("data-hx-media-viewer-pending");
      w.__hxViewerMediaPending = null;
    } else if (messageId) {
      queueViewerMediaPending(messageId);
    }
  }
  if (!bubble) return { ok: !busy || kind === "image" };
  const btn = bubble.querySelector("[data-hx-media-translate-button]") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = busy;
    btn.textContent = busy
      ? (kind === "image" ? "识别翻译中…" : "转写翻译中…")
      : (kind === "image" ? "点击翻译图片" : "点击翻译语音");
  }
  if (busy) {
    bubble.setAttribute("data-hx-media-translation-state", "pending");
    bubble.setAttribute("data-hx-media-awaiting-id", messageId);
    bubble.setAttribute("data-hx-media-msg-id", messageId);
  } else if (bubble.getAttribute("data-hx-media-translation-state") === "pending") {
    bubble.removeAttribute("data-hx-media-translation-state");
  }
  return { ok: true };
}

export const buildCollectTranslationTargetsInjection = (targetLang: string, sourceLang = "auto", limit = 20): string =>
  "(function(){" + buildRedactTextInjectionSource()
  + "var stableHash=" + stableHash.toString()
  + ";var isEmojiOnlyText=" + isEmojiOnlyText.toString()
  + ";var isNonMediaImage=" + isNonMediaImage.toString()
  + ";var findBubbleImageElement=" + findBubbleImageElement.toString()
  + ";var mediaKindForBubble=" + mediaKindForBubble.toString()
  + ";var resolveBubbleMessageId=" + resolveBubbleMessageId.toString()
  + ";var isComposeMediaPreview=" + isComposeMediaPreview.toString()
  + ";var ensureMediaResultSlot=" + ensureMediaResultSlot.toString()
  + ";var resolveOpenImageBubble=" + resolveOpenImageBubble.toString()
  + ";var clearOpenImageStamp=" + clearOpenImageStamp.toString()
  + ";var stampOpenImageBubble=" + stampOpenImageBubble.toString()
  + ";var inferOpenImageBubbleFromViewer=" + inferOpenImageBubbleFromViewer.toString()
  + ";var resetViewerTranslateButton=" + resetViewerTranslateButton.toString()
  + ";var queueViewerMediaPending=" + queueViewerMediaPending.toString()
  + ";var installImageOpenTracker=" + installImageOpenTracker.toString()
  + ";var findOpenMediaViewer=" + findOpenMediaViewer.toString()
  + ";var ensureMediaViewerTranslateUi=" + ensureMediaViewerTranslateUi.toString()
  + ";var showCopyToast=" + showCopyToast.toString()
  + ";var WA_BUBBLE_META_CLEARANCE_PX=" + JSON.stringify(WA_BUBBLE_META_CLEARANCE_PX)
  + ";var parseCssRgb=" + parseCssRgb.toString()
  + ";var relativeLuminance=" + relativeLuminance.toString()
  + ";var isDarkSurface=" + isDarkSurface.toString()
  + ";var hxThemePalette=" + hxThemePalette.toString()
  + ";var isWaNativeReadMoreControl=" + isWaNativeReadMoreControl.toString()
  + ";var findWaNativeReadMoreButton=" + findWaNativeReadMoreButton.toString()
  + ";var expandWaNativeReadMore=" + expandWaNativeReadMore.toString()
  + ";var styleTranslationControlsRow=" + styleTranslationControlsRow.toString()
  + ";var styleTranslationActionButton=" + styleTranslationActionButton.toString()
  + ";var mediaMessageIdKeys=" + mediaMessageIdKeys.toString()
  + ";var bubbleMatchesMessageId=" + bubbleMatchesMessageId.toString()
  + ";var findBubbleByMessageId=" + findBubbleByMessageId.toString()
  + ";var stashMediaResult=" + stashMediaResult.toString()
  + ";var clearStashedMediaResult=" + clearStashedMediaResult.toString()
  + ";var markMediaResultIgnored=" + markMediaResultIgnored.toString()
  + ";var clearMediaResultIgnored=" + clearMediaResultIgnored.toString()
  + ";var isMediaResultIgnored=" + isMediaResultIgnored.toString()
  + ";var resetMediaButtonDriver=" + resetMediaButtonDriver.toString()
  + ";var requestMediaCancel=" + requestMediaCancel.toString()
  + ";var takeStashedMediaResult=" + takeStashedMediaResult.toString()
  + ";var mountMediaTranslationResult=" + mountMediaTranslationResult.toString()
  + ";var tryFlushPendingMediaResult=" + tryFlushPendingMediaResult.toString()
  + ";var ensureMediaTranslationButton=" + ensureMediaTranslationButton.toString()
  + ";return (" + targetDriver.toString() + ")(" + JSON.stringify({ targetLang, sourceLang, limit }) + ",redactText);})()";

export const buildApplyTranslationResultsInjection = (results: TranslationApplyResult[]): string =>
  "(function(){var WA_BUBBLE_META_CLEARANCE_PX=" + JSON.stringify(WA_BUBBLE_META_CLEARANCE_PX)
  + ";var parseCssRgb=" + parseCssRgb.toString()
  + ";var relativeLuminance=" + relativeLuminance.toString()
  + ";var isDarkSurface=" + isDarkSurface.toString()
  + ";var hxThemePalette=" + hxThemePalette.toString()
  + ";var RETRANSLATE_ICON_SVG=" + JSON.stringify(RETRANSLATE_ICON_SVG)
  + ";var styleRetranslateIconButton=" + styleRetranslateIconButton.toString()
  + ";var createRetranslateIconButton=" + createRetranslateIconButton.toString()
  + ";var countHardOriginalLines=" + countHardOriginalLines.toString()
  + ";var shouldCollapseOriginal=" + shouldCollapseOriginal.toString()
  + ";var isWaNativeReadMoreControl=" + isWaNativeReadMoreControl.toString()
  + ";var findWaNativeReadMoreButton=" + findWaNativeReadMoreButton.toString()
  + ";var expandWaNativeReadMore=" + expandWaNativeReadMore.toString()
  + ";var restoreOriginalCollapseDom=" + restoreOriginalCollapseDom.toString()
  + ";var isHxBubbleChromeNode=" + isHxBubbleChromeNode.toString()
  + ";var readWaOriginalTextForCollapse=" + readWaOriginalTextForCollapse.toString()
  + ";var originalExpandLinkColor=" + originalExpandLinkColor.toString()
  + ";var styleOriginalExpandLink=" + styleOriginalExpandLink.toString()
  + ";var createOriginalToggleButton=" + createOriginalToggleButton.toString()
  + ";var insertBeforeTranslationChrome=" + insertBeforeTranslationChrome.toString()
  + ";var ORIGINAL_COLLAPSE_LINE_COUNT=" + ORIGINAL_COLLAPSE_LINE_COUNT
  + ";var measureOriginalCollapseLineHeight=" + measureOriginalCollapseLineHeight.toString()
  + ";var originalExceedsCollapseLineLimit=" + originalExceedsCollapseLineLimit.toString()
  + ";var ensureOriginalCollapseEllipsis=" + ensureOriginalCollapseEllipsis.toString()
  + ";var applyOriginalLineClampStyles=" + applyOriginalLineClampStyles.toString()
  + ";var clearOriginalLineClampStyles=" + clearOriginalLineClampStyles.toString()
  + ";var applyCollapsedOriginalUi=" + applyCollapsedOriginalUi.toString()
  + ";var removeExistingTranslation=" + removeExistingTranslation.toString()
  + ";var sampleWaBubbleTextColor=" + sampleWaBubbleTextColor.toString()
  + ";var waTranslationDividerBorderTop=" + waTranslationDividerBorderTop.toString()
  + ";var appendTranslationDivider=" + appendTranslationDivider.toString()
  + ";var isUserReadingHistory=" + isUserReadingHistory.toString()
  + ";var scrollMainToLatestMessage=" + scrollMainToLatestMessage.toString()
  + ";return (" + applyDriver.toString() + ")(" + JSON.stringify(results) + ");})()";

export const buildConfigureBlockedTermsInjection = (terms: BlockedTermPatternInject[]): string =>
  "(function(){var configureBlockedTermsDriver=" + configureBlockedTermsDriver.toString()
  + ";return configureBlockedTermsDriver(" + JSON.stringify({ terms }) + ");})()";

export const buildRestoreTranslationInjection = (): string =>
  "(function(){var restoreOriginalCollapseDom=" + restoreOriginalCollapseDom.toString() + ";var removeExistingTranslation=" + removeExistingTranslation.toString() + ";return (" + restoreDriver.toString() + ")();})()";

export const buildTranslationDomStatusInjection = (): string =>
  "(" + statusDriver.toString() + ")()";

/** 取出已点击「翻译图片/语音」的气泡媒体（本地 blob → base64） */
export const buildDrainMediaTranslationRequestsInjection = (): string =>
  `(async function(){
    var arrayBufferToBase64=${arrayBufferToBase64.toString()};
    var withTimeout=${withTimeout.toString()};
    var fetchUrlAsBase64=${fetchUrlAsBase64.toString()};
    var isNonMediaImage=${isNonMediaImage.toString()};
    var findBubbleImageElement=${findBubbleImageElement.toString()};
    var canvasImageToJpegBase64=${canvasImageToJpegBase64.toString()};
    var waitImageDecoded=${waitImageDecoded.toString()};
    var isComposeMediaPreview=${isComposeMediaPreview.toString()};
    var findOpenMediaViewer=${findOpenMediaViewer.toString()};
    var extractImageFromOpenViewer=${extractImageFromOpenViewer.toString()};
    var extractImageFromWaStore=${extractImageFromWaStore.toString()};
    var extractImagePayload=${extractImagePayload.toString()};
    var extractAudioPayload=${extractAudioPayload.toString()};
    var mediaCaptureRectForBubble=${mediaCaptureRectForBubble.toString()};
    var resetMediaButtonDriver=${resetMediaButtonDriver.toString()};
    var resetViewerTranslateButton=${resetViewerTranslateButton.toString()};
    var queueViewerMediaPending=${queueViewerMediaPending.toString()};
    var resolveBubbleMessageId=${resolveBubbleMessageId.toString()};
    var mediaKindForBubble=${mediaKindForBubble.toString()};
    var ensureMediaResultSlot=${ensureMediaResultSlot.toString()};
    var resolveOpenImageBubble=${resolveOpenImageBubble.toString()};
    var clearOpenImageStamp=${clearOpenImageStamp.toString()};
    var stampOpenImageBubble=${stampOpenImageBubble.toString()};
    var inferOpenImageBubbleFromViewer=${inferOpenImageBubbleFromViewer.toString()};
    var installImageOpenTracker=${installImageOpenTracker.toString()};
    var findBubbleByMessageId=${findBubbleByMessageId.toString()};
    var mediaMessageIdKeys=${mediaMessageIdKeys.toString()};
    var bubbleMatchesMessageId=${bubbleMatchesMessageId.toString()};
    var showCopyToast=${showCopyToast.toString()};
    var ensureMediaViewerTranslateUi=${ensureMediaViewerTranslateUi.toString()};
    var stableHash=${stableHash.toString()};
    var clearMediaResultIgnored=${clearMediaResultIgnored.toString()};
    try { ensureMediaViewerTranslateUi(); } catch (e) {}
    var main=document.querySelector("#main");
    var out={requests:[],errors:[],capture_fallbacks:[]};
    if(!main){
      resetViewerTranslateButton();
      return out;
    }
    var nodeSet=new Set();
    Array.from(main.querySelectorAll("[data-hx-media-translation-requested]")).forEach(function(n){ nodeSet.add(n); });
    // 大图页排队：气泡被回收时仍可从引用 / document 属性找回
    var wOpen=window;
    var refBubble=wOpen.__hxOpenImageBubble;
    if(refBubble && refBubble.isConnected && refBubble.getAttribute("data-hx-media-translation-requested")==="image"){
      nodeSet.add(refBubble);
    }
    var pendingId=document.documentElement.getAttribute("data-hx-media-viewer-pending")
      || (wOpen.__hxViewerMediaPending && wOpen.__hxViewerMediaPending.message_id)
      || "";
    if(pendingId && nodeSet.size===0){
      var recovered=resolveOpenImageBubble(main, pendingId) || findBubbleByMessageId(main, pendingId);
      if(recovered){
        recovered.setAttribute("data-hx-media-translation-requested","image");
        recovered.setAttribute("data-hx-media-prefer-viewer","1");
        recovered.setAttribute("data-hx-media-awaiting-id", pendingId);
        recovered.setAttribute("data-hx-media-msg-id", pendingId);
        nodeSet.add(recovered);
      } else {
        // 气泡完全不可见：仍用大图截取继续识别，结果暂存待回写
        var viewerOnly=findOpenMediaViewer();
        if(viewerOnly){
          var mediaEl0=viewerOnly.img||viewerOnly.canvas;
          var rect0=null;
          if(mediaEl0){
            var vr0=mediaEl0.getBoundingClientRect();
            if(vr0.width>=40&&vr0.height>=24){
              rect0={x:Math.max(0,Math.floor(vr0.x)),y:Math.max(0,Math.floor(vr0.y)),width:Math.floor(vr0.width),height:Math.floor(vr0.height)};
            }
          }
          var alt0=null;
          try { alt0=await withTimeout(extractImageFromOpenViewer(), 8000, "viewer_extract_timeout"); } catch(e) {}
          if(rect0 || (alt0 && alt0.bytes>=800)){
            out.capture_fallbacks.push({
              message_id:pendingId,
              kind:"image",
              rect:rect0,
              prefer_viewer:true,
              alt_base64: alt0 && alt0.bytes>=800 ? alt0.base64 : null,
              alt_mime: alt0 && alt0.bytes>=800 ? alt0.mime : null,
              alt_bytes: alt0 && alt0.bytes>=800 ? alt0.bytes : 0
            });
            document.documentElement.removeAttribute("data-hx-media-viewer-pending");
            wOpen.__hxViewerMediaPending=null;
            return out;
          }
        }
        resetViewerTranslateButton();
        out.errors.push({message_id:pendingId,kind:"image",error:"viewer_image_not_ready"});
        return out;
      }
    }
    var nodes=Array.from(nodeSet);
    // 图片：抽取（含大图页）+ 屏幕截取，主进程按清晰度择优
    for (var i=0;i<nodes.length;i++){
      var bubble=nodes[i];
      var kind=bubble.getAttribute("data-hx-media-translation-requested");
      var messageId=bubble.getAttribute("data-id")||bubble.getAttribute("data-hx-media-awaiting-id")||bubble.getAttribute("data-hx-media-msg-id")||("hxmedia_drain_"+i+"_"+Date.now().toString(36));
      if(!messageId || messageId.indexOf("hxmedia_")==0){
        var parentId=(bubble.closest("[data-id]")&&bubble.closest("[data-id]").getAttribute("data-id"))||"";
        if(parentId && parentId.indexOf("hxmedia_")!==0) messageId=parentId;
      }
      if(kind!=="image"&&kind!=="audio"){
        resetMediaButtonDriver(bubble,"image");
        out.errors.push({message_id:messageId,kind:String(kind||""),error:"unsupported_kind"});
        continue;
      }
      if(bubble.getAttribute("data-hx-media-translation-state")==="pending") continue;
      try {
        var payload=kind==="image"
          ? await withTimeout(extractImagePayload(bubble), 18000, "media_extract_timeout")
          : await withTimeout(extractAudioPayload(bubble), 20000, "media_extract_timeout");
        if(kind==="image"){
          var preferViewer=bubble.getAttribute("data-hx-media-prefer-viewer")==="1" || !!document.documentElement.getAttribute("data-hx-media-viewer-pending");
          var rect=null;
          var viewer=findOpenMediaViewer();
          if(preferViewer && viewer){
            var mediaEl=viewer.img||viewer.canvas;
            if(mediaEl){
              var vr=mediaEl.getBoundingClientRect();
              if(vr.width>=40&&vr.height>=24){
                rect={x:Math.max(0,Math.floor(vr.x)),y:Math.max(0,Math.floor(vr.y)),width:Math.floor(vr.width),height:Math.floor(vr.height)};
              }
            }
          }
          if(!rect && !preferViewer) rect=mediaCaptureRectForBubble(bubble);
          // 大图/贴纸：800B 起可用；主进程再择优
          var altBase64=null, altMime=null, altBytes=0;
          if(payload&&payload.base64&&payload.bytes>=(preferViewer?800:400)){
            altBase64=payload.base64;
            altMime=payload.mime;
            altBytes=payload.bytes;
          }
          if(altBase64 || rect){
            bubble.setAttribute("data-hx-media-msg-id", messageId);
            bubble.setAttribute("data-hx-media-awaiting-id", messageId);
            bubble.removeAttribute("data-hx-media-translation-requested");
            clearMediaResultIgnored(messageId);
            out.capture_fallbacks.push({
              message_id:messageId,
              kind:"image",
              rect:rect,
              prefer_viewer:preferViewer,
              alt_base64: altBase64,
              alt_mime: altMime,
              alt_bytes: altBytes
            });
            continue;
          }
          resetMediaButtonDriver(bubble,kind);
          out.errors.push({message_id:messageId,kind:kind,error: preferViewer ? "viewer_image_not_ready" : "media_extract_failed"});
          continue;
        }
        if(!payload||!payload.base64){
          resetMediaButtonDriver(bubble,kind);
          out.errors.push({message_id:messageId,kind:kind,error:"media_extract_failed"});
          continue;
        }
        var fp="media_hash_"+stableHash(messageId+":"+kind+":"+payload.bytes);
        out.requests.push({
          message_id:messageId,
          kind:kind,
          mime_type:payload.mime,
          content_base64:payload.base64,
          media_fingerprint_hash:fp,
          message_fingerprint_hash:"msg_hash_"+stableHash(messageId),
          byte_length:payload.bytes
        });
        bubble.setAttribute("data-hx-media-msg-id", messageId);
        bubble.setAttribute("data-hx-media-awaiting-id", messageId);
        bubble.removeAttribute("data-hx-media-translation-requested");
        clearMediaResultIgnored(messageId);
      } catch (e) {
        if(kind==="image"){
          var preferViewer2=bubble.getAttribute("data-hx-media-prefer-viewer")==="1" || !!document.documentElement.getAttribute("data-hx-media-viewer-pending");
          var viewer2=findOpenMediaViewer();
          // 抽取超时：大图模式仍可截屏继续，不要直接失败卡死按钮
          if(preferViewer2 && viewer2){
            var mediaEl2=viewer2.img||viewer2.canvas;
            var rectTimeout=null;
            if(mediaEl2){
              var vr2=mediaEl2.getBoundingClientRect();
              if(vr2.width>=40&&vr2.height>=24){
                rectTimeout={x:Math.max(0,Math.floor(vr2.x)),y:Math.max(0,Math.floor(vr2.y)),width:Math.floor(vr2.width),height:Math.floor(vr2.height)};
              }
            }
            if(rectTimeout){
              bubble.setAttribute("data-hx-media-msg-id", messageId);
              bubble.setAttribute("data-hx-media-awaiting-id", messageId);
              bubble.removeAttribute("data-hx-media-translation-requested");
              out.capture_fallbacks.push({message_id:messageId,kind:"image",rect:rectTimeout,prefer_viewer:true,alt_base64:null,alt_mime:null,alt_bytes:0});
              continue;
            }
            resetMediaButtonDriver(bubble,"image");
            out.errors.push({message_id:messageId,kind:kind,error:"viewer_image_not_ready"});
            continue;
          }
          var rect2=mediaCaptureRectForBubble(bubble);
          if(rect2){
            bubble.setAttribute("data-hx-media-msg-id", messageId);
            bubble.setAttribute("data-hx-media-awaiting-id", messageId);
            bubble.removeAttribute("data-hx-media-translation-requested");
            clearMediaResultIgnored(messageId);
            out.capture_fallbacks.push({message_id:messageId,kind:"image",rect:rect2,prefer_viewer:false,alt_base64:null,alt_mime:null,alt_bytes:0});
            continue;
          }
        }
        resetMediaButtonDriver(bubble, kind === "audio" ? "audio" : "image");
        out.errors.push({
          message_id:messageId,
          kind:kind,
          error: String(e && e.message ? e.message : e).indexOf("timeout") >= 0 ? "media_extract_timeout" : "media_extract_failed"
        });
      }
    }
    return out;
  })()`;

export const buildPrepareMediaImageCaptureInjection = (messageId: string): string =>
  "(function(){var mediaMessageIdKeys=" + mediaMessageIdKeys.toString()
  + ";var bubbleMatchesMessageId=" + bubbleMatchesMessageId.toString()
  + ";var findBubbleByMessageId=" + findBubbleByMessageId.toString()
  + ";var isNonMediaImage=" + isNonMediaImage.toString()
  + ";var isComposeMediaPreview=" + isComposeMediaPreview.toString()
  + ";var findOpenMediaViewer=" + findOpenMediaViewer.toString()
  + ";var mediaCaptureRectForBubble=" + mediaCaptureRectForBubble.toString()
  + ";var prepareMediaImageCapture=" + prepareMediaImageCapture.toString()
  + ";var main=document.querySelector(\"#main\");"
  + "if(!main) return {ok:false};"
  + "var bubble=findBubbleByMessageId(main," + JSON.stringify(messageId) + ");"
  + "if(!bubble) return {ok:false};"
  + "var rect=prepareMediaImageCapture(bubble);"
  + "if(!rect) return {ok:false};"
  + "return {ok:true,rect:rect};})()";

export const buildRestoreMediaImageCaptureInjection = (messageId: string): string =>
  "(function(){var mediaMessageIdKeys=" + mediaMessageIdKeys.toString()
  + ";var bubbleMatchesMessageId=" + bubbleMatchesMessageId.toString()
  + ";var findBubbleByMessageId=" + findBubbleByMessageId.toString()
  + ";var restoreMediaImageCapture=" + restoreMediaImageCapture.toString()
  + ";var main=document.querySelector(\"#main\");"
  + "if(!main) return {ok:false};"
  + "var bubble=findBubbleByMessageId(main," + JSON.stringify(messageId) + ");"
  + "if(!bubble) return {ok:false};"
  + "restoreMediaImageCapture(bubble);"
  + "return {ok:true};})()";

export const buildApplyMediaTranslationInjection = (results: MediaTranslationApplyPayload[]): string =>
  "(function(){var WA_BUBBLE_META_CLEARANCE_PX=" + JSON.stringify(WA_BUBBLE_META_CLEARANCE_PX)
  + ";var parseCssRgb=" + parseCssRgb.toString()
  + ";var relativeLuminance=" + relativeLuminance.toString()
  + ";var isDarkSurface=" + isDarkSurface.toString()
  + ";var hxThemePalette=" + hxThemePalette.toString()
  + ";var styleTranslationControlsRow=" + styleTranslationControlsRow.toString()
  + ";var styleTranslationActionButton=" + styleTranslationActionButton.toString()
  + ";var showCopyToast=" + showCopyToast.toString()
  + ";var isNonMediaImage=" + isNonMediaImage.toString()
  + ";var isComposeMediaPreview=" + isComposeMediaPreview.toString()
  + ";var findBubbleImageElement=" + findBubbleImageElement.toString()
  + ";var mediaKindForBubble=" + mediaKindForBubble.toString()
  + ";var findOpenMediaViewer=" + findOpenMediaViewer.toString()
  + ";var mediaMessageIdKeys=" + mediaMessageIdKeys.toString()
  + ";var bubbleMatchesMessageId=" + bubbleMatchesMessageId.toString()
  + ";var findBubbleByMessageId=" + findBubbleByMessageId.toString()
  + ";var resolveBubbleMessageId=" + resolveBubbleMessageId.toString()
  + ";var resetViewerTranslateButton=" + resetViewerTranslateButton.toString()
  + ";var queueViewerMediaPending=" + queueViewerMediaPending.toString()
  + ";var ensureMediaResultSlot=" + ensureMediaResultSlot.toString()
  + ";var stashMediaResult=" + stashMediaResult.toString()
  + ";var clearStashedMediaResult=" + clearStashedMediaResult.toString()
  + ";var markMediaResultIgnored=" + markMediaResultIgnored.toString()
  + ";var clearMediaResultIgnored=" + clearMediaResultIgnored.toString()
  + ";var isMediaResultIgnored=" + isMediaResultIgnored.toString()
  + ";var resetMediaButtonDriver=" + resetMediaButtonDriver.toString()
  + ";var requestMediaCancel=" + requestMediaCancel.toString()
  + ";var takeStashedMediaResult=" + takeStashedMediaResult.toString()
  + ";var mountMediaTranslationResult=" + mountMediaTranslationResult.toString()
  + ";var tryFlushPendingMediaResult=" + tryFlushPendingMediaResult.toString()
  + ";return (" + applyMediaTranslationDriver.toString() + ")(" + JSON.stringify(results) + ");})()";

/** 轻量：取出「清除结果 / 重新识别」触发的取消标记（可在长任务进行中轮询）。 */
export const buildDrainMediaCancelsInjection = (): string =>
  `(function(){
    var mediaMessageIdKeys=${mediaMessageIdKeys.toString()};
    var bubbleMatchesMessageId=${bubbleMatchesMessageId.toString()};
    var clearStashedMediaResult=${clearStashedMediaResult.toString()};
    var markMediaResultIgnored=${markMediaResultIgnored.toString()};
    var resetMediaButtonDriver=${resetMediaButtonDriver.toString()};
    var main=document.querySelector("#main");
    var out={cancels:[]};
    if(!main) return out;
    var nodes=Array.from(main.querySelectorAll("[data-hx-media-cancel-requested]"));
    for(var i=0;i<nodes.length;i++){
      var bubble=nodes[i];
      var kind=bubble.getAttribute("data-hx-media-cancel-requested");
      if(kind!=="image"&&kind!=="audio") kind="audio";
      var messageId=bubble.getAttribute("data-id")
        ||bubble.getAttribute("data-hx-media-awaiting-id")
        ||bubble.getAttribute("data-hx-media-msg-id")
        ||"";
      if(!messageId){
        var parent=bubble.closest("[data-id]");
        messageId=(parent&&parent.getAttribute("data-id"))||"";
      }
      bubble.removeAttribute("data-hx-media-cancel-requested");
      if(messageId){
        // 重新识别会同时带 translation-requested：不要在这里再 mark ignore，
        // 否则可能发生「drain 已 clearIgnore 开新任务 → cancel 轮询又 markIgnore」把新结果挡掉。
        if(!bubble.getAttribute("data-hx-media-translation-requested")){
          markMediaResultIgnored(messageId);
        }
        out.cancels.push({message_id:messageId,kind:kind});
      }
      // 若同时在重新识别，保留 translation-requested；仅清除时复位按钮
      if(!bubble.getAttribute("data-hx-media-translation-requested")){
        resetMediaButtonDriver(bubble,kind);
        bubble.removeAttribute("data-hx-media-translation-state");
        bubble.removeAttribute("data-hx-media-awaiting-id");
        bubble.querySelectorAll("[data-hx-media-translation-panel]").forEach(function(n){n.remove();});
      }
    }
    return out;
  })()`;

export const buildSetMediaButtonBusyInjection = (messageId: string, kind: "image" | "audio", busy: boolean): string =>
  "(function(){var mediaMessageIdKeys=" + mediaMessageIdKeys.toString()
  + ";var bubbleMatchesMessageId=" + bubbleMatchesMessageId.toString()
  + ";var findBubbleByMessageId=" + findBubbleByMessageId.toString()
  + ";var resetViewerTranslateButton=" + resetViewerTranslateButton.toString()
  + ";var queueViewerMediaPending=" + queueViewerMediaPending.toString()
  + ";return (" + setMediaButtonBusyDriver.toString() + ")(" + JSON.stringify(messageId) + "," + JSON.stringify(kind) + "," + JSON.stringify(busy) + ");})()";

export const buildResetStuckMediaButtonsInjection = (): string =>
  `(function(){
    var resetMediaButtonDriver=${resetMediaButtonDriver.toString()};
    var resetViewerTranslateButton=${resetViewerTranslateButton.toString()};
    var n=0;
    var main=document.querySelector("#main");
    if(main){
      main.querySelectorAll("[data-hx-media-translate-button]").forEach(function(btn){
        var bubble=btn.closest('[data-testid="msg-container"]');
        if(!bubble) return;
        var kind=(btn.getAttribute("data-hx-media-translate-button")==="audio")?"audio":"image";
        var requested=bubble.getAttribute("data-hx-media-translation-requested");
        var pending=bubble.getAttribute("data-hx-media-translation-state")==="pending";
        var busyText=/识别翻译中|转写翻译中/.test(btn.textContent||"");
        if(requested || pending || (btn.disabled && busyText)){
          resetMediaButtonDriver(bubble,kind);
          n++;
        }
      });
      // 图片气泡已不再放 translate-button，仅靠大图页按钮；把残留 requested/pending 也清掉
      main.querySelectorAll("[data-hx-media-translation-requested],[data-hx-media-translation-state='pending']").forEach(function(bubble){
        var kind=bubble.getAttribute("data-hx-media-translation-requested")==="audio"?"audio":"image";
        resetMediaButtonDriver(bubble, kind);
        n++;
      });
    }
    var viewerBtn=document.querySelector("[data-hx-media-viewer-translate]");
    if(viewerBtn && (viewerBtn.disabled || /识别翻译中/.test(viewerBtn.textContent||"") || document.documentElement.getAttribute("data-hx-media-viewer-pending"))){
      resetViewerTranslateButton();
      n++;
    }
    return { reset: n, no_chat_text_logged: true };
  })()`;

export const buildShowToastInjection = (message: string, ms = 2000, tone: "info" | "danger" = "info"): string =>
  "(function(){var showCopyToast=" + showCopyToast.toString() + ";showCopyToast(" + JSON.stringify(message) + "," + JSON.stringify(ms) + "," + JSON.stringify(tone) + ");return{ok:true};})()";

/** 立刻移除 WA 页内 toast（切换环境/平台时避免「未就绪」提示残留 1–2s）。 */
export const buildClearToastInjection = (): string =>
  `(function(){
    var toast=document.querySelector("[data-hx-copy-toast]");
    if(!toast) return { ok:true, cleared:false };
    var prev=Number(toast.getAttribute("data-hx-timer")||"0");
    if(prev) try{ window.clearTimeout(prev); }catch(e){}
    try{ toast.remove(); }catch(e){}
    return { ok:true, cleared:true };
  })()`;
