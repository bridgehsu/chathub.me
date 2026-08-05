/**
 * Telegram 入站译文 DOM。
 * 不用 WA 式「挂气泡属性」：tweb 会频繁重绘清掉 data-* / 子节点。
 * 方案：window 缓存 mid→译文 + body 层 overlay 按气泡矩形贴条，定时重定位。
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
  readTgBubbleText,
  resolveTgMessageId,
  sanitizeTgMessagePlainText,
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
  timer: ReturnType<typeof setInterval> | null;
};

function ensureTgTransStore(): TgTransStore {
  const w = window as unknown as { __hxTgTrans?: TgTransStore };
  if (!w.__hxTgTrans) {
    w.__hxTgTrans = { byTrace: {}, byKey: {}, timer: null };
  }
  return w.__hxTgTrans;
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
  const s = String(messageId || "");
  // tg_12345 → 12345；tg_fp_deadbeef → fp_deadbeef（无 data-mid 时仍可回贴译文）
  const numeric = s.match(/^tg_(\d+)$/);
  if (numeric) return numeric[1];
  const soft = s.match(/^tg_(fp_[a-f0-9]+)$/i);
  if (soft) return soft[1];
  if (s.startsWith("tg_")) return s.slice(3);
  return "";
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
  const sels = [
    `.bubble[data-mid="${mid}"]`,
    `[data-mid="${mid}"].bubble`,
    `.bubbles [data-mid="${mid}"]`
  ];
  for (const s of sels) {
    try {
      const el = document.querySelector(s);
      if (el) return (el.classList.contains("bubble") ? el : el.closest(".bubble")) as HTMLElement;
    } catch {
      /* */
    }
  }
  // 无 data-mid 的 soft id：用 resolveTgMessageId 反查
  const want = String(mid).startsWith("tg_") ? String(mid) : `tg_${mid}`;
  try {
    const nodes = document.querySelectorAll(
      "#column-center .bubble, .bubbles .bubble, .bubble[data-mid], .bubble"
    );
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.classList.contains("service") || el.closest(".chatlist, #column-left")) continue;
      const id = resolveTgMessageId(el);
      if (id === want || id === `tg_${mid}` || extractMid(id, el) === mid) return el;
    }
  } catch {
    /* */
  }
  return null;
}

function ensureOverlayRoot(): HTMLElement {
  let root = document.getElementById("hx-tg-translation-layer") as HTMLElement | null;
  if (!root) {
    root = document.createElement("div");
    root.id = "hx-tg-translation-layer";
    root.setAttribute("data-hx-ui", "1");
    root.style.cssText =
      "position:fixed;inset:0;pointer-events:none;z-index:2147483000;overflow:hidden;";
    document.body.appendChild(root);
  }
  return root;
}

const TG_RETRANSLATE_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';

function panelStyleForTone(tone: TgPaintTone): string {
  if (tone === "same_lang") {
    return "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.04);border:1px dashed rgba(31,209,142,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#0f9f6e;";
  }
  if (tone === "blocked") {
    return "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(127,29,29,0.08);border:1px solid rgba(220,38,38,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#b91c1c;";
  }
  if (tone === "failed") {
    return "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(120,53,15,0.08);border:1px solid rgba(217,119,6,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#b45309;";
  }
  return "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.06);border:1px solid rgba(31,209,142,0.35);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#0f9f6e;";
}

function overlayStyleForTone(tone: TgPaintTone): string {
  if (tone === "blocked") {
    return "position:fixed;box-sizing:border-box;max-width:min(420px,70vw);padding:6px 10px;border-radius:8px;background:rgba(60,10,14,0.94);border:1px solid rgba(255,84,112,0.55);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#ffd7d7;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.28);";
  }
  if (tone === "failed") {
    return "position:fixed;box-sizing:border-box;max-width:min(420px,70vw);padding:6px 10px;border-radius:8px;background:rgba(60,36,8,0.94);border:1px solid rgba(245,158,11,0.55);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#fde68a;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.28);";
  }
  return "position:fixed;box-sizing:border-box;max-width:min(420px,70vw);padding:6px 10px;border-radius:8px;background:rgba(8,28,22,0.92);border:1px solid rgba(31,209,142,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#1fd18e;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.28);";
}

function paintInBubblePanel(bubble: Element, text: string, sameLang = false, tone: TgPaintTone = "ok"): void {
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
  panel.style.cssText =
    panelStyleForTone(resolved) + "display:flex;align-items:flex-start;gap:8px;white-space:normal;pointer-events:auto;";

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
}

