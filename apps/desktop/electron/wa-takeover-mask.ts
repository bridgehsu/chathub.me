/**
 * 会话级接管遮罩：仅当当前激活聊匹配被接管 conversation_id 时覆盖 #main。
 * 切换其他会话自动移除，不影响侧栏与其它聊天。
 */

export interface TakeoverMaskTarget {
  conversation_id: string;
  by_username?: string;
  peer_name?: string;
  chat_type?: string;
  since?: string;
}

export function buildTakeoverMaskApplyInjection(targets: TakeoverMaskTarget[]): string {
  const payload = JSON.stringify(targets);
  return `
(() => {
  const targets = ${payload};
  const OVERLAY_ID = "hx-takeover-mask-overlay";
  const STYLE_ID = "hx-takeover-mask-style";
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
  const ensureStyle = () => {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.setAttribute("data-hx-ui", "1");
    s.textContent =
      "#" + OVERLAY_ID + "{position:absolute;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(12,18,28,.72);backdrop-filter:blur(2px);pointer-events:auto;}" +
      "#" + OVERLAY_ID + " .hx-takeover-card{max-width:360px;margin:16px;padding:20px 22px;border-radius:12px;background:#111827;color:#f3f4f6;border:1px solid #374151;box-shadow:0 12px 40px rgba(0,0,0,.35);font:14px/1.5 system-ui,-apple-system,sans-serif;text-align:center;}" +
      "#" + OVERLAY_ID + " .hx-takeover-title{font-size:16px;font-weight:600;margin:0 0 8px;color:#fbbf24;}" +
      "#" + OVERLAY_ID + " .hx-takeover-sub{margin:0;color:#d1d5db;font-size:13px;}";
    (document.head || document.documentElement).appendChild(s);
  };
  const removeOverlay = () => {
    const el = document.getElementById(OVERLAY_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  };
  const resolveActiveChat = () => {
    try {
      const collections = (typeof window.require === "function") ? window.require("WAWebCollections") : null;
      const Chat = (collections && collections.Chat) || (window.Store && window.Store.Chat);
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
        const cmd = window.require("WAWebCmd");
        if (cmd && cmd.Cmd && cmd.Cmd.chat) return cmd.Cmd.chat;
        if (cmd && cmd.Cmd && cmd.Cmd.currentChat) return cmd.Cmd.currentChat;
      } catch (e) {}
    } catch (e) {}
    return null;
  };
  const esc = (v) => String(v || "").replace(/[<>&]/g, "");
  if (!Array.isArray(targets) || targets.length === 0) {
    removeOverlay();
    return { ok: true, shown: false, reason: "no_targets" };
  }
  const chat = resolveActiveChat();
  const conversationId = serializedId(chat && chat.id) || serializedId(chat);
  if (!conversationId) {
    removeOverlay();
    return { ok: true, shown: false, reason: "no_active_chat" };
  }
  let match = null;
  for (let t = 0; t < targets.length; t++) {
    const tid = targets[t] && targets[t].conversation_id;
    if (tid && tid === conversationId) { match = targets[t]; break; }
  }
  if (!match) {
    removeOverlay();
    return { ok: true, shown: false, conversation_id: conversationId };
  }
  ensureStyle();
  const main = document.querySelector("#main");
  if (!main) {
    removeOverlay();
    return { ok: false, reason: "main_missing" };
  }
  const cs = window.getComputedStyle(main);
  if (cs.position === "static") main.style.position = "relative";
  let el = document.getElementById(OVERLAY_ID);
  if (!el) {
    el = document.createElement("div");
    el.id = OVERLAY_ID;
    el.setAttribute("data-hx-ui", "1");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-live", "polite");
    main.appendChild(el);
  }
  const by = match.by_username || "管理员";
  const peer = match.peer_name || "";
  const since = match.since ? new Date(match.since).toLocaleString() : "";
  el.innerHTML =
    '<div class="hx-takeover-card">' +
      '<p class="hx-takeover-title">当前会话已被接管</p>' +
      '<p class="hx-takeover-sub">管理员 <b>' + esc(by) + "</b> 正在接管此聊天" +
        (peer ? "（" + esc(peer) + "）" : "") +
        "。请切换其他会话继续工作；解除后可恢复。" +
        (since ? "<br/>开始时间：" + esc(since) : "") +
      "</p>" +
    "</div>";
  return { ok: true, shown: true, conversation_id: conversationId };
})()
`;
}

export function buildTakeoverMaskClearInjection(): string {
  return `(() => {
    const el = document.getElementById("hx-takeover-mask-overlay");
    if (el && el.parentNode) el.parentNode.removeChild(el);
    return { ok: true, cleared: true };
  })()`;
}
