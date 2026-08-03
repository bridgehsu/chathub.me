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
  isTgOutgoingBubble,
  readTgBubbleText,
  resolveTgMessageId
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
  skipped_same_language?: boolean;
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
  byKey: Record<string, { trace_id: string; mid: string; text: string }>;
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
  const m = String(messageId || "").match(/^tg_(\d+)/);
  return m ? m[1] : "";
}

function cacheKey(peer: string, mid: string): string {
  return String(peer || "p") + "|" + String(mid || "");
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

function paintOverlayPanel(key: string, mid: string, text: string): void {
  const bubble = findBubbleByMid(mid);
  const root = ensureOverlayRoot();
  let panel = Array.from(root.querySelectorAll("[data-hx-tg-key]")).find(
    (n) => n.getAttribute("data-hx-tg-key") === key
  ) as HTMLElement | null;
  if (!panel) {
    panel = document.createElement("div");
    panel.setAttribute("data-hx-tg-key", key);
    panel.setAttribute("data-hx-tg-mid", mid);
    panel.setAttribute("data-hx-tg-translation", "1");
    panel.setAttribute("data-hx-ui", "1");
    panel.style.cssText =
      "position:fixed;box-sizing:border-box;max-width:min(420px,70vw);padding:6px 10px;border-radius:8px;background:rgba(8,28,22,0.92);border:1px solid rgba(31,209,142,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#1fd18e;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.28);";
    root.appendChild(panel);
  }
  panel.textContent = text;
  if (!bubble) {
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
  const store = ensureTgTransStore();
  const keys = Object.keys(store.byKey);
  for (const key of keys) {
    const entry = store.byKey[key];
    if (entry?.text) paintOverlayPanel(key, entry.mid, entry.text);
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
  mode: string;
} {
  const rootSels = TG_CONV_ROOT_SELS;
  let root: Element | null = null;
  for (const s of rootSels) {
    try {
      root = document.querySelector(s);
      if (root) break;
    } catch {
      /* */
    }
  }
  if (!root) root = document.body;
  const out: TgTranslationTarget[] = [];
  let skipped = 0;
  let bubbles: Element[] = [];
  for (const sel of TG_MSG_SELS) {
    try {
      const found = Array.from(root.querySelectorAll(sel));
      if (found.length) {
        bubbles = found;
        break;
      }
    } catch {
      /* */
    }
  }
  if (!bubbles.length) {
    bubbles = Array.from(root.querySelectorAll(".bubble[data-mid], [data-mid].bubble, .bubbles .bubble"));
  }
  bubbles = bubbles.filter((b) => {
    if (b.classList.contains("service") || b.closest(".bubble.service")) return false;
    if (b.closest(".chatlist, #column-left, .chat-input")) return false;
    return true;
  });

  const peer = currentPeerId();
  const convHash = "tg_conv_" + djb2(peer);
  const store = ensureTgTransStore();

  for (const bubble of bubbles) {
    if (out.length >= limit) break;
    if (isTgOutgoingBubble(bubble)) {
      skipped += 1;
      continue;
    }
    const mid = extractMid("", bubble);
    const key = mid ? cacheKey(peer, mid) : "";
    if (key && store.byKey[key]) {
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
    const msgHash = "tg_msg_" + djb2(messageId + "|" + djb2(redacted));
    const resolvedMid = mid || extractMid(messageId);
    // 仅写入 window 映射，不依赖气泡上的 data-*（会被 tweb 清掉）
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
      direction: "inbound",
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
    debug_root: !!root,
    debug_bubbles: bubbles.length,
    mode: "overlay_mid_cache"
  };
}

function applyDriver(results: TgTranslationApplyResult[]): { applied: number; skipped: number; mode: string } {
  const store = ensureTgTransStore();
  let applied = 0;
  let skipped = 0;
  for (const r of results) {
    if (!r.ok || !r.translated_text) {
      skipped += 1;
      continue;
    }
    const pending = store.byTrace[r.trace_id];
    const mid = pending?.mid || "";
    const key = pending?.key || (mid ? cacheKey(currentPeerId(), mid) : "");
    if (!mid || !key) {
      skipped += 1;
      continue;
    }
    store.byKey[key] = { trace_id: r.trace_id, mid, text: r.translated_text };
    if (pending) pending.text = r.translated_text;
    paintOverlayPanel(key, mid, r.translated_text);
    applied += 1;
  }
  startOverlayKeeper();
  refreshAllOverlayPanels();
  return { applied, skipped, mode: "overlay_mid_cache" };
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
    var resolveTgMessageId=${resolveTgMessageId.toString()};
    var getTgBubbleTextContainer=${getTgBubbleTextContainer.toString()};
    var readTgBubbleText=${readTgBubbleText.toString()};
    var djb2=${djb2.toString()};
    var lightRedact=${lightRedact.toString()};
    var ensureTgTransStore=${ensureTgTransStore.toString()};
    var currentPeerId=${currentPeerId.toString()};
    var extractMid=${extractMid.toString()};
    var cacheKey=${cacheKey.toString()};
    var findBubbleByMid=${findBubbleByMid.toString()};
    var ensureOverlayRoot=${ensureOverlayRoot.toString()};
    var paintOverlayPanel=${paintOverlayPanel.toString()};
    var refreshAllOverlayPanels=${refreshAllOverlayPanels.toString()};
    var startOverlayKeeper=${startOverlayKeeper.toString()};
    var collectDriver=${collectDriver.toString()};
    try { return collectDriver(${JSON.stringify(limit)}); }
    catch (e) { return { targets: [], requested: 0, skipped: 0, adapter_version: TG_ADAPTER_VERSION, error: String(e).slice(0, 160), mode: "overlay_mid_cache" }; }
  })()`;

export const buildTgApplyTranslationResultsInjection = (results: TgTranslationApplyResult[]): string =>
  `(function(){
    var TG_TEXT_SELS=${JSON.stringify(TG_TEXT_SELS)};
    var firstHit=${firstHit.toString()};
    var getTgBubbleTextContainer=${getTgBubbleTextContainer.toString()};
    var djb2=${djb2.toString()};
    var ensureTgTransStore=${ensureTgTransStore.toString()};
    var currentPeerId=${currentPeerId.toString()};
    var extractMid=${extractMid.toString()};
    var cacheKey=${cacheKey.toString()};
    var findBubbleByMid=${findBubbleByMid.toString()};
    var ensureOverlayRoot=${ensureOverlayRoot.toString()};
    var paintOverlayPanel=${paintOverlayPanel.toString()};
    var refreshAllOverlayPanels=${refreshAllOverlayPanels.toString()};
    var startOverlayKeeper=${startOverlayKeeper.toString()};
    var applyDriver=${applyDriver.toString()};
    try { return applyDriver(${JSON.stringify(results)}); }
    catch (e) { return { applied: 0, skipped: 0, error: String(e).slice(0, 160), mode: "overlay_mid_cache" }; }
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