function paintOverlayPanel(key: string, mid: string, text: string, sameLang = false, tone: TgPaintTone = "ok"): void {
  const bubble = findBubbleByMid(mid);
  const resolved: TgPaintTone = sameLang ? "same_lang" : tone;
  if (bubble) {
    try {
      paintInBubblePanel(bubble, text, sameLang, resolved);
    } catch {
      /* */
    }
  }
  const root = ensureOverlayRoot();
  let panel = Array.from(root.querySelectorAll("[data-hx-tg-key]")).find(
    (n) => n.getAttribute("data-hx-tg-key") === key
  ) as HTMLElement | null;
  if (!panel) {
    panel = document.createElement("div");
    panel.setAttribute("data-hx-tg-key", key);
    panel.setAttribute("data-hx-tg-mid", mid);
    panel.setAttribute("data-hx-tg-translation", "overlay");
    panel.setAttribute("data-hx-ui", "1");
    root.appendChild(panel);
  }
  panel.setAttribute("data-hx-tg-translation-state", resolved);
  panel.style.cssText = overlayStyleForTone(resolved);
  panel.textContent = text;
  if (!bubble) {
    panel.style.visibility = "hidden";
    return;
  }
  // 气泡内已有译文条时隐藏 overlay，避免双份
  if (bubble.querySelector("[data-hx-tg-translation='1']")) {
    panel.style.visibility = "hidden";
    return;
  }
  const r = bubble.getBoundingClientRect();
  if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > (window.innerHeight || 800)) {
    panel.style.visibility = "hidden";
    return;
  }
  const left = Math.max(8, Math.min(r.left, (window.innerWidth || 800) - 200));
  const top = Math.min(r.bottom + 4, (window.innerHeight || 800) - 40);
  panel.style.visibility = "visible";
  panel.style.left = Math.round(left) + "px";
  panel.style.top = Math.round(top) + "px";
  panel.style.width = Math.round(Math.min(r.width, 420)) + "px";
}

function refreshAllOverlayPanels(): void {
  try {
    scrubTgTimeUndefined();
  } catch {
    /* */
  }
  const store = ensureTgTransStore();
  const keys = Object.keys(store.byKey);
  for (const key of keys) {
    const entry = store.byKey[key];
    if (!entry) continue;
    const bubble = findBubbleByMid(entry.mid);
    if (bubble && isTgFileOrVideoBubble(bubble)) {
      try {
        stripTgTranslationUi(bubble);
      } catch {
        /* */
      }
      delete store.byKey[key];
      continue;
    }
    if (entry.text) paintOverlayPanel(key, entry.mid, entry.text, !!entry.sameLang, entry.tone || "ok");
  }
  const root = document.getElementById("hx-tg-translation-layer");
  if (!root) return;
  root.querySelectorAll("[data-hx-tg-key]").forEach((n) => {
    const key = n.getAttribute("data-hx-tg-key") || "";
    if (!store.byKey[key]) n.remove();
  });
}

function startOverlayKeeper(): void {
  const store = ensureTgTransStore();
  if (store.timer) return;
  store.timer = setInterval(() => {
    try {
      refreshAllOverlayPanels();
    } catch {
      /* */
    }
  }, 700);
  window.addEventListener("scroll", refreshAllOverlayPanels, true);
  window.addEventListener("resize", refreshAllOverlayPanels, true);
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

  const peer = currentPeerId();
  const convHash = "tg_conv_" + djb2(peer);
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
    const key = mid ? cacheKey(peer, mid) : "";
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
      skipped += 1;
      continue;
    }
    const raw = readTgBubbleText(bubble);
    if (!raw || raw.length < 1) {
      skipped += 1;
      continue;
    }
    const messageId = resolveTgMessageId(bubble);
    const redacted = lightRedact(raw);
    const msgHash = "tg_msg_" + djb2(messageId + "|" + djb2(redacted) + (retry ? "|retry" : ""));
    const resolvedMid = mid || extractMid(messageId);
    store.byTrace[msgHash] = {
      key: cacheKey(peer, resolvedMid),
      mid: resolvedMid,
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
    mode: "overlay_mid_cache"
  };
}

