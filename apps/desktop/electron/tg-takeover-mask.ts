/**
 * Telegram 会话级接管遮罩（Phase 3）。
 * conversation_id 与 presence/takeover 上报的 peer id 对齐（兼容 tg_peer: / tg: 前缀）。
 */
import type { TakeoverMaskTarget } from "./wa-takeover-mask.js";

export type { TakeoverMaskTarget };

export function buildTgTakeoverMaskApplyInjection(targets: TakeoverMaskTarget[]): string {
  const payload = JSON.stringify(targets);
  return `
(() => {
  const targets = ${payload};
  const w = window;
  const STORE = "__hxTgTakeoverMaskV2";
  const OVERLAY_ID = "hx-tg-takeover-mask-overlay";
  const BANNER_ID = "hx-tg-takeover-admin-banner";
  const STYLE_ID = "hx-tg-takeover-mask-style";
  const store = w[STORE] || (w[STORE] = { targets: [], installed: false, lastKey: "" });
  store.targets = Array.isArray(targets) ? targets : [];

  const esc = (v) => String(v || "").replace(/[<>&]/g, "");

  /** 归一化 TG peer：去掉 tg_peer:/tg:/peer:/u 前缀，保留可选负号（群） */
  const normalizePeer = (raw) => {
    let s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    s = s
      .replace(/^tg_peer:/i, "")
      .replace(/^tg:/i, "")
      .replace(/^peer[_-]?/i, "")
      .replace(/^u(?=-?\\d)/i, "")
      .trim();
    if (/^-?\\d+$/.test(s)) return s;
    return s.toLowerCase();
  };

  const peersEqual = (a, b) => {
    const na = normalizePeer(a);
    const nb = normalizePeer(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    if (/^-?\\d+$/.test(na) && /^-?\\d+$/.test(nb)) {
      const absA = na.replace(/^-/, "");
      const absB = nb.replace(/^-/, "");
      if (absA === absB) return true;
      // 频道 -100xxxxxxxxxx ↔ 裸 id
      const strip100 = (x) => (x.indexOf("100") === 0 && x.length > 3 ? x.slice(3) : x);
      if (strip100(absA) === absB || strip100(absB) === absA || strip100(absA) === strip100(absB)) return true;
    }
    return false;
  };

  const ensureStyle = () => {
    let s = document.getElementById(STYLE_ID);
    if (!s) {
      s = document.createElement("style");
      s.id = STYLE_ID;
      s.setAttribute("data-hx-ui", "1");
      (document.head || document.documentElement).appendChild(s);
    }
    s.textContent =
      "#" + OVERLAY_ID + "{position:absolute;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:#0a0f18;pointer-events:auto;}" +
      "#" + OVERLAY_ID + " .hx-takeover-card{max-width:360px;margin:16px;padding:20px 22px;border-radius:12px;background:#111827;color:#f3f4f6;border:1px solid #374151;box-shadow:0 12px 40px rgba(0,0,0,.45);font:14px/1.5 system-ui,-apple-system,sans-serif;text-align:center;}" +
      "#" + OVERLAY_ID + " .hx-takeover-title{font-size:16px;font-weight:600;margin:0 0 8px;color:#fbbf24;}" +
      "#" + OVERLAY_ID + " .hx-takeover-sub{margin:0;color:#d1d5db;font-size:13px;}" +
      "#" + BANNER_ID + "{position:absolute;top:0;left:0;right:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 12px;background:#111827;color:#fde68a;border-bottom:1px solid #92400e;font:13px/1.4 system-ui,-apple-system,sans-serif;pointer-events:none;}";
  };

  const resolveActiveChatId = () => {
    try {
      const fromMgr =
        (w.appImManager && w.appImManager.chat && w.appImManager.chat.peerId)
        || (w.appImManager && w.appImManager.peerId)
        || (w.rootScope && w.rootScope.peerId)
        || (w.RootScope && w.RootScope.activePeerId)
        || null;
      if (fromMgr != null && String(fromMgr).trim()) return String(fromMgr).trim();
    } catch (e) {}
    const chat =
      document.querySelector(".chat.tabs-tab.active")
      || document.querySelector(".chat.active")
      || document.querySelector("#column-center .chat")
      || document.querySelector(".chat");
    const fromDom =
      (chat && (chat.getAttribute("data-peer-id") || chat.getAttribute("data-chat-id")))
      || document.querySelector("#column-center [data-peer-id]")?.getAttribute("data-peer-id")
      || document.querySelector(".sidebar-header")?.getAttribute("data-peer-id")
      || document.querySelector(".chatlist-chat.active, .chatlist-chat.is-active")?.getAttribute("data-peer-id")
      || "";
    return String(fromDom || "").trim();
  };

  const lockComposer = (locked) => {
    const sels = [
      "#editable-message-text",
      ".input-message-input",
      ".input-message-container [contenteditable='true']",
      ".chat-input [contenteditable='true']",
      ".btn-send",
      "button.btn-send"
    ];
    sels.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        try {
          if (locked) {
            el.setAttribute("contenteditable", "false");
            el.setAttribute("disabled", "true");
            el.setAttribute("aria-disabled", "true");
            el.setAttribute("data-hx-tg-takeover-locked", "1");
            el.style.pointerEvents = "none";
          } else if (el.getAttribute("data-hx-tg-takeover-locked") === "1") {
            if (el.getAttribute("contenteditable") === "false") el.setAttribute("contenteditable", "true");
            el.removeAttribute("disabled");
            el.removeAttribute("aria-disabled");
            el.removeAttribute("data-hx-tg-takeover-locked");
            el.style.pointerEvents = "";
          }
        } catch (e) {}
      });
    });
  };

  /** 右栏整块聊天区（顶栏 + 气泡 + 输入），对齐用户标注的绿色框 */
  const hostRoot = () =>
    document.querySelector("#column-center")
    || document.querySelector(".chat.tabs-tab.active")
    || document.querySelector(".chat.active")
    || document.querySelector("#column-center .chat")
    || document.querySelector(".bubbles")?.closest(".chat")
    || document.querySelector(".bubbles")?.parentElement
    || document.body;

  const removeOverlay = () => {
    const el = document.getElementById(OVERLAY_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  };
  const removeBanner = () => {
    const el = document.getElementById(BANNER_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  };

  const matchTarget = (activeId) => {
    if (!activeId) return null;
    for (let i = 0; i < store.targets.length; i++) {
      const t = store.targets[i];
      if (!t) continue;
      if (peersEqual(t.conversation_id, activeId)) return t;
      if (t.peer_account && peersEqual(t.peer_account, activeId)) return t;
    }
    return null;
  };

  const tick = () => {
    ensureStyle();
    const list = store.targets || [];
    if (!list.length) {
      removeOverlay();
      removeBanner();
      lockComposer(false);
      store.lastKey = "";
      return { ok: true, shown: false, reason: "no_targets" };
    }
    const activeId = resolveActiveChatId();
    if (!activeId) {
      removeOverlay();
      removeBanner();
      lockComposer(false);
      store.lastKey = "";
      return { ok: true, shown: false, reason: "no_active_chat" };
    }
    const hit = matchTarget(activeId);
    if (!hit) {
      removeOverlay();
      removeBanner();
      lockComposer(false);
      store.lastKey = normalizePeer(activeId) + "|none";
      return { ok: true, shown: false, conversation_id: activeId, normalized: normalizePeer(activeId) };
    }
    const role = hit.role === "admin" ? "admin" : "target";
    const key = normalizePeer(activeId) + "|" + role + "|" + (hit.session_id || "");
    const root = hostRoot();
    if (!root) return { ok: false, reason: "host_missing", conversation_id: activeId };
    const cs = window.getComputedStyle(root);
    if (!cs.position || cs.position === "static") root.style.position = "relative";

    if (role === "admin") {
      removeOverlay();
      lockComposer(false);
      let banner = document.getElementById(BANNER_ID);
      if (!banner) {
        banner = document.createElement("div");
        banner.id = BANNER_ID;
        banner.setAttribute("data-hx-ui", "1");
        root.appendChild(banner);
      } else if (banner.parentNode !== root) {
        root.appendChild(banner);
      }
      if (store.lastKey !== key) {
        banner.textContent =
          "接管中 · " + esc(hit.peer_name || hit.conversation_id) +
          (hit.target_username ? (" · 目标 " + esc(hit.target_username)) : "");
        store.lastKey = key;
      }
      return { ok: true, shown: true, role: "admin", conversation_id: activeId, normalized: normalizePeer(activeId) };
    }

    removeBanner();
    lockComposer(true);
    let overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = OVERLAY_ID;
      overlay.setAttribute("data-hx-ui", "1");
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-live", "assertive");
      const block = (e) => { try { e.preventDefault(); e.stopPropagation(); } catch (err) {} };
      ["pointerdown", "mousedown", "click", "keydown", "contextmenu", "paste"].forEach((ev) => {
        overlay.addEventListener(ev, block, true);
      });
      root.appendChild(overlay);
    } else if (overlay.parentNode !== root) {
      root.appendChild(overlay);
    }
    if (store.lastKey !== key) {
      const by = hit.by_username || "管理员";
      const peer = hit.peer_name || "";
      const since = hit.since ? new Date(hit.since).toLocaleString() : "";
      overlay.innerHTML =
        '<div class="hx-takeover-card">' +
          '<p class="hx-takeover-title">会话已被管理员接管</p>' +
          '<p class="hx-takeover-sub">管理员 <b>' + esc(by) + "</b> 正在接管此聊天" +
            (peer ? "（" + esc(peer) + "）" : "") +
            "。请切换其他会话继续工作；结束后将自动恢复。" +
            (since ? "<br/>开始时间：" + esc(since) : "") +
          "</p>" +
        "</div>";
      store.lastKey = key;
    }
    return {
      ok: true,
      shown: true,
      role: "target",
      conversation_id: activeId,
      normalized: normalizePeer(activeId),
      matched: hit.conversation_id
    };
  };

  if (!store.installed) {
    store.installed = true;
    const onEarly = () => { try { tick(); } catch (e) {} };
    document.addEventListener("pointerdown", onEarly, true);
    document.addEventListener("mousedown", onEarly, true);
    document.addEventListener("click", onEarly, true);
    document.addEventListener("keydown", onEarly, true);
    try {
      const mo = new MutationObserver(onEarly);
      mo.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-peer-id", "data-chat-id"]
      });
      store.mo = mo;
    } catch (e) {}
    store.timer = setInterval(onEarly, 200);
    store.onEarly = onEarly;
  }

  return tick();
})()
`;
}

