import { createHash } from "node:crypto";
import type { WebContents } from "electron";

type ArchiveTraceStatus = {
  enabled: boolean;
  installed: boolean;
  last_error: string | null;
  captured_message_count: number;
  synced_message_count: number;
  synced_operation_count: number;
  synced_group_count: number;
  failed_sync_count: number;
};

export type ArchiveTraceConfig = {
  tenantId: string;
  userId: string;
  role?: string;
  accountEnvId: string;
  baseUrl: string;
  accessToken: string;
};

type RawTraceEvent =
  | { kind: "message"; event: "created" | "updated"; message: RawTraceMessage }
  | { kind: "group"; event: "created" | "updated" | "dissolved"; group: RawTraceGroup };

type RawTraceMessage = {
  id?: string;
  chatId?: string;
  from?: string;
  to?: string;
  author?: string;
  fromMe?: boolean;
  body?: string;
  type?: string;
  timestamp?: number;
  isGroup?: boolean;
  groupName?: string;
  selfAccount?: string;
  selfName?: string;
  peerName?: string;
  ack?: number;
};

type RawTraceGroup = {
  groupId?: string;
  title?: string;
  creator?: string;
  creatorName?: string;
  memberCount?: number;
  createdAt?: string;
  updatedAt?: string;
  dissolvedAt?: string;
};

type WebContentsLike = Pick<WebContents, "executeJavaScript" | "isDestroyed">;