function applyDriver(results: TgTranslationApplyResult[]): {
  applied: number;
  skipped: number;
  failed: number;
  mode: string;
} {
  const store = ensureTgTransStore();
  let applied = 0;
  let skipped = 0;
  let failed = 0;
  for (const r of results) {
    const pending = store.byTrace[r.trace_id];
    const mid = pending?.mid || "";
    const key = pending?.key || (mid ? cacheKey(currentPeerId(), mid) : "");
    if (!mid || !key) {
      skipped += 1;
      continue;
    }

    const sameLang = !!r.skipped_same_language;
    if (r.ok) {
      const text = sameLang
        ? "已是目标语言，未调用翻译"
        : sanitizeTgMessagePlainText(String(r.translated_text || ""));
      if (!text) {
        skipped += 1;
        continue;
      }
      store.byKey[key] = { trace_id: r.trace_id, mid, text, sameLang, tone: sameLang ? "same_lang" : "ok" };
      if (pending) pending.text = text;
      paintOverlayPanel(key, mid, text, sameLang, sameLang ? "same_lang" : "ok");
      applied += 1;
      continue;
    }

    const isBlocked = r.error_code === "BLOCKED_TERM_DETECTED";
    const safe = r.error_safe_message || (isBlocked ? "翻译结果含有黑名单词，已拦截展示" : "翻译失败，可重试");
    const failText = `${safe} · ${r.error_code || "UNKNOWN_ERROR"}${typeof r.retry_count === "number" ? ` · retry ${r.retry_count}` : ""}`;
    const tone: TgPaintTone = isBlocked ? "blocked" : "failed";
    store.byKey[key] = { trace_id: r.trace_id, mid, text: failText, sameLang: false, tone };
    if (pending) pending.text = failText;
    paintOverlayPanel(key, mid, failText, false, tone);
    failed += 1;
  }
  startOverlayKeeper();
  refreshAllOverlayPanels();
  return { applied, skipped, failed, mode: "overlay_mid_cache" };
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
  return { ok: true, count: cleaned.length, platform: "telegram", no_chat_text_logged: true };
}

function restoreDriver(): { restored: number } {
  const store = ensureTgTransStore();
  const n = Object.keys(store.byKey).length;
  store.byKey = {};
  store.byTrace = {};
  if (store.timer) {
    clearInterval(store.timer);
    store.timer = null;
  }
  document.getElementById("hx-tg-translation-layer")?.remove();
  return { restored: n };
}

function statusDriver(): { panels: number; cached: number; adapter_version: string; mode: string } {
  const store = ensureTgTransStore();
  return {
    panels: document.querySelectorAll("#hx-tg-translation-layer [data-hx-tg-translation]").length,
    cached: Object.keys(store.byKey).length,
    adapter_version: TG_ADAPTER_VERSION,
    mode: "overlay_mid_cache"
  };
}

export const buildTgCollectTranslationTargetsInjection = (limit = 20): string =>
  `(function(){
    var TG_ADAPTER_VERSION=${JSON.stringify(TG_ADAPTER_VERSION)};
    var TG_CONV_ROOT_SELS=${JSON.stringify(TG_CONV_ROOT_SELS)};
    var TG_MSG_SELS=${JSON.stringify(TG_MSG_SELS)};
    var TG_TEXT_SELS=${JSON.stringify(TG_TEXT_SELS)};
    var firstHit=${firstHit.toString()};
    var isTgOutgoingBubble=${isTgOutgoingBubble.toString()};
    var isTgFileOrVideoBubble=${isTgFileOrVideoBubble.toString()};
    var stripTgTranslationUi=${stripTgTranslationUi.toString()};
    var resolveTgMessageId=${resolveTgMessageId.toString()};
    var getTgBubbleTextContainer=${getTgBubbleTextContainer.toString()};
    var sanitizeTgMessagePlainText=${sanitizeTgMessagePlainText.toString()};
    var readTgBubbleText=${readTgBubbleText.toString()};
    var djb2=${djb2.toString()};
    var lightRedact=${lightRedact.toString()};
    var ensureTgTransStore=${ensureTgTransStore.toString()};
    var currentPeerId=${currentPeerId.toString()};
    var extractMid=${extractMid.toString()};
    var cacheKey=${cacheKey.toString()};
    var scrubTgTimeUndefined=${scrubTgTimeUndefined.toString()};
    var findBubbleByMid=${findBubbleByMid.toString()};
    var ensureOverlayRoot=${ensureOverlayRoot.toString()};
    var TG_RETRANSLATE_ICON_SVG=${JSON.stringify(TG_RETRANSLATE_ICON_SVG)};
    var panelStyleForTone=${panelStyleForTone.toString()};
    var overlayStyleForTone=${overlayStyleForTone.toString()};
    var paintInBubblePanel=${paintInBubblePanel.toString()};
    var paintOverlayPanel=${paintOverlayPanel.toString()};
    var refreshAllOverlayPanels=${refreshAllOverlayPanels.toString()};
    var startOverlayKeeper=${startOverlayKeeper.toString()};
    var collectDriver=${collectDriver.toString()};
    // CommonJS 编译会把 import/export 写成 tg_adapter_1.X / exports.X
    var tg_adapter_1={
      TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,
      TG_MSG_SELS:TG_MSG_SELS,
      TG_TEXT_SELS:TG_TEXT_SELS,
      TG_ADAPTER_VERSION:TG_ADAPTER_VERSION,
      firstHit:firstHit,
      isTgOutgoingBubble:isTgOutgoingBubble,
      isTgFileOrVideoBubble:isTgFileOrVideoBubble,
      stripTgTranslationUi:stripTgTranslationUi,
      resolveTgMessageId:resolveTgMessageId,
      getTgBubbleTextContainer:getTgBubbleTextContainer,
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
      stripTgTranslationUi:stripTgTranslationUi
    };
    try { return collectDriver(${JSON.stringify(limit)}); }
    catch (e) { return { targets: [], requested: 0, skipped: 0, adapter_version: TG_ADAPTER_VERSION, error: String(e).slice(0, 160), mode: "overlay_mid_cache" }; }
  })()`;

