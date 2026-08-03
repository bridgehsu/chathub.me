/**
 * Telegram Presence 快照：供 POST /presence/tg/heartbeat。
 * 仅上报账号标识与会话 id/名称，不含聊天正文。
 */

export interface TgPresenceChat {
  conversation_id: string;
  chat_type: "direct" | "group";
  peer_account?: string;
  peer_name?: string;
}

export interface TgPresenceSnapshot {
  ok: boolean;
  reason?: string;
  self_account?: string;
  self_name?: string;
  chats?: TgPresenceChat[];
}

/** 在 TG WebContents 中执行，返回 Presence 快照。 */
export function buildTgPresenceSnapshotInjection(): string {
  return String.raw`
(() => {
  const w = window;
  const MAX_CHATS = 40;
  const selfAccount = () => {
    try {
      const auth = w.appImManager?.apiManager?.userAuth
        || w.appUsersManager?.getSelf?.()
        || null;
      const id = auth?.id || auth?.userId || auth?.user_id;
      if (id != null && String(id)) return { account: "tg:" + String(id), name: "" };
    } catch (e) {}
    try {
      const me = w.appUsersManager?.getSelf?.();
      if (me && (me.id || me.user_id)) {
        return {
          account: "tg:" + String(me.id || me.user_id),
          name: String(me.first_name || me.firstName || me.username || "").slice(0, 64)
        };
      }
    } catch (e) {}
    try {
      const raw = localStorage.getItem("user_auth") || localStorage.getItem("user") || "";
      if (raw) {
        const parsed = JSON.parse(raw);
        const id = parsed?.id || parsed?.userId || parsed?.user_id || parsed?.dcID;
        if (id != null && String(id) && String(id).length < 32) {
          return { account: "tg:" + String(id), name: String(parsed?.first_name || parsed?.username || "").slice(0, 64) };
        }
      }
    } catch (e) {}
    try {
      const keys = Object.keys(localStorage);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (!/user_auth|account|userid/i.test(k)) continue;
        const v = localStorage.getItem(k) || "";
        const m = v.match(/"id"\s*:\s*"?(\d{5,})"?/);
        if (m) return { account: "tg:" + m[1], name: "" };
      }
    } catch (e) {}
    const el = document.querySelector(".profile-name, .my-profile .peer-title, .AccountTab .peer-title, .sidebar-tools-button .peer-title");
    const name = (el?.textContent || "").trim().slice(0, 64);
    if (name) return { account: "tg_name:" + name, name };
    return { account: "", name: "" };
  };
  const readChatlist = () => {
    const chats = [];
    const cells = document.querySelectorAll(
      ".chatlist-chat, #column-left .chatlist a, .chatlist .ListItem, .chatlist-chat-wrap"
    );
    const seen = {};
    for (let i = 0; i < cells.length && chats.length < MAX_CHATS; i++) {
      const el = cells[i];
      const peer =
        el.getAttribute("data-peer-id")
        || el.getAttribute("data-chat-id")
        || el.querySelector("[data-peer-id]")?.getAttribute("data-peer-id")
        || "";
      if (!peer || seen[peer]) continue;
      seen[peer] = 1;
      const titleEl =
        el.querySelector(".peer-title")
        || el.querySelector(".dialog-title")
        || el.querySelector(".row-title");
      const title = (titleEl?.textContent || "").trim().slice(0, 120);
      const isGroup =
        el.classList.contains("is-group")
        || el.classList.contains("chat-type-group")
        || peer.startsWith("-");
      chats.push({
        conversation_id: peer,
        chat_type: isGroup ? "group" : "direct",
        peer_account: peer.startsWith("tg:") ? peer : ("tg_peer:" + peer),
        peer_name: title || undefined
      });
    }
    const active =
      document.querySelector(".chat.active")
      || document.querySelector("#column-center .chat");
    const activePeer =
      active?.getAttribute("data-peer-id")
      || active?.getAttribute("data-chat-id")
      || "";
    if (activePeer && !seen[activePeer]) {
      const title =
        (document.querySelector(".sidebar-header .peer-title, .chat-info .peer-title")?.textContent || "")
          .trim()
          .slice(0, 120);
      chats.unshift({
        conversation_id: activePeer,
        chat_type: activePeer.startsWith("-") ? "group" : "direct",
        peer_account: "tg_peer:" + activePeer,
        peer_name: title || undefined
      });
    }
    return chats.slice(0, MAX_CHATS);
  };
  const self = selfAccount();
  if (!self.account) {
    return { ok: false, reason: "self_account_unavailable", chats: [] };
  }
  return {
    ok: true,
    self_account: self.account,
    self_name: self.name || undefined,
    chats: readChatlist()
  };
})()
`;
}