const TRACE_INJECTION = String.raw`
(() => {
  const w = window;
  if (w.__hxArchiveTrace?.version === "mvp7-archive-v11") return { installed: true, reused: true, attached: !!w.__hxArchiveTrace.attached, queue_size: w.__hxArchiveTrace.queue.length };
  const state = { version: "mvp7-archive-v11", queue: [], seen: {}, installed_at: new Date().toISOString(), installed_unix: Math.floor(Date.now() / 1000), attached: false, scanner_started: false };
  w.__hxArchiveTrace = state;

  const serializedId = (value) => {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      const user = typeof value.user === "string" ? value.user : "";
      const server = typeof value.server === "string" ? value.server : "";
      const direct = value._serialized || value._id || (user && server ? (user + "@" + server) : "") || user || server;
      if (typeof direct === "string" && direct) return direct;
      if (value.id && value.id !== value) {
        const nested = serializedId(value.id);
        if (nested) return nested;
      }
      if (typeof value.toString === "function") {
        const str = String(value);
        if (str && str !== "[object Object]") return str;
      }
      return "";
    }
    return "";
  };
  const readString = (value) => typeof value === "string" ? value : "";
  const readNumber = (value) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const readBoolean = (value) => value === true;
  const getSelf = () => {
    let conn = w.Store?.Conn;
    if (!conn) {
      try {
        if (typeof w.require === "function") {
          const userPrefs = w.require('WAWebUserPrefsMeUser');
          conn = { wid: userPrefs.getMeUser(), pushname: userPrefs.getPushname() };
        }
      } catch (e) {}
    }
    conn = conn || {};
    return {
      account: serializedId(conn.wid) || serializedId(conn.me) || readString(conn.user),
      name: readString(conn.pushname) || readString(conn.name)
    };
  };
  const groupIdFromMessageId = (messageId) => {
    const match = String(messageId || "").match(/_(\d+@g\.us)(?:_|$)/);
    return match?.[1] || "";
  };
  const resolveChatId = (msg) => {
    const idSerialized = serializedId(msg.id);
    const idGroup = groupIdFromMessageId(idSerialized);
    if (idGroup) return idGroup;
    const directChatId =
      serializedId(msg.chatId)
      || serializedId(msg.chat?.id)
      || serializedId(msg.chat)
      || serializedId(msg.peerJid)
      || serializedId(msg.remote)
      || serializedId(msg.id?.remote);
    if (directChatId) return directChatId;
    const from = serializedId(msg.from) || readString(msg.from);
    const to = serializedId(msg.to) || readString(msg.to);
    if (from.endsWith("@g.us")) return from;
    if (to.endsWith("@g.us")) return to;
    const fromMe = readBoolean(msg.fromMe) || readBoolean(msg.id?.fromMe) || readBoolean(msg.isSentByMe);
    return fromMe ? to : from;
  };
  const countCollection = (col) => {
    if (col == null) return undefined;
    if (typeof col === "number" && Number.isFinite(col)) return col;
    if (Array.isArray(col)) return col.length;
    if (typeof col.length === "number") return col.length;
    if (typeof col.size === "number") return col.size;
    try {
      if (typeof col.getModelsArray === "function") {
        const arr = col.getModelsArray();
        if (Array.isArray(arr)) return arr.length;
      }
    } catch (e) {}
    try {
      if (typeof col.getModels === "function") {
        const arr = col.getModels();
        if (Array.isArray(arr)) return arr.length;
      }
    } catch (e) {}
    if (Array.isArray(col.models)) return col.models.length;
    if (Array.isArray(col._models)) return col._models.length;
    if (col._models && typeof col._models === "object") return Object.keys(col._models).length;
    if (col.models && typeof col.models === "object") return Object.keys(col.models).length;
    return undefined;
  };
  const resolveGroupMetadata = (chatId, chat) => {
    const attrs = chat && chat.attributes && typeof chat.attributes === "object" ? chat.attributes : {};
    let meta = chat?.groupMetadata || attrs.groupMetadata || null;
    try {
      let GM = w.Store?.GroupMetadata;
      if (!GM && typeof w.require === "function") {
        try { GM = w.require("WAWebCollections").GroupMetadata; } catch (e) {}
      }
      if (GM && typeof GM.get === "function" && chatId) {
        let gm = GM.get(chatId);
        if (!gm) {
          try {
            const wid = w.require("WAWebWidFactory").createWid(chatId);
            gm = GM.get(wid);
          } catch (e) {}
        }
        if (gm) meta = gm;
      }
    } catch (e) {}
    return meta || {};
  };
  const readMemberCount = (chatId, chat, meta) => {
    const attrs = chat && chat.attributes && typeof chat.attributes === "object" ? chat.attributes : {};
    const candidates = [
      readNumber(meta.size),
      readNumber(meta.__x_size),
      readNumber(meta.participantCount),
      readNumber(meta.__x_participantCount),
      readNumber(chat?.participantCount),
      readNumber(attrs.participantCount),
      countCollection(meta.participants),
      countCollection(chat?.participants),
      countCollection(attrs.participants),
      countCollection(meta.participants?.models),
      countCollection(chat?.groupMetadata?.participants)
    ];
    for (let i = 0; i < candidates.length; i++) {
      const n = candidates[i];
      // 未加载完时常为 0，0 不可信，跳过
      if (typeof n === "number" && n > 0) return n;
    }
    return undefined;
  };
  const readChat = (chatId) => {
    let chat;
    if (chatId) {
      const getChat = (Chat) => {
        if (!Chat || typeof Chat.get !== "function") return undefined;
        let found = Chat.get(chatId);
        if (found) return found;
        try {
          if (typeof w.require === "function") {
            const wid = w.require("WAWebWidFactory").createWid(chatId);
            found = Chat.get(wid);
          }
        } catch (e) {}
        return found;
      };
      chat = getChat(w.Store?.Chat);
      if (!chat) {
        try {
          if (typeof w.require === "function") chat = getChat(w.require("WAWebCollections").Chat);
        } catch (e) {}
      }
    }
    const attrs = chat && chat.attributes && typeof chat.attributes === "object" ? chat.attributes : {};
    const meta = resolveGroupMetadata(chatId, chat);
    const title =
      readString(chat?.formattedTitle)
      || readString(chat?.__x_formattedTitle)
      || readString(attrs.formattedTitle)
      || readString(chat?.name)
      || readString(chat?.__x_name)
      || readString(attrs.name)
      || readString(meta.subject)
      || readString(meta.__x_subject)
      || readString(chat?.contact?.name)
      || readString(chat?.contact?.pushname)
      || "";
    return {
      title,
      memberCount: readMemberCount(chatId, chat, meta),
      creator: serializedId(meta.owner) || serializedId(chat?.owner) || serializedId(attrs.owner),
      creatorName: readString(meta.owner?.pushname) || readString(meta.owner?.name) || ""
    };
  };
  const enqueue = (event) => {
    state.queue.push({ ...event, capturedAt: new Date().toISOString() });
    if (state.queue.length > 1000) state.queue.splice(0, state.queue.length - 1000);
  };
  const wasSeen = (key) => {
    if (!key) return false;
    if (state.seen[key]) return true;
    state.seen[key] = Date.now();
    const keys = Object.keys(state.seen);
    if (keys.length > 2000) keys.slice(0, keys.length - 2000).forEach((k) => { delete state.seen[k]; });
    return false;
  };
  const messageData = (input) => {
    const model = typeof w.WWebJS?.getMessageModel === "function" ? w.WWebJS.getMessageModel(input) : input;
    const raw = model && typeof model === "object" ? model : {};
    const attrs = raw.attributes && typeof raw.attributes === "object" ? raw.attributes : {};
    return { ...attrs, ...raw, id: raw.id || attrs.id };
  };
  const normalizeMessage = (input) => {
    const msg = messageData(input);
    const id =
      serializedId(msg.id)
      || serializedId(msg.key)
      || serializedId(msg.msgKey)
      || serializedId(msg.__x_id)
      || "";
    const chatId = resolveChatId(msg);
    const from = serializedId(msg.from) || readString(msg.from);
    const to = serializedId(msg.to) || readString(msg.to);
    const author = serializedId(msg.author) || readString(msg.author);
    const self = getSelf();
    const chat = chatId.endsWith("@g.us") ? readChat(chatId) : {};
    const body = readString(msg.body) || readString(msg.__x_body) || readString(msg.caption) || readString(msg.conversation) || readString(msg.text);
    const timestamp = readNumber(msg.timestamp) ?? readNumber(msg.t) ?? readNumber(msg.__x_t);
    const stableId = id || ("tmp:" + chatId + ":" + from + ":" + to + ":" + (timestamp || "0") + ":" + body.slice(0, 32));
    const headerTitle = (() => {
      if (!chatId.endsWith("@g.us")) return "";
      try {
        const el = document.querySelector("#main header span[title], #main header [data-testid='conversation-info-header-chat-title']");
        return readString(el?.getAttribute?.("title")) || readString(el?.textContent);
      } catch (e) { return ""; }
    })();
    return {
      id: stableId,
      chatId,
      from,
      to,
      author,
      fromMe: readBoolean(msg.fromMe) || readBoolean(msg.id?.fromMe) || readBoolean(msg.isSentByMe) || readBoolean(msg.self),
      body,
      type: readString(msg.type) || readString(msg.__x_type) || "chat",
      timestamp,
      isGroup: chatId.endsWith("@g.us"),
      groupName: chat.title || headerTitle || "",
      selfAccount: self.account,
      selfName: self.name,
      peerName: readString(msg.senderObj?.pushname) || readString(msg.senderObj?.name) || readString(msg.contact?.pushname),
      ack: readNumber(msg.ack)
    };
  };
  const isRecentNewMessage = (msg, message) => {
    if (!message.id || !message.chatId) return false;
    if (msg?.isNewMsg === true) return true;
    // 自己发出的消息一律采集（不要求 body/type），避免出站漏档
    if (message.fromMe === true) return true;
    if (typeof message.ack === "number" && message.ack >= 1) return true;
    if (typeof message.timestamp !== "number") return false;
    return message.timestamp >= state.installed_unix - 30;
  };
  const enqueueCreatedMessage = (msg) => {
    const data = messageData(msg);
    if (data?.type === "ciphertext") return;
    const message = normalizeMessage(msg);
    if (!isRecentNewMessage(data, message)) return;
    if (wasSeen("message:create:" + message.id)) return;
    enqueue({ kind: "message", event: "created", message });
    enqueueGroupFromMessage(message);
  };
  const enqueueGroupFromMessage = (message) => {
    if (!message.isGroup || !message.chatId) return;
    const chat = readChat(message.chatId);
    enqueue({
      kind: "group",
      event: "updated",
      group: {
        groupId: message.chatId,
        title: chat.title || message.groupName || "",
        creator: chat.creator || "",
        creatorName: chat.creatorName || "",
        memberCount: chat.memberCount,
        updatedAt: new Date().toISOString()
      }
    });
  };
  const attach = () => {
    if (state.attached) return true;
    const getStoreMsg = () => {
      if (w.Store?.Msg) return w.Store.Msg;
      try {
        if (typeof w.require === "function") return w.require('WAWebCollections').Msg;
      } catch (e) { /* ignore */ }
      return null;
    };
    const getStoreChat = () => {
      if (w.Store?.Chat) return w.Store.Chat;
      try {
        if (typeof w.require === "function") return w.require('WAWebCollections').Chat;
      } catch (e) { /* ignore */ }
      return null;
    };
    const storeMsg = getStoreMsg();
    const storeChat = getStoreChat();
    
    if (!storeMsg || typeof storeMsg.on !== "function") return false;
    
    storeMsg.on("add", enqueueCreatedMessage);
    storeMsg.on("change:ack", enqueueCreatedMessage);
    storeMsg.on("change:body", (msg) => {
      const message = normalizeMessage(msg);
      if (!message.id) return;
      if (wasSeen("message:update:" + message.id + ":" + message.body)) return;
      enqueue({ kind: "message", event: "updated", message });
    });
    storeMsg.on("change:type", (msg) => {
      const message = normalizeMessage(msg);
      if (!message.id) return;
      if (wasSeen("message:update_type:" + message.id + ":" + message.type)) return;
      enqueue({ kind: "message", event: "updated", message });
    });
    if (storeChat && typeof storeChat.on === "function") {
      const emitGroup = (chat, event) => {
        const groupId = serializedId(chat?.id) || readString(chat?.id);
        if (!groupId.endsWith("@g.us")) return;
        const c = readChat(groupId);
        const now = new Date().toISOString();
        enqueue({
          kind: "group",
          event: event || "updated",
          group: {
            groupId,
            title: c.title,
            creator: c.creator,
            creatorName: c.creatorName,
            memberCount: c.memberCount,
            createdAt: event === "created" ? now : undefined,
            updatedAt: now
          }
        });
      };
      storeChat.on("add", (chat) => {
        emitGroup(chat, "created");
        // 建群瞬间 participants/size 常未就绪，延迟补报人数
        w.setTimeout(() => emitGroup(chat, "updated"), 1200);
        w.setTimeout(() => emitGroup(chat, "updated"), 3500);
      });
      storeChat.on("change:name", (chat) => emitGroup(chat, "updated"));
      storeChat.on("change:participants", (chat) => emitGroup(chat, "updated"));
      storeChat.on("change:groupMetadata", (chat) => emitGroup(chat, "updated"));
      try {
        let GM = w.Store?.GroupMetadata;
        if (!GM && typeof w.require === "function") {
          try { GM = w.require("WAWebCollections").GroupMetadata; } catch (e) {}
        }
        if (GM && typeof GM.on === "function") {
          const emitFromMeta = (gm) => {
            const groupId = serializedId(gm?.id) || readString(gm?.id);
            if (!groupId.endsWith("@g.us")) return;
            const c = readChat(groupId);
            enqueue({
              kind: "group",
              event: "updated",
              group: {
                groupId,
                title: c.title || readString(gm.subject),
                creator: c.creator,
                creatorName: c.creatorName,
                memberCount: c.memberCount,
                updatedAt: new Date().toISOString()
              }
            });
          };
          GM.on("change:participants", emitFromMeta);
          GM.on("change:size", emitFromMeta);
          GM.on("change:subject", emitFromMeta);
        }
      } catch (e) {}
      storeChat.on("remove", (chat) => {
        const groupId = serializedId(chat?.id) || readString(chat?.id);
        if (!groupId.endsWith("@g.us")) return;
        const c = readChat(groupId);
        enqueue({
          kind: "group",
          event: "dissolved",
          group: {
            groupId,
            title: c.title,
            creator: c.creator,
            creatorName: c.creatorName,
            memberCount: c.memberCount,
            dissolvedAt: new Date().toISOString()
          }
        });
      });
    }
    state.attached = true;
    return true;
  };
  const storeMessages = () => {
    let store = w.Store?.Msg;
    if (!store) {
      try {
        if (typeof w.require === "function") store = w.require('WAWebCollections').Msg;
      } catch (e) {}
    }
    if (!store) return [];
    if (typeof store.getModelsArray === "function") return store.getModelsArray();
    if (typeof store.getModels === "function") return store.getModels();
    if (Array.isArray(store.models)) return store.models;
    if (Array.isArray(store._models)) return store._models;
    if (Array.isArray(store)) return store;
    return [];
  };
  const scanRecentMessages = () => {
    const models = storeMessages();
    if (!Array.isArray(models) || models.length === 0) return;
    const recent = models.slice(-80);
    for (const msg of recent) enqueueCreatedMessage(msg);
  };
  const startScanner = () => {
    if (state.scanner_started) return;
    state.scanner_started = true;
    scanRecentMessages();
    state.scan_interval = w.setInterval(scanRecentMessages, 1200);
  };
  if (!attach()) {
    state.interval = w.setInterval(() => {
      if (attach() && state.interval) {
        w.clearInterval(state.interval);
      }
      // 即使事件监听未挂上，也启动轮询采集，避免发送消息完全漏档
      startScanner();
    }, 1000);
  } else {
    startScanner();
  }
  // 首次立即尝试轮询（Store 可能已有消息但事件未触发）
  startScanner();
  return { installed: true, reused: false, attached: state.attached, queue_size: state.queue.length };
})()
`;

