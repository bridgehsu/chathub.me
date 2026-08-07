/** 读取 WA/TG 当前激活会话（仅 id + 展示名，不含聊天正文）。 */

export function buildWaActiveConversationInjection(): string {
  return `(() => {
    const w = window;
    const serializedId = (value) => {
      if (!value) return "";
      if (typeof value === "string") return value;
      if (typeof value === "object") {
        const user = typeof value.user === "string" ? value.user : "";
        const server = typeof value.server === "string" ? value.server : "";
        const direct = value._serialized || value._id || (user && server ? (user + "@" + server) : "") || user || server;
        if (typeof direct === "string" && direct) return direct;
      }
      return "";
    };
    let chat = null;
    try {
      const collections = (typeof w.require === "function") ? w.require("WAWebCollections") : null;
      const Chat = (collections && collections.Chat) || (w.Store && w.Store.Chat);
      if (Chat && typeof Chat.getActive === "function") chat = Chat.getActive();
      if (!chat && Chat && typeof Chat.getModelsArray === "function") {
        const models = Chat.getModelsArray();
        for (let i = models.length - 1; i >= 0; i--) {
          if (models[i] && (models[i].active === true || models[i].__x_active === true)) { chat = models[i]; break; }
        }
      }
    } catch (e) {}
    const conversationId = serializedId(chat && chat.id) || serializedId(chat);
    if (!conversationId) return { ok: false, reason: "no_active_chat" };
    const attrs = chat && (chat.attributes || chat.__x_attributes) || {};
    const title = String(chat.formattedTitle || chat.name || attrs.subject || chat.contact?.name || chat.contact?.pushname || "").trim();
    const isGroup = !!(chat && (chat.isGroup || chat.__x_isGroup)) || /@g\.us$/i.test(conversationId) || /@newsletter$/i.test(conversationId);
    return { ok: true, conversation_id: conversationId, peer_name: title || null, chat_type: isGroup ? "group" : "direct" };
  })()`;
}

export function buildTgActiveConversationInjection(): string {
  return `(() => {
    const w = window;
    const resolveActiveChatId = () => {
      try {
        const fromMgr = (w.appImManager && w.appImManager.chat && w.appImManager.chat.peerId) || (w.appImManager && w.appImManager.peerId) || (w.rootScope && w.rootScope.peerId) || null;
        if (fromMgr != null && String(fromMgr).trim()) return String(fromMgr).trim();
      } catch (e) {}
      const chat = document.querySelector(".chat.tabs-tab.active") || document.querySelector(".chat.active") || document.querySelector("#column-center .chat") || document.querySelector(".chat");
      return String((chat && (chat.getAttribute("data-peer-id") || chat.getAttribute("data-chat-id"))) || "").trim();
    };
    const peerName = () => {
      const el = document.querySelector("#column-center .sidebar-header .peer-title") || document.querySelector("#column-center .chat-info .peer-title") || document.querySelector(".sidebar-header .peer-title") || document.querySelector(".chat-info .peer-title") || document.querySelector("#column-center .peer-title");
      return ((el && el.textContent) || "").trim().replace(/\\s+/g, " ").slice(0, 120);
    };
    const conversationId = resolveActiveChatId();
    if (!conversationId) return { ok: false, reason: "no_active_chat" };
    const isGroup = conversationId.charAt(0) === "-" || Number(conversationId) < 0;
    return { ok: true, conversation_id: conversationId, peer_name: peerName() || null, chat_type: isGroup ? "group" : "direct" };
  })()`;
}
