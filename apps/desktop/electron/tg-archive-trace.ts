/**
 * Telegram Web 归档抓取（Phase 3）：DOM 扫描可见气泡 → POST /archive/messages。
 * 无 WA Store；指纹 tg:{mid}；正文仅入库、不进诊断日志。
 */
import type { WebContents } from "electron";
import type { ArchiveTraceConfig } from "./wa-archive-trace.js";

export type { ArchiveTraceConfig };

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

type RawTgMessage = {
  id?: string;
  chatId?: string;
  fromMe?: boolean;
  body?: string;
  type?: string;
  timestamp?: number;
  isGroup?: boolean;
  groupName?: string;
  selfAccount?: string;
  selfName?: string;
  peerAccount?: string;
  peerName?: string;
};

type WebContentsLike = Pick<WebContents, "executeJavaScript" | "isDestroyed">;

function normalizeBaseUrl(url: string): string {
  return String(url || "").replace(/\/+$/, "");
}

const TRACE_INJECTION = String.raw`
(() => {
  const w = window;
  if (w.__hxTgArchiveTrace?.version === "tg-archive-v1") {
    return { installed: true, reused: true, queue_size: w.__hxTgArchiveTrace.queue.length };
  }
  const state = {
    version: "tg-archive-v1",
    queue: [],
    seen: {},
    installed_at: new Date().toISOString(),
    scanner_started: false
  };
  w.__hxTgArchiveTrace = state;

  const peerId = () => {
    const chat =
      document.querySelector(".chat.active")
      || document.querySelector("#column-center .chat")
      || document.querySelector(".chat");
    return (
      chat?.getAttribute("data-peer-id")
      || chat?.getAttribute("data-chat-id")
      || document.querySelector(".sidebar-header")?.getAttribute("data-peer-id")
      || ""
    );
  };
  const peerName = () => {
    const el =
      document.querySelector(".sidebar-header .peer-title")
      || document.querySelector(".chat-info .peer-title")
      || document.querySelector(".topbar .peer-title")
      || document.querySelector(".chat .person-name");
    return (el?.textContent || "").trim().slice(0, 120);
  };
  const selfAccount = () => {
    try {
      const auth = w.appImManager?.apiManager?.userAuth
        || w.appUsersManager?.getSelf?.()
        || null;
      const id = auth?.id || auth?.userId || auth?.user_id;
      if (id != null && String(id)) return "tg:" + String(id);
    } catch (e) {}
    const me = document.querySelector(".profile-name, .my-profile .peer-title");
    const t = (me?.textContent || "").trim();
    return t ? ("tg_name:" + t.slice(0, 64)) : "tg:self";
  };
  const isGroupChat = () => {
    const chat = document.querySelector(".chat.active, .chat");
    if (!chat) return false;
    if (chat.classList.contains("is-group") || chat.classList.contains("chat-type-group")) return true;
    const peer = peerId();
    return peer.startsWith("-") || /chat|channel|megagroup/i.test(chat.className || "");
  };
  const bubbleType = (bubble) => {
    if (bubble.querySelector("audio, .audio, .audio-time, .voice-message")) return "voice";
    if (bubble.querySelector("video, .media-video, .video-message")) return "video";
    if (bubble.querySelector("img.media-photo, .media-photo, .attachment.photo")) return "image";
    if (bubble.querySelector(".document-container, .document, a.document-name")) return "file";
    return "text";
  };
  const bubbleBody = (bubble) => {
    const text =
      bubble.querySelector(".message .text-content")
      || bubble.querySelector(".text-content")
      || bubble.querySelector(".message .translatable-message");
    return (text?.textContent || "").trim().slice(0, 8000);
  };
  const scan = () => {
    const chatId = peerId();
    if (!chatId) return;
    const root =
      document.querySelector(".bubbles .bubbles-inner")
      || document.querySelector(".bubbles-inner")
      || document.querySelector(".bubbles");
    if (!root) return;
    const bubbles = root.querySelectorAll(".bubble[data-mid], .bubble");
    const group = isGroupChat();
    const self = selfAccount();
    const name = peerName();
    bubbles.forEach((bubble) => {
      const mid = bubble.getAttribute("data-mid") || bubble.getAttribute("data-message-id") || "";
      if (!mid) return;
      const key = chatId + "|" + mid;
      if (state.seen[key]) return;
      state.seen[key] = 1;
      const fromMe =
        bubble.classList.contains("is-out")
        || bubble.classList.contains("is-outgoing")
        || !!bubble.closest(".is-out");
      const type = bubbleType(bubble);
      const body = bubbleBody(bubble);
      if (!body && type === "text") return;
      state.queue.push({
        kind: "message",
        event: "created",
        message: {
          id: mid,
          chatId,
          fromMe,
          body: body || ("[" + type + "]"),
          type,
          timestamp: Math.floor(Date.now() / 1000),
          isGroup: group,
          groupName: group ? name || undefined : undefined,
          selfAccount: self,
          peerAccount: chatId.startsWith("tg:") ? chatId : ("tg_peer:" + chatId),
          peerName: name || undefined
        }
      });
      if (state.queue.length > 400) state.queue.splice(0, state.queue.length - 400);
    });
    const keys = Object.keys(state.seen);
    if (keys.length > 4000) {
      keys.slice(0, keys.length - 3000).forEach((k) => { delete state.seen[k]; });
    }
  };

  if (!state.scanner_started) {
    state.scanner_started = true;
    setInterval(scan, 1200);
    try {
      const mo = new MutationObserver(() => scan());
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    scan();
  }
  return { installed: true, reused: false, queue_size: state.queue.length };
})()
`;