const DRAIN_INJECTION = String.raw`
(() => {
  const state = window.__hxArchiveTrace;
  if (!state?.queue) return { missing: true };
  return state.queue.splice(0, 200);
})()
`;

/** 读取当前激活会话的归档上下文（群/单聊、账户），供主进程出站兜底入库使用。 */
export function buildActiveChatArchiveContextInjection(): string {
  return String.raw`
(() => {
  const w = window;
  const serializedId = (value) => {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      const user = typeof value.user === "string" ? value.user : "";
      const server = typeof value.server === "string" ? value.server : "";
      const direct = value._serialized || value._id || (user && server ? (user + "@" + server) : "") || user || server;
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
    try {
      if (typeof w.require === "function") {
        const me = w.require("WAWebUserPrefsMeUser");
        return {
          account: serializedId(me.getMeUser?.() || me.getMaybeMeUser?.()),
          name: readString(me.getPushname?.())
        };
      }
    } catch (e) {}
    const conn = w.Store?.Conn || {};
    return {
      account: serializedId(conn.wid) || serializedId(conn.me) || readString(conn.user),
      name: readString(conn.pushname) || readString(conn.name)
    };
  };
  const resolveActiveChat = () => {
    const collections = getCollections();
    const Chat = collections?.Chat || w.Store?.Chat;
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
      if (cmd?.Cmd?.chat) return cmd.Cmd.chat;
      if (cmd?.Cmd?.currentChat) return cmd.Cmd.currentChat;
    } catch (e) {}
    const msgEl = document.querySelector("#main [data-id]");
    if (msgEl) {
      const did = msgEl.getAttribute("data-id") || "";
      const idx = did.lastIndexOf("_");
      if (idx > 0) {
        const remote = did.slice(0, idx);
        try {
          const wid = w.require("WAWebWidFactory").createWid(remote);
          const chat = Chat.get?.(wid) || Chat.get?.(remote);
          if (chat) return chat;
        } catch (e) {}
      }
    }
    return null;
  };
  const chat = resolveActiveChat();
  if (!chat) return { ok: false, reason: "active_chat_missing" };
  const conversationId = serializedId(chat.id) || serializedId(chat);
  if (!conversationId) return { ok: false, reason: "conversation_id_missing" };
  const isGroup = conversationId.endsWith("@g.us") || chat.isGroup === true || chat.__x_isGroup === true;
  const self = getSelf();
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
    || readString(meta.__x_subject)
    || readString(chat.contact?.name)
    || readString(chat.contact?.pushname)
    || "";
  // 页面标题栏兜底（当前打开会话）
  const headerTitle = (() => {
    try {
      const el = document.querySelector("#main header span[title], #main header [data-testid='conversation-info-header-chat-title']");
      return readString(el?.getAttribute?.("title")) || readString(el?.textContent);
    } catch (e) { return ""; }
  })();
  const groupName = isGroup ? (title || headerTitle || "") : "";
  const peerAccount = isGroup
    ? conversationId
    : (serializedId(chat.contact?.id) || serializedId(chat.id) || conversationId);
  const peerName = isGroup ? "" : (title || headerTitle || "");
  return {
    ok: true,
    conversation_id: conversationId,
    chat_type: isGroup ? "group" : "direct",
    group_name: groupName || undefined,
    self_account: self.account || undefined,
    self_name: self.name || undefined,
    peer_account: peerAccount || undefined,
    peer_name: peerName || undefined
  };
})()
`;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl || "http://127.0.0.1:4000").replace(/\/+$/, "");
}

