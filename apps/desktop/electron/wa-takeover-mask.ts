/**
 * 会话级接管遮罩：
 * - 被接管人（target）：匹配当前激活聊时立刻全屏遮挡并阻断操作
 * - 接管人（admin）：仅顶部提示条，不阻断操作
 * 页内常驻监听（点击/Mutation/200ms），避免轮询延迟留下发送窗口。
 */

import { localizeInjectionSource } from "./ui-locale.js";

export interface TakeoverMaskTarget {
  conversation_id: string;
  role?: "target" | "admin";
  by_username?: string;
  target_username?: string;
  peer_name?: string;
  /** TG 等场景下管理端常把 peer_account（如 tg_peer:123）写入 conversation_id；保留原文便于归一化匹配 */
  peer_account?: string;
  chat_type?: string;
  since?: string;
  session_id?: string;
}

/** 供单测：归一化 WA JID，消掉 @c.us / @s.whatsapp.net / @lid 等差异 */
export function normalizeWaConversationId(raw: unknown): string {
  let s = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^whatsapp:/i, "").trim();
  if (!s.includes("@")) {
    if (/^\d{5,}$/.test(s)) return `${s}@c.us`;
    return s;
  }
  const [user, server = ""] = s.split("@");
  if (!user) return s;
  if (server === "s.whatsapp.net" || server === "c.us") return `${user}@c.us`;
  if (server === "g.us") return `${user}@g.us`;
  if (server === "lid") return `${user}@lid`;
  return `${user}@${server}`;
}