export const buildTgApplyTranslationResultsInjection = (results: TgTranslationApplyResult[]): string =>
  `(function(){
    var TG_TEXT_SELS=${JSON.stringify(TG_TEXT_SELS)};
    var firstHit=${firstHit.toString()};
    var getTgBubbleTextContainer=${getTgBubbleTextContainer.toString()};
    var sanitizeTgMessagePlainText=${sanitizeTgMessagePlainText.toString()};
    var djb2=${djb2.toString()};
    var ensureTgTransStore=${ensureTgTransStore.toString()};
    var currentPeerId=${currentPeerId.toString()};
    var extractMid=${extractMid.toString()};
    var cacheKey=${cacheKey.toString()};
    var scrubTgTimeUndefined=${scrubTgTimeUndefined.toString()};
    var findBubbleByMid=${findBubbleByMid.toString()};
    var ensureOverlayRoot=${ensureOverlayRoot.toString()};
    var TG_RETRANSLATE_ICON_SVG=${JSON.stringify(TG_RETRANSLATE_ICON_SVG)};
    var panelStyleForTone=${panelStyleForTone.toString()};
    var overlayStyleForTone=${overlayStyleForTone.toString()};
    var paintInBubblePanel=${paintInBubblePanel.toString()};
    var paintOverlayPanel=${paintOverlayPanel.toString()};
    var refreshAllOverlayPanels=${refreshAllOverlayPanels.toString()};
    var startOverlayKeeper=${startOverlayKeeper.toString()};
    var applyDriver=${applyDriver.toString()};
    var tg_adapter_1={
      TG_TEXT_SELS:TG_TEXT_SELS,
      firstHit:firstHit,
      getTgBubbleTextContainer:getTgBubbleTextContainer,
      sanitizeTgMessagePlainText:sanitizeTgMessagePlainText
    };
    var exports={TG_TEXT_SELS:TG_TEXT_SELS,sanitizeTgMessagePlainText:sanitizeTgMessagePlainText};
    try { return applyDriver(${JSON.stringify(results)}); }
    catch (e) { return { applied: 0, skipped: 0, failed: 0, error: String(e).slice(0, 160), mode: "overlay_mid_cache" }; }
  })()`;

export const buildTgConfigureBlockedTermsInjection = (terms: BlockedTermPatternInject[]): string =>
  `(function(){
    var configureBlockedTermsDriver=${configureBlockedTermsDriver.toString()};
    return configureBlockedTermsDriver(${JSON.stringify({ terms })});
  })()`;

export const buildTgRestoreTranslationInjection = (): string =>
  `(function(){
    var ensureTgTransStore=${ensureTgTransStore.toString()};
    var restoreDriver=${restoreDriver.toString()};
    return restoreDriver();
  })()`;

export const buildTgTranslationDomStatusInjection = (): string =>
  `(function(){
    var TG_ADAPTER_VERSION=${JSON.stringify(TG_ADAPTER_VERSION)};
    var ensureTgTransStore=${ensureTgTransStore.toString()};
    var statusDriver=${statusDriver.toString()};
    return statusDriver();
  })()`;