function msgType(type?: string): "text" | "image" | "video" | "file" | "voice" | "emoji" | "sticker" | "system" {
  const t = (type || "chat").toLowerCase();
  if (t === "chat" || t === "text") return "text";
  if (t === "ptt" || t === "audio") return "voice";
  if (t === "document") return "file";
  if (t === "image" || t === "video" || t === "sticker") return t;
  if (t === "e2e_notification" || t === "notification") return "system";
  return "text";
}

function fingerprint(message: RawTraceMessage): string {
  if (message.id) return `wa:${message.id}`;
  return `wa:${sha256([message.chatId, message.from, message.to, message.timestamp, message.body].join("|"))}`;
}

function isoFromTimestamp(timestamp?: number): string | undefined {
  return typeof timestamp === "number" ? new Date(timestamp * 1000).toISOString() : undefined;
}

export class WhatsAppArchiveTrace {
  private wc: WebContentsLike | null = null;
  private config: ArchiveTraceConfig | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private syncing = false;
  private installed = false;
  private lastError: string | null = null;
  private pendingEvents: RawTraceEvent[] = [];
  private messageBodiesByFingerprint = new Map<string, string>();
  private syncedGroupRefs = new Map<string, string>();
  private status: ArchiveTraceStatus = {
    enabled: false,
    installed: false,
    last_error: null,
    captured_message_count: 0,
    synced_message_count: 0,
    synced_operation_count: 0,
    synced_group_count: 0,
    failed_sync_count: 0
  };