/** 供单测：比较两个 WA conversation id（含仅 user 部分相同） */
export function waConversationIdsEqual(a: unknown, b: unknown): boolean {
  const na = normalizeWaConversationId(a);
  const nb = normalizeWaConversationId(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ua = na.split("@")[0] || "";
  const ub = nb.split("@")[0] || "";
  if (ua && ub && ua === ub) {
    const sa = na.split("@")[1] || "";
    const sb = nb.split("@")[1] || "";
    // @c.us ↔ 裸号；@lid 与 @c.us 不同账号体系，不互认
    if ((sa === "c.us" || !sa) && (sb === "c.us" || !sb)) return true;
  }
  return false;
}

export function buildTakeoverMaskApplyInjection(targets: TakeoverMaskTarget[]): string {
  const payload = JSON.stringify(targets);
  return localizeInjectionSource(`
(() => {
  const targets = ${payload};
  const w = window;
  const STORE = "__hxTakeoverMaskV2";
  const OVERLAY_ID = "hx-takeover-mask-overlay";
  const BANNER_ID = "hx-takeover-admin-banner";
  const STYLE_ID = "hx-takeover-mask-style";
  const store = w[STORE] || (w[STORE] = { targets: [], installed: false, lastKey: "" });
  store.targets = Array.isArray(targets) ? targets : [];

  const normalizeWaId = (raw) => {
    let s = String(raw == null ? "" : raw).trim().toLowerCase();
    if (!s) return "";
    s = s.replace(/^whatsapp:/i, "").trim();
    if (!s.includes("@")) {
      if (/^\\d{5,}$/.test(s)) return s + "@c.us";
      return s;
    }
    const parts = s.split("@");
    const user = parts[0] || "";
    const server = parts[1] || "";
    if (!user) return s;
    if (server === "s.whatsapp.net" || server === "c.us") return user + "@c.us";
    if (server === "g.us") return user + "@g.us";
    if (server === "lid") return user + "@lid";
    return user + "@" + server;
  };
  const waIdsEqual = (a, b) => {
    const na = normalizeWaId(a);
    const nb = normalizeWaId(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const ua = na.split("@")[0] || "";
    const ub = nb.split("@")[0] || "";
    if (ua && ub && ua === ub) {
      const sa = na.split("@")[1] || "";
      const sb = nb.split("@")[1] || "";
      if ((sa === "c.us" || !sa) && (sb === "c.us" || !sb)) return true;
    }
    return false;
  };

  const serializedId = (value) => {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      const user = typeof value.user === "string" ? value.user : "";
      const server = typeof value.server === "string" ? value.server : "";
      const direct =
        value._serialized
        || value._id
        || (user && server ? (user + "@" + server) : "")
        || (user && /^\\d+$/.test(user) ? (user + "@c.us") : "")
        || user
        || server;
      if (typeof direct === "string" && direct) return direct;
      if (value.id && value.id !== value) {
        const nested = serializedId(value.id);
        if (nested) return nested;
      }
      if (typeof value.toString === "function") {
        const str = String(value);
        if (str && str !== "[object Object]") return str;
      }
    }
    return "";
  };
  const esc = (v) => String(v || "").replace(/[<>&]/g, "");
  const ensureStyle = () => {
    // 每次刷新 CSS：纯色不透明遮罩，避免半透明透出聊天内容；已注入页也能热更新样式。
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
  const resolveActiveChat = () => {
    try {
      const collections = (typeof w.require === "function") ? w.require("WAWebCollections") : null;
      const Chat = (collections && collections.Chat) || (w.Store && w.Store.Chat);
      if (!Chat) return null;
      if (typeof Chat.getActive === "function") {
        const active = Chat.getActive();
        if (active) return active;
      }
      const models = typeof Chat.getModelsArray === "function"
        ? Chat.getModelsArray()
        : (typeof Chat.getModels === "function" ? Chat.getModels() : (Chat.models || []));
      if (Array.isArray(models)) {
        for (let i = models.length - 1; i >= 0; i--) {
          const m = models[i];
          if (m && (m.active === true || m.__x_active === true)) return m;
        }
      }
      try {
        const cmd = w.require("WAWebCmd");
        if (cmd && cmd.Cmd && cmd.Cmd.chat) return cmd.Cmd.chat;
        if (cmd && cmd.Cmd && cmd.Cmd.currentChat) return cmd.Cmd.currentChat;
      } catch (e) {}
    } catch (e) {}
    return null;
  };
  const lockComposer = (locked) => {
    try {
      const els = document.querySelectorAll('#main footer [contenteditable="true"], #main [data-testid="conversation-compose-box-input"]');
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (!(el instanceof HTMLElement)) continue;
        if (locked) {
          el.setAttribute("contenteditable", "false");
          el.setAttribute("data-hx-takeover-locked", "1");
          el.style.pointerEvents = "none";
          el.style.opacity = "0.45";
        } else if (el.getAttribute("data-hx-takeover-locked") === "1") {
          el.setAttribute("contenteditable", "true");
          el.removeAttribute("data-hx-takeover-locked");
          el.style.pointerEvents = "";
          el.style.opacity = "";
        }
      }
    } catch (e) {}
  };
  const removeOverlay = () => {
    const el = document.getElementById(OVERLAY_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  };
  const removeBanner = () => {
    const el = document.getElementById(BANNER_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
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
    const chat = resolveActiveChat();
    const conversationId = serializedId(chat && chat.id) || serializedId(chat);
    if (!conversationId) {
      removeOverlay();
      removeBanner();
      lockComposer(false);
      store.lastKey = "";
      return { ok: true, shown: false, reason: "no_active_chat" };
    }
    let match = null;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t) continue;
      if (waIdsEqual(t.conversation_id, conversationId)) { match = t; break; }
      if (t.peer_account && waIdsEqual(t.peer_account, conversationId)) { match = t; break; }
    }
    if (!match) {
      removeOverlay();
      removeBanner();
      lockComposer(false);
      store.lastKey = conversationId + "|none";
      return { ok: true, shown: false, reason: "no_match", id_len: String(conversationId).length };
    }
    const role = match.role === "admin" ? "admin" : "target";
    const key = conversationId + "|" + role + "|" + (match.session_id || "");
    const main = document.querySelector("#main");
    if (!main) return { ok: false, reason: "main_missing" };
    const cs = window.getComputedStyle(main);
    if (cs.position === "static") main.style.position = "relative";

    if (role === "admin") {
      removeOverlay();
      lockComposer(false);
      let banner = document.getElementById(BANNER_ID);
      if (!banner) {
        banner = document.createElement("div");
        banner.id = BANNER_ID;
        banner.setAttribute("data-hx-ui", "1");
        main.appendChild(banner);
      }
      if (store.lastKey !== key) {
        const peer = match.peer_name ? (" · " + esc(match.peer_name)) : "";
        banner.textContent = "当前会话已接管" + peer + "（你正在接管此聊天）";
        store.lastKey = key;
      }
      return { ok: true, shown: true, role: "admin", conversation_id: conversationId };
    }

    // target：立即遮挡 + 锁输入
    removeBanner();
    lockComposer(true);
    let el = document.getElementById(OVERLAY_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = OVERLAY_ID;
      el.setAttribute("data-hx-ui", "1");
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-live", "assertive");
      // 同步阻断下层事件（含尚未合成的 pointer）
      el.addEventListener("mousedown", (ev) => { ev.preventDefault(); ev.stopPropagation(); }, true);
      el.addEventListener("keydown", (ev) => { ev.preventDefault(); ev.stopPropagation(); }, true);
      el.addEventListener("paste", (ev) => { ev.preventDefault(); ev.stopPropagation(); }, true);
      main.appendChild(el);
    }
    if (store.lastKey !== key) {
      const by = match.by_username || "管理员";
      const peer = match.peer_name || "";
      const since = match.since ? new Date(match.since).toLocaleString() : "";
      el.innerHTML =
        '<div class="hx-takeover-card">' +
          '<p class="hx-takeover-title">' + "当前会话已被接管" + '</p>' +
          '<p class="hx-takeover-sub">' + "管理员 " + '<b>' + esc(by) + '</b>' + " 正在接管此聊天" +
            (peer ? "（" + esc(peer) + "）" : "") +
            "。请切换其他会话继续工作；解除后可恢复。" +
            (since ? "<br/>" + "开始时间：" + esc(since) : "") +
          "</p>" +
        "</div>";
      store.lastKey = key;
    }
    return { ok: true, shown: true, role: "target", conversation_id: conversationId };
  };

  if (!store.installed) {
    store.installed = true;
    const onEarly = () => { try { tick(); } catch (e) {} };
    // capture 阶段尽早响应切聊（点击/键盘），缩小发送窗口
    document.addEventListener("pointerdown", onEarly, true);
    document.addEventListener("mousedown", onEarly, true);
    document.addEventListener("click", onEarly, true);
    document.addEventListener("keydown", onEarly, true);
    try {
      const root = document.querySelector("#app") || document.body;
      if (root && typeof MutationObserver === "function") {
        const mo = new MutationObserver(onEarly);
        mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "data-id", "class"] });
        store.mo = mo;
      }
    } catch (e) {}
    store.timer = setInterval(onEarly, 200);
    store.onEarly = onEarly;
  }

  return tick();
})()
`);
}

export function buildTakeoverMaskClearInjection(): string {
  return `(() => {
    const w = window;
    const STORE = "__hxTakeoverMaskV2";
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
    const overlay = document.getElementById("hx-takeover-mask-overlay");
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    const banner = document.getElementById("hx-takeover-admin-banner");
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    try {
      document.querySelectorAll('[data-hx-takeover-locked="1"]').forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        el.setAttribute("contenteditable", "true");
        el.removeAttribute("data-hx-takeover-locked");
        el.style.pointerEvents = "";
        el.style.opacity = "";
      });
    } catch (e) {}
    return { ok: true, cleared: true };
  })()`;
}