const DRAIN_INJECTION = String.raw`
(() => {
  const state = window.__hxTgArchiveTrace;
  if (!state) return { missing: true };
  const batch = state.queue.splice(0, 80);
  return batch;
})()
`;

export class TelegramArchiveTrace {
  private wc: WebContentsLike | null = null;
  private config: ArchiveTraceConfig | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private syncing = false;
  private installed = false;
  private lastError: string | null = null;
  private pendingEvents: Array<{ kind: string; event: string; message: RawTgMessage }> = [];
  private syncedFingerprints = new Set<string>();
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
    this.lastError = null;
    this.status = {
      enabled: true,
      installed: false,
      last_error: null,
      captured_message_count: 0,
      synced_message_count: 0,
      synced_operation_count: 0,
      synced_group_count: 0,
      failed_sync_count: 0
    };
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
    this.syncedFingerprints.clear();
    this.status.enabled = false;
    this.status.installed = false;
    return this.getStatus();
  }

  getStatus(): ArchiveTraceStatus {
    return { ...this.status, installed: this.installed, last_error: this.lastError };
  }

  updateAccessToken(accessToken: string): void {
    const token = accessToken.trim();
    if (!token || !this.config) return;
    this.config = { ...this.config, accessToken: token };
  }

  private async install(): Promise<void> {
    if (!this.wc || this.wc.isDestroyed()) throw new Error("tg_view_not_ready");
    const result = (await this.wc.executeJavaScript(TRACE_INJECTION, true)) as {
      installed?: boolean;
    };
    this.installed = result?.installed === true;
    this.status.installed = this.installed;
  }

  private async drain(): Promise<void> {
    if (this.syncing || !this.wc || !this.config || this.wc.isDestroyed()) return;
    this.syncing = true;
    try {
      if (!this.installed) await this.install();
      let drained: unknown;
      try {
        drained = await this.wc.executeJavaScript(DRAIN_INJECTION, true);
      } catch (error) {
        this.lastError = `tg_archive_drain:${String(error)}`;
        this.status.failed_sync_count++;
        drained = [];
      }
      if (!Array.isArray(drained)) {
        this.installed = false;
        this.status.installed = false;
        await this.install();
        return;
      }
      const events = [
        ...this.pendingEvents,
        ...(drained as Array<{ kind: string; event: string; message: RawTgMessage }>)
      ];
      this.pendingEvents = [];
      for (const event of events) {
        try {
          if (event.kind === "message") await this.syncMessage(event.message);
        } catch (error) {
          this.lastError = String(error);
          this.status.failed_sync_count++;
          this.pendingEvents.push(event);
        }
      }
      if (this.pendingEvents.length > 300) {
        this.pendingEvents.splice(0, this.pendingEvents.length - 300);
      }
    } finally {
      this.syncing = false;
    }
  }

  private async syncMessage(message: RawTgMessage): Promise<void> {
    const config = this.config;
    if (!config || !message.chatId || !message.id) return;
    const fp = `tg:${message.id}`;
    if (this.syncedFingerprints.has(fp)) return;
    this.status.captured_message_count++;
    const body = (message.body || "").trim() || undefined;
    const item = {
      env_id: config.accountEnvId,
      platform: "telegram",
      chat_type: message.isGroup ? ("group" as const) : ("direct" as const),
      conversation_id: message.chatId,
      group_name: message.isGroup ? message.groupName || undefined : undefined,
      direction: message.fromMe ? ("out" as const) : ("in" as const),
      type: message.type || "text",
      self_account: message.selfAccount || undefined,
      self_name: message.selfName || undefined,
      peer_account: message.peerAccount || undefined,
      peer_name: message.peerName || undefined,
      body,
      fingerprint: fp,
      sent_at: message.timestamp
        ? new Date(message.timestamp * 1000).toISOString()
        : new Date().toISOString()
    };
    const res = await fetch(`${config.baseUrl}/archive/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.accessToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ items: [item] })
    });
    if (!res.ok) {
      this.lastError = `archive_http_${res.status}`;
      throw new Error(`tg_archive_message_failed:${res.status}`);
    }
    this.syncedFingerprints.add(fp);
    this.status.synced_message_count++;
    this.lastError = null;
    if (this.syncedFingerprints.size > 5000) {
      const arr = [...this.syncedFingerprints];
      this.syncedFingerprints = new Set(arr.slice(arr.length - 3500));
    }
  }
}