  async start(wc: WebContentsLike, config: ArchiveTraceConfig): Promise<ArchiveTraceStatus> {
    this.stop();
    this.wc = wc;
    this.config = { ...config, baseUrl: normalizeBaseUrl(config.baseUrl) };
    this.status.enabled = true;
    await this.install();
    this.timer = setInterval(() => void this.drain(), 2000);
    void this.drain();
    return this.getStatus();
  }

  stop(): ArchiveTraceStatus {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.wc = null;
    this.config = null;
    this.installed = false;
    this.pendingEvents = [];
    this.messageBodiesByFingerprint.clear();
    this.syncedGroupRefs.clear();
    this.status.enabled = false;
    this.status.installed = false;
    return this.getStatus();
  }

  getStatus(): ArchiveTraceStatus {
    return { ...this.status, installed: this.installed, last_error: this.lastError };
  }

  private async install(): Promise<void> {
    if (!this.wc || this.wc.isDestroyed()) throw new Error("wa_view_not_ready");
    const result = await this.wc.executeJavaScript(TRACE_INJECTION, true) as { installed?: boolean; attached?: boolean };
    // 轮询采集不依赖 Store.Msg.on；只要注入成功即可视为 installed
    this.installed = result?.installed === true;
    this.status.installed = this.installed;
  }

