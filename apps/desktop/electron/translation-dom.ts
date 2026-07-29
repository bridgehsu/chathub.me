import { redactText } from "./redaction";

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

function styleBubbleMetaClearance(el: HTMLElement): void {
  el.style.boxSizing = "border-box";
  el.style.paddingRight = WA_BUBBLE_META_CLEARANCE_PX;
}

function isEmojiOnlyText(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (!compact) return false;
  const withoutEmoji = compact.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\uFE0F\u200D]/gu, "");
  return withoutEmoji.length === 0;
}

function isNonMediaImage(el: Element): boolean {
  // 气泡内真实图片区：缩略图经常很扁（宽 >> 高），绝不能按短边当头像剔除
  if (el.closest('[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]')) {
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
  if (/avatar|profile|sticker|emoji|reaction/.test(alt)) return true;
  return false;
}

function findBubbleImageElement(bubble: HTMLElement): HTMLImageElement | null {
  const preferred = bubble.querySelector(
    '[data-testid="image-thumb"] img, [data-testid="media-canvas"] img, [data-testid="media-content"] img'
  ) as HTMLImageElement | null;
  if (preferred && !isNonMediaImage(preferred)) return preferred;
  const mediaRoot = bubble.querySelector('[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]');
  if (!mediaRoot) return null;
  const imgs = Array.from(mediaRoot.querySelectorAll("img")) as HTMLImageElement[];
  for (const img of imgs) {
    if (isNonMediaImage(img)) continue;
    const src = img.currentSrc || img.src || "";
    if (!src) continue;
    if (src.startsWith("blob:") || src.startsWith("data:") || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(src)) {
      return img;
    }
  }
  // 部分 WA 缩略图 img 暂无 src，但仍在 media 容器内：返回第一张供后续 decode/capture
  if (preferred) return preferred;
  return imgs[0] || null;
}

function mediaKindForBubble(bubble: HTMLElement): "image" | "audio" | null {
  // 必须是真实图片缩略图/媒体区；禁止把群聊头像、emoji img 误判成「翻译图片」
  if (bubble.querySelector('[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]')) {
    return "image";
  }
  if (bubble.querySelector('audio, [data-testid="audio-player"], [data-testid="ptt"], [data-icon="audio-play"], [data-icon="ptt-out-blue"], [data-icon="ptt-in-blue"], [aria-label*="Voice"], [aria-label*="语音"], [aria-label*="PTT"]')) return "audio";
  return null;
}

function resolveBubbleMessageId(bubble: HTMLElement): string {
  const candidates = [
    bubble.getAttribute("data-id") || "",
    bubble.querySelector("[data-id]")?.getAttribute("data-id") || "",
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

/** 记录用户点开的图片消息，供大图页翻译后回写原气泡 */
function installImageOpenTracker(): void {
  const w = window as Window & { __hxImageOpenTrackerInstalled?: boolean };
  if (w.__hxImageOpenTrackerInstalled) return;
  w.__hxImageOpenTrackerInstalled = true;
  document.addEventListener(
    "click",
    (ev) => {
      const t = ev.target as Element | null;
      if (!t || typeof t.closest !== "function") return;
      const thumb = t.closest(
        '[data-testid="image-thumb"], [data-testid="media-canvas"], [data-testid="media-content"]'
      );
      if (!thumb) return;
      if (thumb.closest("[data-hx-media-viewer-root], [data-hx-media-viewer-translate]")) return;
      const bubble = thumb.closest('[data-testid="msg-container"]') as HTMLElement | null;
      if (!bubble || !bubble.closest("#main")) return;
      const msgId = resolveBubbleMessageId(bubble);
      bubble.setAttribute("data-hx-media-msg-id", msgId);
      document.documentElement.setAttribute("data-hx-open-image-msg-id", msgId);
    },
    true
  );
}

type OpenMediaViewerHit = {
  root: HTMLElement;
  img: HTMLImageElement | null;
  canvas: HTMLCanvasElement | null;
};

function findOpenMediaViewer(): OpenMediaViewerHit | null {
  const inChatBubble = (el: Element) => !!el.closest('#main [data-testid="msg-container"]');
  const inChrome = (el: Element) => !!el.closest("#pane-side, header, footer, [data-hx-media-viewer-translate]");

  type Cand = { root: HTMLElement; img: HTMLImageElement | null; canvas: HTMLCanvasElement | null; area: number; nat: number };
  const state: { best: Cand | null } = { best: null };
  const consider = (root: HTMLElement, img: HTMLImageElement | null, canvas: HTMLCanvasElement | null) => {
    if (img) {
      const r = img.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      const nat = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);
      // 大图页通常占大半屏；过小的一律当缩略
      if (area < 220 * 140 && nat < 320) return;
      const score = Math.max(area, nat * 40);
      const cur = state.best;
      if (!cur || score > Math.max(cur.area, cur.nat * 40)) {
        state.best = { root, img, canvas: null, area, nat };
      }
      return;
    }
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      const nat = Math.max(canvas.width || 0, canvas.height || 0);
      if (area < 220 * 140 && nat < 320) return;
      const score = Math.max(area, nat * 40);
      const cur = state.best;
      if (!cur || score > Math.max(cur.area, cur.nat * 40)) {
        state.best = { root, img: null, canvas, area, nat };
      }
    }
  };

  const scanRoot = (root: HTMLElement) => {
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
      if ((canvas.width || 0) < 160 || (canvas.height || 0) < 100) continue;
      consider(root, null, canvas);
    }
  };

  // 勿把气泡里的 media-canvas 当成大图页（querySelector 会先命中缩略）
  const explicit = document.querySelector(
    '[data-testid="media-viewer"], [data-testid="media-viewer-modal"], [data-testid="image-viewer"], [data-testid="interactive-image"]'
  ) as HTMLElement | null;
  if (explicit && !inChatBubble(explicit)) scanRoot(explicit);

  document.querySelectorAll('[role="dialog"], [aria-modal="true"]').forEach((node) => {
    const host = node as HTMLElement;
    if (inChatBubble(host)) return;
    scanRoot(host);
  });

  // 全页兜底：不在气泡内的大图 / 大 canvas
  document.querySelectorAll("img, canvas").forEach((node) => {
    if (inChatBubble(node) || inChrome(node)) return;
    if (node instanceof HTMLImageElement) {
      const root = (node.closest('[role="dialog"], [aria-modal="true"], [data-testid="media-viewer"]') as HTMLElement | null)
        || (node.parentElement as HTMLElement | null)
        || node;
      consider(root, node, null);
    } else if (node instanceof HTMLCanvasElement) {
      const root = (node.closest('[role="dialog"], [aria-modal="true"], [data-testid="media-viewer"]') as HTMLElement | null)
        || (node.parentElement as HTMLElement | null)
        || node;
      consider(root, null, node);
    }
  });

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

/** 大图页注入「翻译图片」；结果回写到原气泡（data-hx-open-image-msg-id） */
function ensureMediaViewerTranslateUi(): boolean {
  installImageOpenTracker();
  const viewer = findOpenMediaViewer();
  if (!viewer) {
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
    const msgId =
      document.documentElement.getAttribute("data-hx-open-image-msg-id") ||
      "";
    if (!main || !msgId) {
      showCopyToast("请从聊天里的图片点开大图后再翻译", 2800, "danger");
      return;
    }
    const bubble = findBubbleByMessageId(main, msgId);
    if (!bubble) {
      showCopyToast("找不到原消息，请关闭大图后重新点开图片", 2800, "danger");
      return;
    }
    bubble.setAttribute("data-hx-media-msg-id", msgId);
    bubble.setAttribute("data-hx-media-awaiting-id", msgId);
    bubble.setAttribute("data-hx-media-prefer-viewer", "1");
    bubble.setAttribute("data-hx-media-translation-requested", "image");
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
    let hint = bubble.querySelector("[data-hx-media-image-hint]") as HTMLElement | null;
    if (!hint) {
      hint = document.createElement("div");
      hint.setAttribute("data-hx-media-image-hint", "1");
      hint.style.marginTop = "6px";
      hint.style.font = "12px/1.4 system-ui,-apple-system,sans-serif";
      hint.style.color = "#64748b";
      hint.textContent = "点开大图后可翻译";
      const mount = bubble.querySelector(".copyable-text")
        || bubble.querySelector('[data-testid="image-thumb"]')?.parentElement
        || bubble;
      mount.appendChild(hint);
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
    /** 拼出 copyable 内全部正文（排除引用/元数据），避免长文多段只取最长一段 */
    const collectBodyText = (root: HTMLElement): string => {
      const leaves = readableLeavesIn(root, { excludeQuotes: true });
      if (leaves.length) {
        const seen = new Set<string>();
        const parts: string[] = [];
        for (const leaf of leaves) {
          const t = visibleText(leaf);
          if (!t || seen.has(t)) continue;
          // 跳过被父叶覆盖的短碎片：若某叶是另一叶的后代则父已含全文
          if (leaves.some((other) => other !== leaf && other.contains(leaf))) continue;
          seen.add(t);
          parts.push(t);
        }
        if (parts.length) return parts.join("\n");
      }
      // 回退：去掉引用子树后读全文
      const clone = root.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(quoteSelectors).forEach((n) => n.remove());
      clone.querySelectorAll(authorMetaSelectors).forEach((n) => n.remove());
      clone.querySelectorAll(hxUiSelectors).forEach((n) => n.remove());
      return visibleText(clone);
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
  // 只清当前挂载点的直接译文子节点；引用 slot 由引用 segment 管理，清正文时不得删掉
  Array.from(container.children).forEach((node) => {
    const el = node as HTMLElement;
    if (el.matches("[data-hx-quote-translation-slot]")) return;
    if (el.matches("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-translation-same-lang]")) {
      el.remove();
    }
  });
}

function appendTranslationDivider(container: Element): void {
  const divider = document.createElement("span");
  divider.setAttribute("data-hx-translation-divider", "");
  divider.style.display = "block";
  divider.style.height = "0";
  divider.style.borderTop = "1px solid rgba(255, 255, 255, 0.38)";
  divider.style.margin = "7px 0 6px";
  divider.style.opacity = "0.85";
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

function getBlockedTermPatterns(): BlockedTermPatternInject[] {
  try {
    const w = window as Window & { __hxBlockedTermPatterns?: BlockedTermPatternInject[] };
    return Array.isArray(w.__hxBlockedTermPatterns) ? w.__hxBlockedTermPatterns : [];
  } catch {
    return [];
  }
}

function matchBlockedTermsInText(text: string, patterns: BlockedTermPatternInject[]): string[] {
  const body = String(text || "");
  if (!body.trim() || !patterns.length) return [];
  const hits: string[] = [];
  const lower = body.toLowerCase();
  for (const p of patterns) {
    const term = String(p.term || "").trim();
    if (!term) continue;
    const mt = String(p.match_type || "contains");
    let ok = false;
    try {
      if (mt === "exact") ok = lower === term.toLowerCase();
      else if (mt === "regex") ok = new RegExp(term, "i").test(body);
      else ok = lower.includes(term.toLowerCase());
    } catch {
      ok = false;
    }
    if (ok && hits.indexOf(term) < 0) hits.push(term);
  }
  return hits;
}

function collectBubbleCheckText(bubble: HTMLElement): string {
  const translated = Array.from(bubble.querySelectorAll("[data-hx-translated]"))
    .map((n) => (n.textContent || "").trim())
    .filter(Boolean);
  if (translated.length) return translated.join("\n");
  // 同源跳过时译文即原文占位；拦截失败时没有译文节点
  const same = bubble.querySelector("[data-hx-translation-same-lang]");
  if (same?.textContent) return (same.textContent || "").trim();
  return "";
}

function showSafetyStatusToast(bubble: HTMLElement): void {
  bubble.setAttribute("data-hx-safety-status-viewed", "1");
  const stored = (bubble.getAttribute("data-hx-blocked-terms") || "")
    .split("\u0001")
    .map((s) => s.trim())
    .filter(Boolean);
  const live = matchBlockedTermsInText(collectBubbleCheckText(bubble), getBlockedTermPatterns());
  const hits = stored.length ? stored : live;
  if (hits.length) {
    showCopyToast("包含黑名单词：" + hits.join("、"), 3200, "danger");
  } else {
    showCopyToast("不包含黑名单词", 2200, "info");
  }
}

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
    appendTranslationDivider(container);
    if (result.ok && result.skipped_same_language) {
      container.appendChild(mk("data-hx-translation-same-lang", "已是目标语言，未调用翻译", {
        color: "#94a3b8",
        fontSize: "12px",
        marginTop: isQuoteSegment ? "5px" : ""
      }));
      bubble.setAttribute("data-hx-translation-state", "skipped_same_lang");
      bubble.setAttribute("data-hx-provider-status", "same_language");
      out.applied++;
    } else if (result.ok && result.translated_text) {
      if (result.low_confidence_language && !isQuoteSegment) {
        container.appendChild(mk("data-hx-language-low-confidence", "语言检测不确定，已使用 auto；可手动选择源语言", { color: "#eab308" }));
      }
      const translatedNode = mk("data-hx-translated", result.translated_text, {
        color: "#1fd18e",
        clear: isQuoteSegment ? "both" : "",
        marginTop: isQuoteSegment ? "5px" : "",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere"
      });
      if (!isQuoteSegment) styleBubbleMetaClearance(translatedNode);
      container.appendChild(translatedNode);
      bubble.setAttribute("data-hx-translation-state", "translated");
      bubble.setAttribute("data-hx-provider-status", result.fallback_used ? "fallback" : "ok");
      out.applied++;
    } else {
      const safe = result.error_safe_message || "翻译失败，可重试";
      const isBlocked = result.error_code === "BLOCKED_TERM_DETECTED";
      const failNode = mk("data-hx-translation-failure", `${safe} · ${result.error_code || "UNKNOWN_ERROR"} · retry ${result.retry_count || 0}`, {
        color: isBlocked ? "#ef4444" : "#f59e0b"
      });
      if (!isQuoteSegment) styleBubbleMetaClearance(failNode);
      container.appendChild(failNode);
      bubble.setAttribute("data-hx-translation-state", isBlocked ? "blocked_term" : "failed");
      bubble.setAttribute("data-hx-provider-status", isBlocked ? "blocked" : "failed");
      out.failed++;
    }
    if (isQuoteSegment) continue;
    const controls = document.createElement("span");
    controls.setAttribute("data-hx-translation-controls", "");
    styleTranslationControlsRow(controls);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.setAttribute("data-hx-retranslate-button", "");
    retry.textContent = "重新翻译";
    retry.addEventListener("click", () => bubble.setAttribute("data-hx-retranslate-requested", "1"));
    const restore = document.createElement("button");
    restore.type = "button";
    restore.setAttribute("data-hx-translation-restore-button", "");
    restore.textContent = "恢复原展示";
    restore.addEventListener("click", () => {
      bubble.querySelectorAll("[data-hx-translation-trace-id],[data-hx-quote-translation-slot]").forEach((node) => {
        if ((node as HTMLElement).hasAttribute("data-hx-quote-translation-slot") && !node.hasAttribute("data-hx-translation-trace-id")) {
          node.remove();
          return;
        }
        removeExistingTranslation(node);
        node.removeAttribute("data-hx-translation-trace-id");
        node.removeAttribute("data-hx-translation-segment");
        if ((node as HTMLElement).hasAttribute("data-hx-quote-translation-slot")) node.remove();
      });
      bubble.removeAttribute("data-hx-translation-state");
      bubble.removeAttribute("data-hx-provider-status");
      bubble.removeAttribute("data-hx-blocked-terms");
    });
    const status = document.createElement("button");
    status.type = "button";
    status.setAttribute("data-hx-translation-status-button", "");
    status.textContent = "查看安全状态";
    status.addEventListener("click", () => showSafetyStatusToast(bubble));
    const copy = document.createElement("button");
    copy.type = "button";
    copy.setAttribute("data-hx-copy-translation-button", "");
    copy.textContent = "复制译文";
    copy.addEventListener("click", () => {
      const texts = Array.from(bubble.querySelectorAll("[data-hx-translated]"))
        .map((n) => (n.textContent || "").trim())
        .filter(Boolean);
      const text = texts.join("\n");
      const card = text.match(/(?:\d[ -]?){13,19}/)?.[0]?.replace(/\D/g, "") || "";
      const unsafe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s().-]{8,}\d|0x[a-fA-F0-9]{40}|\b[a-z]{3,10}(?:\s+[a-z]{3,10}){11,}\b/i.test(text) || card.length >= 13;
      if (!text || unsafe) {
        bubble.setAttribute("data-hx-copy-blocked", "1");
        showCopyToast(unsafe ? "含敏感信息，未复制" : "暂无译文可复制", 1000);
        return;
      }
      void navigator.clipboard?.writeText(text);
      bubble.setAttribute("data-hx-copy-translation-ok", "1");
      showCopyToast("已复制译文", 1000);
    });
    controls.appendChild(retry);
    controls.appendChild(restore);
    controls.appendChild(status);
    controls.appendChild(copy);
    container.appendChild(controls);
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
  if (preferViewer) {
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        const fromViewer = await withTimeout(extractImageFromOpenViewer(), 10000, "viewer_extract_timeout");
        if (fromViewer && fromViewer.bytes >= 2500) return fromViewer;
      } catch { /* retry */ }
      try {
        const fromStore = await withTimeout(extractImageFromWaStore(bubble), 12000, "image_store_timeout");
        if (fromStore && fromStore.bytes >= 2500) return fromStore;
      } catch { /* retry */ }
      await sleep(280);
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

  // 1) 精确 awaiting：当前进行中的请求目标（避免命中已完成气泡的残留 msg-id）
  const byAwaitingExact = nodes.find((n) => n.getAttribute("data-hx-media-awaiting-id") === mid);
  if (byAwaitingExact) return byAwaitingExact;

  // 2) 精确 data-id
  const byDataIdExact = nodes.find((n) => n.getAttribute("data-id") === mid);
  if (byDataIdExact) return byDataIdExact;

  // 3) 精确 msg-id：优先 pending，其次非 done
  const byMsgExact = nodes.filter((n) => n.getAttribute("data-hx-media-msg-id") === mid);
  const pendingExact = byMsgExact.find((n) => n.getAttribute("data-hx-media-translation-state") === "pending");
  if (pendingExact) return pendingExact;
  const notDoneExact = byMsgExact.find((n) => n.getAttribute("data-hx-media-translation-state") !== "done");
  if (notDoneExact) return notDoneExact;
  if (byMsgExact.length === 1) return byMsgExact[0];

  // 4) 模糊：仅对 awaiting / pending；绝不把结果挂到已 done 的其它气泡上
  const fuzzyCandidates = nodes.filter((n) => {
    const state = n.getAttribute("data-hx-media-translation-state");
    if (state === "done") return false;
    const awaiting = n.getAttribute("data-hx-media-awaiting-id") || "";
    const msgStamp = n.getAttribute("data-hx-media-msg-id") || "";
    const dataId = n.getAttribute("data-id") || "";
    if (awaiting && bubbleMatchesMessageId(awaiting, mid)) return true;
    if (state === "pending" && msgStamp && bubbleMatchesMessageId(msgStamp, mid)) return true;
    if (dataId && bubbleMatchesMessageId(dataId, mid)) return true;
    return false;
  });
  if (fuzzyCandidates.length === 1) return fuzzyCandidates[0];
  const awaitingFuzzy = fuzzyCandidates.find((n) => {
    const awaiting = n.getAttribute("data-hx-media-awaiting-id") || "";
    return awaiting && bubbleMatchesMessageId(awaiting, mid);
  });
  return awaitingFuzzy || fuzzyCandidates[0];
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
  const mount =
    bubble.querySelector("[data-hx-media-translate-button]")?.parentElement
    || bubble.querySelector("[data-hx-media-image-hint]")?.parentElement
    || bubble.querySelector(".copyable-text")
    || bubble.querySelector('[data-testid="image-thumb"], [data-testid="audio-player"]')?.parentElement
    || bubble;
  const panel = document.createElement("div");
  panel.setAttribute("data-hx-media-translation-panel", result.kind);
  panel.style.display = "block";
  panel.style.marginTop = "8px";
  panel.style.padding = "8px 10px";
  panel.style.borderRadius = "8px";
  panel.style.background = "rgba(15, 23, 42, 0.06)";
  panel.style.font = "13px/1.45 system-ui, -apple-system, sans-serif";

  const btn = bubble.querySelector("[data-hx-media-translate-button]") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = false;
    btn.textContent = result.kind === "image" ? "点击翻译图片" : "点击翻译语音";
  }
  const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
  if (viewerBtn && result.kind === "image") {
    viewerBtn.disabled = false;
    viewerBtn.textContent = "翻译图片";
  }

  if (!result.ok) {
    const fail = document.createElement("div");
    fail.setAttribute("data-hx-translation-failure", "");
    fail.style.color = "#f59e0b";
    fail.textContent = `${result.error_safe_message || "识别/翻译失败"} · ${result.error_code || "ERROR"}`;
    panel.appendChild(fail);
    bubble.setAttribute("data-hx-media-translation-state", "failed");
    mount.appendChild(panel);
    showCopyToast(result.error_safe_message || "识别/翻译失败", 3200, "danger");
    return true;
  }

  const labelRec = document.createElement("div");
  labelRec.style.color = "#64748b";
  labelRec.style.fontSize = "12px";
  labelRec.style.marginBottom = "4px";
  labelRec.textContent = result.kind === "image" ? "识别文本（OCR）" : "识别文本（语音转写）";
  panel.appendChild(labelRec);

  const rec = document.createElement("div");
  rec.setAttribute("data-hx-media-recognized", "");
  rec.style.whiteSpace = "pre-wrap";
  rec.style.overflowWrap = "anywhere";
  rec.style.color = "#334155";
  rec.style.marginBottom = "8px";
  rec.textContent = result.recognized_text || "—";
  panel.appendChild(rec);

  const labelTr = document.createElement("div");
  labelTr.style.color = "#64748b";
  labelTr.style.fontSize = "12px";
  labelTr.style.marginBottom = "4px";
  labelTr.textContent = result.skipped_same_language ? "译文（已是目标语言）" : "译文";
  panel.appendChild(labelTr);

  const tr = document.createElement("div");
  tr.setAttribute("data-hx-translated", "");
  tr.style.whiteSpace = "pre-wrap";
  tr.style.overflowWrap = "anywhere";
  tr.style.color = "#1fd18e";
  tr.textContent = result.translated_text || result.recognized_text || "—";
  panel.appendChild(tr);

  const controls = document.createElement("div");
  styleTranslationControlsRow(controls);
  controls.style.gap = "8px";
  controls.style.marginTop = "8px";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "重新识别翻译";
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
  copy.addEventListener("click", () => {
    const text = tr.textContent || "";
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    showCopyToast("已复制译文", 1000);
  });
  const restore = document.createElement("button");
  restore.type = "button";
  restore.textContent = "清除结果";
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
  const owned = ownership.some(
    (id) => id === stashed.message_id || bubbleMatchesMessageId(id, stashed.message_id)
  );
  if (!owned) {
    // 误取到其它气泡的暂存：放回，避免串台
    stashMediaResult(stashed);
    return false;
  }
  return mountMediaTranslationResult(bubble, stashed);
}

function applyMediaTranslationDriver(results: MediaTranslationApplyPayload[]) {
  const main = document.querySelector("#main");
  const out = { applied: 0, failed: 0, skipped: 0, stashed: 0, ignored: 0 };
  if (!main) return out;
  for (const result of results) {
    if (isMediaResultIgnored(result.message_id)) {
      out.ignored++;
      out.skipped++;
      continue;
    }
    const bubble = findBubbleByMessageId(main, result.message_id);
    if (!bubble) {
      // 历史消息常被虚拟列表回收：先暂存，气泡再次出现时自动挂载
      stashMediaResult(result);
      out.stashed++;
      out.skipped++;
      if (!result.quiet) {
        showCopyToast(
          result.ok
            ? "识别已完成，气泡暂不可见；滚回该消息即可看到译文"
            : (result.error_safe_message || "识别失败，滚回该消息可查看详情"),
          3600,
          result.ok ? "info" : "danger"
        );
      }
      continue;
    }
    if (mountMediaTranslationResult(bubble, result)) {
      if (result.ok) out.applied++;
      else out.failed++;
    } else {
      out.skipped++;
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
  const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
  if (viewerBtn) {
    viewerBtn.disabled = false;
    viewerBtn.textContent = "翻译图片";
  }
  bubble.removeAttribute("data-hx-media-translation-requested");
  bubble.removeAttribute("data-hx-media-prefer-viewer");
  if (bubble.getAttribute("data-hx-media-translation-state") === "pending") {
    bubble.removeAttribute("data-hx-media-translation-state");
  }
}

function setMediaButtonBusyDriver(messageId: string, kind: "image" | "audio", busy: boolean) {
  const main = document.querySelector("#main");
  if (!main) return { ok: false };
  const bubble = findBubbleByMessageId(main, messageId);
  if (!bubble) return { ok: false };
  const btn = bubble.querySelector("[data-hx-media-translate-button]") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = busy;
    btn.textContent = busy
      ? (kind === "image" ? "识别翻译中…" : "转写翻译中…")
      : (kind === "image" ? "点击翻译图片" : "点击翻译语音");
  }
  const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
  if (viewerBtn && kind === "image") {
    viewerBtn.disabled = busy;
    viewerBtn.textContent = busy ? "识别翻译中…" : "翻译图片";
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
  "(function(){var redactText=" + redactText.toString()
  + ";var stableHash=" + stableHash.toString()
  + ";var isEmojiOnlyText=" + isEmojiOnlyText.toString()
  + ";var isNonMediaImage=" + isNonMediaImage.toString()
  + ";var findBubbleImageElement=" + findBubbleImageElement.toString()
  + ";var mediaKindForBubble=" + mediaKindForBubble.toString()
  + ";var resolveBubbleMessageId=" + resolveBubbleMessageId.toString()
  + ";var installImageOpenTracker=" + installImageOpenTracker.toString()
  + ";var findOpenMediaViewer=" + findOpenMediaViewer.toString()
  + ";var ensureMediaViewerTranslateUi=" + ensureMediaViewerTranslateUi.toString()
  + ";var showCopyToast=" + showCopyToast.toString()
  + ";var WA_BUBBLE_META_CLEARANCE_PX=" + JSON.stringify(WA_BUBBLE_META_CLEARANCE_PX)
  + ";var styleTranslationControlsRow=" + styleTranslationControlsRow.toString()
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
  + ";var styleTranslationControlsRow=" + styleTranslationControlsRow.toString()
  + ";var styleBubbleMetaClearance=" + styleBubbleMetaClearance.toString()
  + ";var removeExistingTranslation=" + removeExistingTranslation.toString()
  + ";var appendTranslationDivider=" + appendTranslationDivider.toString()
  + ";var isUserReadingHistory=" + isUserReadingHistory.toString()
  + ";var scrollMainToLatestMessage=" + scrollMainToLatestMessage.toString()
  + ";var showCopyToast=" + showCopyToast.toString()
  + ";var getBlockedTermPatterns=" + getBlockedTermPatterns.toString()
  + ";var matchBlockedTermsInText=" + matchBlockedTermsInText.toString()
  + ";var collectBubbleCheckText=" + collectBubbleCheckText.toString()
  + ";var showSafetyStatusToast=" + showSafetyStatusToast.toString()
  + ";return (" + applyDriver.toString() + ")(" + JSON.stringify(results) + ");})()";

export const buildConfigureBlockedTermsInjection = (terms: BlockedTermPatternInject[]): string =>
  "(function(){var configureBlockedTermsDriver=" + configureBlockedTermsDriver.toString()
  + ";return configureBlockedTermsDriver(" + JSON.stringify({ terms }) + ");})()";

export const buildRestoreTranslationInjection = (): string =>
  "(function(){var removeExistingTranslation=" + removeExistingTranslation.toString() + ";return (" + restoreDriver.toString() + ")();})()";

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
    var findOpenMediaViewer=${findOpenMediaViewer.toString()};
    var extractImageFromOpenViewer=${extractImageFromOpenViewer.toString()};
    var extractImageFromWaStore=${extractImageFromWaStore.toString()};
    var extractImagePayload=${extractImagePayload.toString()};
    var extractAudioPayload=${extractAudioPayload.toString()};
    var mediaCaptureRectForBubble=${mediaCaptureRectForBubble.toString()};
    var resetMediaButtonDriver=${resetMediaButtonDriver.toString()};
    var resolveBubbleMessageId=${resolveBubbleMessageId.toString()};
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
    var out={requests:[],errors:[],capture_fallbacks:[],cancels:[]};
    if(!main) return out;
    var nodes=Array.from(main.querySelectorAll("[data-hx-media-translation-requested]"));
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
          ? await withTimeout(extractImagePayload(bubble), 20000, "media_extract_timeout")
          : await withTimeout(extractAudioPayload(bubble), 20000, "media_extract_timeout");
        if(kind==="image"){
          var preferViewer=bubble.getAttribute("data-hx-media-prefer-viewer")==="1";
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
          // 大图模式：丢掉过小的缩略抽取，避免 2KB 糊图送去 OCR
          var altBase64=null, altMime=null, altBytes=0;
          if(payload&&payload.base64&&payload.bytes>=(preferViewer?2500:400)){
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
          var preferViewer2=bubble.getAttribute("data-hx-media-prefer-viewer")==="1";
          if(preferViewer2){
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
  + ";var styleTranslationControlsRow=" + styleTranslationControlsRow.toString()
  + ";var showCopyToast=" + showCopyToast.toString()
  + ";var isNonMediaImage=" + isNonMediaImage.toString()
  + ";var findOpenMediaViewer=" + findOpenMediaViewer.toString()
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
  + ";return (" + setMediaButtonBusyDriver.toString() + ")(" + JSON.stringify(messageId) + "," + JSON.stringify(kind) + "," + JSON.stringify(busy) + ");})()";

export const buildResetStuckMediaButtonsInjection = (): string =>
  `(function(){
    var resetMediaButtonDriver=${resetMediaButtonDriver.toString()};
    var main=document.querySelector("#main");
    if(!main) return { reset: 0 };
    var n=0;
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
    return { reset: n, no_chat_text_logged: true };
  })()`;

export const buildShowToastInjection = (message: string, ms = 2000, tone: "info" | "danger" = "info"): string =>
  "(function(){var showCopyToast=" + showCopyToast.toString() + ";showCopyToast(" + JSON.stringify(message) + "," + JSON.stringify(ms) + "," + JSON.stringify(tone) + ");return{ok:true};})()";