export function buildTgTakeoverMaskClearInjection(): string {
  return `
(() => {
  const w = window;
  const STORE = "__hxTgTakeoverMaskV2";
  const store = w[STORE];
  if (store) {
    store.targets = [];
    if (store.timer) { clearInterval(store.timer); store.timer = null; }
    if (store.mo) { try { store.mo.disconnect(); } catch (e) {} store.mo = null; }
    if (store.onEarly) {
      document.removeEventListener("pointerdown", store.onEarly, true);
      document.removeEventListener("mousedown", store.onEarly, true);
      document.removeEventListener("click", store.onEarly, true);
      document.removeEventListener("keydown", store.onEarly, true);
    }
    store.installed = false;
    store.lastKey = "";
  }
  ["hx-tg-takeover-mask-overlay", "hx-tg-takeover-admin-banner"].forEach((id) => {
    const el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  });
  try {
    document.querySelectorAll('[data-hx-tg-takeover-locked="1"]').forEach((el) => {
      if (!(el instanceof HTMLElement)) return;
      if (el.getAttribute("contenteditable") === "false") el.setAttribute("contenteditable", "true");
      el.removeAttribute("disabled");
      el.removeAttribute("aria-disabled");
      el.removeAttribute("data-hx-tg-takeover-locked");
      el.style.pointerEvents = "";
    });
  } catch (e) {}
  return { ok: true, cleared: true };
})()
`;
}