  private async drain(): Promise<void> {
    if (this.syncing || !this.wc || !this.config || this.wc.isDestroyed()) return;
    this.syncing = true;
    try {
      if (!this.installed) await this.install();
      const drained = await this.wc.executeJavaScript(DRAIN_INJECTION, true) as RawTraceEvent[] | { missing?: boolean };
      if (!Array.isArray(drained)) {
        this.installed = false;
        this.status.installed = false;
        await this.install();
        return;
      }
      const events = [...this.pendingEvents, ...(Array.isArray(drained) ? drained : [])];
      this.pendingEvents = [];
      if (events.length === 0) return;
      for (const event of events) {
        try {
          if (event.kind === "message") await this.syncMessage(event.event, event.message);
          if (event.kind === "group") await this.syncGroup(event.event, event.group);
        } catch (error) {
          this.lastError = String(error);
          this.status.failed_sync_count++;
          this.pendingEvents.push(event);
        }
      }
      if (this.pendingEvents.length > 500) this.pendingEvents.splice(0, this.pendingEvents.length - 500);
    } catch (error) {
      this.lastError = String(error);
      this.status.failed_sync_count++;
    } finally {
      this.syncing = false;
    }
  }

  private async post(path: string, body: unknown): Promise<Response> {
    const config = this.config;
    if (!config) throw new Error("archive_trace_not_configured");
    const res = await fetch(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.accessToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) this.lastError = `archive_http_${res.status}:${path}`;
    return res;
  }

