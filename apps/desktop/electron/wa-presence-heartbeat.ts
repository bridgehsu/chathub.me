/**
 * WhatsApp 会话 Presence 快照：供 POST /presence/wa/heartbeat。
 * 采集本机号 + 当前激活会话（优先）及近期/未读会话列表。
 */

export interface WaPresenceChat {
  conversation_id: string;
  chat_type: "direct" | "group";
  peer_account?: string;
  peer_name?: string;
}

export interface WaPresenceAccount {
  env_id?: string;
  self_account: string;
  chats: WaPresenceChat[];
}

export interface WaPresenceSnapshot {
  ok: boolean;
  reason?: string;
  self_account?: string;
  self_name?: string;
  chats?: WaPresenceChat[];
  has_require?: boolean;
  has_store?: boolean;
  has_conn?: boolean;
}

/** 在 WA WebContents 中执行，返回 Presence 快照（不含聊天正文）。 */
export function buildWaPresenceSnapshotInjection(): string {
  return String.raw`
(() => {
  const w = window;
  const MAX_CHATS = 40;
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
        || (user && /^\d+$/.test(user) ? (user + "@c.us") : "")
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
  const readString = (value) => typeof value === "string" ? value : "";
  const getCollections = () => {
    try {
      if (typeof w.require === "function") return w.require("WAWebCollections");
    } catch (e) {}
    return null;
  };
  const getSelf = () => {
    // 与 archive-trace 一致：优先 Store.Conn；新版 WA 再用 Pn/Lid User。
    try {
      const conn = w.Store?.Conn;
      if (conn) {
        const account =
          serializedId(conn.wid)
          || serializedId(conn.me)
          || serializedId(conn.meUser)
          || readString(conn.user);
        if (account) {
          return {
            account,
            name: readString(conn.pushname) || readString(conn.name)
          };
        }
      }
    } catch (e) {}
    try {
      if (typeof w.require === "function") {
        const me = w.require("WAWebUserPrefsMeUser");
        const candidates = [
          me.getMaybeMePnUser?.(),
          me.getMePnUser?.(),
          me.getMaybeMeUser?.(),
          me.getMeUser?.(),
          me.getMaybeMeLidUser?.(),
          me.getMeLidUser?.()
        ];
        for (let i = 0; i < candidates.length; i++) {
          const account = serializedId(candidates[i]);
          if (account) {
            return { account, name: readString(me.getPushname?.()) };
          }
        }
      }
    } catch (e) {}
    try {
      const collections = getCollections();
      const Contact = collections?.Contact || w.Store?.Contact;
      const meContact = typeof Contact?.getMeContact === "function" ? Contact.getMeContact() : null;
      const account = serializedId(meContact?.id) || serializedId(meContact);
      if (account) {
        return {
          account,
          name: readString(meContact?.name) || readString(meContact?.pushname)
        };
      }
    } catch (e) {}
    return { account: "", name: "" };
  };
  const chatModels = () => {
    const collections = getCollections();
    const Chat = collections?.Chat || w.Store?.Chat;
    if (!Chat) return [];
    if (typeof Chat.getModelsArray === "function") return Chat.getModelsArray() || [];
    if (typeof Chat.getModels === "function") return Chat.getModels() || [];
    return Chat.models || [];
  };
  const resolveActiveChat = () => {
    const collections = getCollections();
    const Chat = collections?.Chat || w.Store?.Chat;
    if (!Chat) return null;
    if (typeof Chat.getActive === "function") {
      const active = Chat.getActive();
      if (active) return active;
    }
    const models = chatModels();
    for (let i = models.length - 1; i >= 0; i--) {
      const m = models[i];
      if (m && (m.active === true || m.__x_active === true)) return m;
    }
    try {
      const cmd = w.require("WAWebCmd");
      if (cmd?.Cmd?.chat) return cmd.Cmd.chat;
      if (cmd?.Cmd?.currentChat) return cmd.Cmd.currentChat;
    } catch (e) {}
    return null;
  };
  const toChatRow = (chat) => {
    if (!chat) return null;
    const conversationId = serializedId(chat.id) || serializedId(chat);
    if (!conversationId) return null;
    if (conversationId === "status@broadcast") return null;
    const isGroup = conversationId.endsWith("@g.us") || chat.isGroup === true || chat.__x_isGroup === true;
    const attrs = chat.attributes && typeof chat.attributes === "object" ? chat.attributes : {};
    const meta = chat.groupMetadata || attrs.groupMetadata || {};
    const title =
      readString(chat.formattedTitle)
      || readString(chat.__x_formattedTitle)
      || readString(attrs.formattedTitle)
      || readString(chat.name)
      || readString(chat.__x_name)
      || readString(attrs.name)
      || readString(meta.subject)
      || readString(chat.contact?.name)
      || readString(chat.contact?.pushname)
      || "";
    const peerAccount = isGroup
      ? conversationId
      : (serializedId(chat.contact?.id) || conversationId);
    const peerName = isGroup ? (title || undefined) : (title || undefined);
    return {
      conversation_id: conversationId,
      chat_type: isGroup ? "group" : "direct",
      peer_account: peerAccount || undefined,
      peer_name: peerName || undefined,
      _unread: Number(chat.unreadCount || chat.__x_unreadCount || attrs.unreadCount || 0) || 0,
      _active: chat.active === true || chat.__x_active === true
    };
  };

  const self = getSelf();
  if (!self.account) {
    return {
      ok: false,
      reason: "self_account_missing",
      has_require: typeof w.require === "function",
      has_store: !!w.Store,
      has_conn: !!(w.Store && w.Store.Conn)
    };
  }

  const seen = new Set();
  const chats = [];
  const pushChat = (row) => {
    if (!row || seen.has(row.conversation_id)) return;
    seen.add(row.conversation_id);
    chats.push({
      conversation_id: row.conversation_id,
      chat_type: row.chat_type,
      peer_account: row.peer_account,
      peer_name: row.peer_name
    });
  };

  const active = toChatRow(resolveActiveChat());
  if (active) pushChat(active);

  const models = chatModels().slice();
  models.sort((a, b) => {
    const ua = Number(a?.unreadCount || a?.__x_unreadCount || 0);
    const ub = Number(b?.unreadCount || b?.__x_unreadCount || 0);
    if (ua !== ub) return ub - ua;
    return 0;
  });
  for (const m of models) {
    if (chats.length >= MAX_CHATS) break;
    pushChat(toChatRow(m));
  }

  return {
    ok: true,
    self_account: self.account,
    self_name: self.name || undefined,
    chats
  };
})()
`;
}
