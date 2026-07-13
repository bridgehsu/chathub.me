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
  if (w.__hxArchiveTrace?.version === "mvp7-archive-v1") return { installed: true, reused: true, queue_size: w.__hxArchiveTrace.queue.length };
  const state = { version: "mvp7-archive-v1", queue: [], installed_at: new Date().toISOString(), attached: false };
  w.__hxArchiveTrace = state;

  const serializedId = (value) => {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") return value._serialized || value.id || "";
    return "";
  };
  const readString = (value) => typeof value === "string" ? value : "";
  const readNumber = (value) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const readBoolean = (value) => value === true;
  const getSelf = () => {
    const conn = w.Store?.Conn || {};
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
    const idGroup = groupIdFromMessageId(serializedId(msg.id));
    if (idGroup) return idGroup;
    const from = serializedId(msg.from) || readString(msg.from);
    const to = serializedId(msg.to) || readString(msg.to);
    if (from.endsWith("@g.us")) return from;
    if (to.endsWith("@g.us")) return to;
    return readBoolean(msg.fromMe) ? to : from;
  };
  const readChat = (chatId) => {
    const chat = chatId ? w.Store?.Chat?.get?.(chatId) : undefined;
    const participants = chat?.participants;
    return {
      title: readString(chat?.name) || readString(chat?.formattedTitle) || readString(chat?.contact?.name),
      memberCount: Array.isArray(participants) ? participants.length : undefined,
      creator: serializedId(chat?.groupMetadata?.owner) || serializedId(chat?.owner),
      creatorName: readString(chat?.groupMetadata?.owner?.pushname) || ""
    };
  };
  const enqueue = (event) => {
    state.queue.push({ ...event, capturedAt: new Date().toISOString() });
    if (state.queue.length > 1000) state.queue.splice(0, state.queue.length - 1000);
  };
  const normalizeMessage = (input) => {
    const model = typeof w.WWebJS?.getMessageModel === "function" ? w.WWebJS.getMessageModel(input) : input;
    const msg = model && typeof model === "object" ? model : {};
    const id = serializedId(msg.id);
    const chatId = resolveChatId(msg);
    const from = serializedId(msg.from) || readString(msg.from);
    const to = serializedId(msg.to) || readString(msg.to);
    const author = serializedId(msg.author) || readString(msg.author);
    const self = getSelf();
    const chat = chatId.endsWith("@g.us") ? readChat(chatId) : {};
    return {
      id,
      chatId,
      from,
      to,
      author,
      fromMe: readBoolean(msg.fromMe) || readBoolean(msg.id?.fromMe),
      body: readString(msg.body) || readString(msg.caption) || readString(msg.conversation),
      type: readString(msg.type) || "chat",
      timestamp: readNumber(msg.timestamp) ?? readNumber(msg.t),
      isGroup: chatId.endsWith("@g.us"),
      groupName: chat.title || "",
      selfAccount: self.account,
      selfName: self.name,
      peerName: readString(msg.senderObj?.pushname) || readString(msg.senderObj?.name) || readString(msg.contact?.pushname)
    };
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
    if (typeof w.Store?.Msg?.on !== "function") return false;
    w.Store.Msg.on("add", (msg) => {
      if (msg?.isNewMsg !== true) return;
      if (msg.type === "ciphertext") return;
      const message = normalizeMessage(msg);
      enqueue({ kind: "message", event: "created", message });
      enqueueGroupFromMessage(message);
    });
    w.Store.Msg.on("change:body", (msg) => {
      const message = normalizeMessage(msg);
      if (!message.id) return;
      enqueue({ kind: "message", event: "updated", message });
    });
    w.Store.Msg.on("change:type", (msg) => {
      const message = normalizeMessage(msg);
      if (!message.id) return;
      enqueue({ kind: "message", event: "updated", message });
    });
    if (typeof w.Store?.Chat?.on === "function") {
      const emitGroup = (chat) => {
        const groupId = serializedId(chat?.id) || readString(chat?.id);
        if (!groupId.endsWith("@g.us")) return;
        const c = readChat(groupId);
        enqueue({
          kind: "group",
          event: "updated",
          group: { groupId, title: c.title, creator: c.creator, creatorName: c.creatorName, memberCount: c.memberCount, updatedAt: new Date().toISOString() }
        });
      };
      w.Store.Chat.on("change:name", emitGroup);
      w.Store.Chat.on("change:participants", emitGroup);
      w.Store.Chat.on("remove", (chat) => {
        const groupId = serializedId(chat?.id) || readString(chat?.id);
        if (!groupId.endsWith("@g.us")) return;
        enqueue({ kind: "group", event: "dissolved", group: { groupId, dissolvedAt: new Date().toISOString() } });
      });
    }
    state.attached = true;
    return true;
  };
  if (!attach()) {
    state.interval = w.setInterval(() => {
      if (attach() && state.interval) w.clearInterval(state.interval);
    }, 1000);
  }
  return { installed: true, reused: false, attached: state.attached, queue_size: state.queue.length };
})()
`;

const DRAIN_INJECTION = String.raw`
(() => {
  const state = window.__hxArchiveTrace;
  if (!state?.queue) return [];
  return state.queue.splice(0, 200);
})()
`;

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
    const result = await this.wc.executeJavaScript(TRACE_INJECTION, true) as { installed?: boolean };
    this.installed = result?.installed === true;
    this.status.installed = this.installed;
  }

  private async drain(): Promise<void> {
    if (this.syncing || !this.wc || !this.config || this.wc.isDestroyed()) return;
    this.syncing = true;
    try {
      if (!this.installed) await this.install();
      const drained = await this.wc.executeJavaScript(DRAIN_INJECTION, true) as RawTraceEvent[];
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
    return fetch(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.accessToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify(body)
    });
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
    const selfAccount = message.selfAccount || (message.fromMe ? message.from : message.to) || "";
    const peerAccount = isGroup ? (message.author || message.from || "") : (message.fromMe ? message.to : message.from) || "";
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
      peer_name: message.peerName || undefined,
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
    const path = event === "dissolved" ? "/archive/groups/dissolve" : "/archive/groups";
    const body = event === "dissolved"
      ? { group_id: group.groupId, dissolved_at: group.dissolvedAt || new Date().toISOString() }
      : {
          env_id: config.accountEnvId,
          platform: "whatsapp",
          group_id: group.groupId,
          title: group.title || undefined,
          creator: group.creator || undefined,
          creator_name: group.creatorName || undefined,
          member_count: group.memberCount,
          event: event === "created" ? "created" : "updated",
          created_at: group.createdAt,
          updated_at: group.updatedAt || new Date().toISOString()
        };
    const res = await this.post(path, body);
    if (!res.ok && !(event === "dissolved" && res.status === 404)) throw new Error(`archive_group_failed:${res.status}`);
    if (res.ok) {
      this.syncedGroupRefs.set(group.groupId, key);
      this.status.synced_group_count++;
    }
  }
}