  private async syncMessage(event: "created" | "updated", message: RawTraceMessage): Promise<void> {
    const config = this.config;
    if (!config || !message.chatId) return;
    const fp = fingerprint(message);
    const body = (message.body || "").trim();
    const previousBody = this.messageBodiesByFingerprint.get(fp);
    this.status.captured_message_count++;

    if (event === "updated" && previousBody != null && body && body !== previousBody) {
      const res = await this.post("/archive/operations", { fingerprint: fp, op: "edit", edited_body: body, at: new Date().toISOString() });
      if (!res.ok && res.status !== 404) throw new Error(`archive_operation_failed:${res.status}`);
      if (res.ok) {
        this.messageBodiesByFingerprint.set(fp, body);
        this.status.synced_operation_count++;
      }
      return;
    }

    if (previousBody != null) return;
    const isGroup = message.isGroup === true || message.chatId.endsWith("@g.us");
    // 群聊：对方账户用群 id；单聊：发出用 to、收到用 from。self 优先取 Conn/me。
    const selfAccount =
      message.selfAccount
      || (message.fromMe ? (message.author || message.from) : message.to)
      || "";
    const peerAccount = isGroup
      ? (message.fromMe ? message.chatId : (message.author || message.from || message.chatId))
      : ((message.fromMe ? message.to : message.from) || message.chatId || "");
    const item = {
      env_id: config.accountEnvId,
      platform: "whatsapp",
      chat_type: isGroup ? "group" : "direct",
      conversation_id: message.chatId,
      group_name: isGroup ? message.groupName || undefined : undefined,
      direction: message.fromMe ? "out" : "in",
      type: msgType(message.type),
      self_account: selfAccount || undefined,
      self_name: message.selfName || undefined,
      peer_account: peerAccount || undefined,
      peer_name: isGroup ? (message.groupName || message.peerName || undefined) : message.peerName || undefined,
      body: body || undefined,
      fingerprint: fp,
      sent_at: isoFromTimestamp(message.timestamp)
    };
    const res = await this.post("/archive/messages", { items: [item] });
    if (!res.ok) throw new Error(`archive_message_failed:${res.status}`);
    this.messageBodiesByFingerprint.set(fp, body);
    this.status.synced_message_count++;
  }

  private async syncGroup(event: "created" | "updated" | "dissolved", group: RawTraceGroup): Promise<void> {
    const config = this.config;
    if (!config || !group.groupId) return;
    const key = `${group.groupId}:${group.title || ""}:${group.memberCount ?? ""}:${event}`;
    if (this.syncedGroupRefs.get(group.groupId) === key) return;
    const occurredAt = group.dissolvedAt || group.updatedAt || group.createdAt || new Date().toISOString();

    // 契约：POST /archive/groups（建/改）+ POST /archive/groups/dissolve（解散）
    const upsertBody = {
      env_id: config.accountEnvId,
      platform: "whatsapp",
      group_id: group.groupId,
      title: group.title || undefined,
      creator: group.creator || undefined,
      creator_name: group.creatorName || undefined,
      // 0 多为未加载，不覆盖后端已有人数
      member_count: typeof group.memberCount === "number" && group.memberCount > 0 ? group.memberCount : undefined,
      event: event === "created" ? "created" : "updated",
      created_at: group.createdAt || (event === "created" ? occurredAt : undefined),
      updated_at: group.updatedAt || occurredAt
    };

    if (event === "dissolved") {
      // 解散前确保档案存在（契约 dissolve 对未知 group_id 返回 404）
      const upsertRes = await this.post("/archive/groups", upsertBody);
      if (!upsertRes.ok) throw new Error(`archive_group_upsert_failed:${upsertRes.status}`);
      const dissolveRes = await this.post("/archive/groups/dissolve", {
        group_id: group.groupId,
        dissolved_at: group.dissolvedAt || occurredAt
      });
      if (!dissolveRes.ok) throw new Error(`archive_group_dissolve_failed:${dissolveRes.status}`);
    } else {
      const res = await this.post("/archive/groups", upsertBody);
      if (!res.ok) throw new Error(`archive_group_upsert_failed:${res.status}`);
    }

    this.syncedGroupRefs.set(group.groupId, key);
    this.status.synced_group_count++;
  }
}

