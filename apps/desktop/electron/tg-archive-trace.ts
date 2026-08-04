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
  /** 最近一次 DOM 扫描诊断（不含正文） */
  last_scan_peer?: string | null;
  last_scan_bubble_count?: number;
  last_scan_queued?: number;
  last_scan_at?: string | null;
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

type RawTgGroupMember = {
  account?: string;
  displayName?: string;
  phone?: string;
  role?: string;
  isAdmin?: boolean;
};

type RawTgGroup = {
  groupId?: string;
  title?: string;
  creator?: string;
  creatorName?: string;
  memberCount?: number;
  members?: RawTgGroupMember[];
  createdAt?: string;
  updatedAt?: string;
  dissolvedAt?: string;
};

type TgTraceEvent =
  | { kind: "message"; event: string; message: RawTgMessage }
  | { kind: "group"; event: "created" | "updated" | "dissolved"; group: RawTgGroup };

type WebContentsLike = Pick<WebContents, "executeJavaScript" | "isDestroyed">;

function normalizeBaseUrl(url: string): string {
  return String(url || "").replace(/\/+$/, "");
}

const TRACE_INJECTION = String.raw`
(() => {
  const w = window;
  // v5：修复 isGroupChat 误把 .chat class 当成群（单聊进群聊）
  if (w.__hxTgArchiveTrace?.version === "tg-archive-v5") {
    try { if (typeof w.__hxTgArchiveTrace.scanNow === "function") w.__hxTgArchiveTrace.scanNow(); } catch (e) {}
    return {
      installed: true,
      reused: true,
      version: "tg-archive-v5",
      queue_size: w.__hxTgArchiveTrace.queue.length,
      last_scan_peer: w.__hxTgArchiveTrace.last_scan_peer || null,
      last_scan_bubble_count: w.__hxTgArchiveTrace.last_scan_bubble_count || 0,
      last_scan_queued: w.__hxTgArchiveTrace.last_scan_queued || 0,
      last_scan_at: w.__hxTgArchiveTrace.last_scan_at || null
    };
  }
  try { w.__hxTgArchiveTrace = null; } catch (e) {}
  const state = {
    version: "tg-archive-v5",
    queue: [],
    seen: {},
    groupSnapshots: {},
    installed_at: new Date().toISOString(),
    scanner_started: false,
    scanNow: null,
    last_scan_peer: null,
    last_scan_bubble_count: 0,
    last_scan_queued: 0,
    last_scan_at: null
  };
  w.__hxTgArchiveTrace = state;

  const ROOT_SELS = [
    "#column-center .bubbles .bubbles-inner",
    "#column-center .bubbles-inner",
    ".bubbles .bubbles-inner",
    ".bubbles-inner",
    "#column-center .bubbles",
    ".chat.tabs-tab.active .bubbles",
    ".chat.active .bubbles",
    ".chat .bubbles",
    ".bubbles",
    "#column-center"
  ];
  const BUBBLE_SELS = [
    "#column-center .bubbles-group .bubble[data-mid]",
    "#column-center .bubble[data-mid]",
    ".bubbles-group .bubble[data-mid]",
    ".bubble[data-mid]",
    ".bubbles .bubble[data-mid]",
    ".bubble:not(.service-msg):not(.service)",
    "[data-mid].bubble"
  ];
  const TEXT_SELS = [
    ".bubble-content .message .spoilers-container",
    ".bubble-content .message .text-content",
    ".bubble-content .message",
    ".message .text-content",
    ".message .spoilers-container",
    ".text-content",
    ".translatable-message",
    ".bubble-content .message .translatable-message"
  ];

  const firstHit = (root, sels) => {
    for (const s of sels) {
      try {
        const el = root.querySelector(s);
        if (el) return el;
      } catch (e) {}
    }
    return null;
  };
  const normalizePeer = (raw) => {
    const s = String(raw == null ? "" : raw).trim();
    if (!s || s === "0") return "";
    return s.startsWith("tg:") ? s : ("tg:" + s);
  };
  const peerId = () => {
    try {
      const fromMgr =
        w.appImManager?.chat?.peerId
        || w.appImManager?.peerId
        || w.appImManager?.chat?.peer
        || w.RootScope?.activePeerId
        || null;
      const n = normalizePeer(fromMgr);
      if (n) return n;
    } catch (e) {}
    const chat =
      document.querySelector(".chat.tabs-tab.active")
      || document.querySelector(".chat.active")
      || document.querySelector("#column-center .chat")
      || document.querySelector(".chat");
    const fromDom =
      chat?.getAttribute("data-peer-id")
      || chat?.getAttribute("data-chat-id")
      || document.querySelector("#column-center [data-peer-id]")?.getAttribute("data-peer-id")
      || document.querySelector(".sidebar-header")?.getAttribute("data-peer-id")
      || document.querySelector(".chatlist-chat.active, .chatlist-chat.is-active")?.getAttribute("data-peer-id")
      || "";
    return normalizePeer(fromDom);
  };
  const peerName = () => {
    const fromDom = () => {
      const el =
        document.querySelector("#column-center .sidebar-header .peer-title")
        || document.querySelector("#column-center .chat-info .peer-title")
        || document.querySelector(".chat-info-container .peer-title")
        || document.querySelector(".sidebar-header .peer-title")
        || document.querySelector(".chat-info .peer-title")
        || document.querySelector(".topbar .peer-title")
        || document.querySelector("#column-center .person-name")
        || document.querySelector(".chat .person-name")
        || document.querySelector(".top .peer-title, .top .person-name");
      return (el?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 120);
    };
    const fromManagers = () => {
      try {
        const peerKey = normalizePeerNum(peerId());
        if (peerKey == null) return "";
        const user = w.appUsersManager?.getUser?.(peerKey);
        if (user) {
          const n = [user.first_name, user.last_name].filter(Boolean).join(" ").trim()
            || (user.username ? String(user.username) : "")
            || (user.title ? String(user.title) : "");
          if (n) return n.slice(0, 120);
        }
        const chat = w.appChatsManager?.getChat?.(Math.abs(peerKey));
        const title = chat?.title ? String(chat.title).trim() : "";
        if (title) return title.slice(0, 120);
      } catch (e) {}
      return "";
    };
    return fromDom() || fromManagers();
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
  const isGroupChat = (chatId) => {
    // Telegram：正数 peer = 用户单聊；负数 = 群/超级群/频道。勿用 /chat/ 匹配 class（.chat 几乎总存在）
    const peer = String(chatId || "").replace(/^tg:/i, "").trim();
    if (/^-?\d+$/.test(peer)) return peer.startsWith("-");
    try {
      const peerKey = normalizePeerNum(chatId);
      if (peerKey != null && w.appUsersManager?.getUser?.(peerKey)) return false;
      if (peerKey != null && w.appChatsManager?.getChat?.(peerKey)) return true;
    } catch (e) {}
    const chat =
      document.querySelector(".chat.tabs-tab.active")
      || document.querySelector(".chat.active")
      || document.querySelector("#column-center .chat");
    if (chat) {
      if (
        chat.classList.contains("is-group")
        || chat.classList.contains("chat-type-group")
        || chat.classList.contains("is-channel")
        || chat.classList.contains("chat-type-channel")
        || chat.classList.contains("is-megagroup")
      ) return true;
      if (
        chat.classList.contains("is-private")
        || chat.classList.contains("chat-type-private")
        || chat.classList.contains("is-user")
        || chat.classList.contains("chat-type-user")
      ) return false;
    }
    return false;
  };
  const findBubbles = () => {
    const set = new Set();
    // 全页并集：旧逻辑在错误 root 上 break，会得到 0 气泡却显示「已注入」
    for (const sel of BUBBLE_SELS) {
      try {
        document.querySelectorAll(sel).forEach((e) => set.add(e));
      } catch (e) {}
    }
    if (!set.size) {
      const root = firstHit(document, ROOT_SELS) || document.body;
      try {
        (root || document).querySelectorAll("[data-mid], .bubble").forEach((e) => {
          const b = e.classList.contains("bubble") ? e : e.closest(".bubble");
          if (b) set.add(b);
        });
      } catch (e) {}
    }
    return Array.from(set).filter((e) => {
      if (!e || !(e instanceof Element)) return false;
      if (e.classList.contains("service") || e.closest(".bubble.service, .service-msg")) return false;
      if (e.closest(".chatlist, .sidebar-header, .chat-input, #column-left, .folders-tabs")) return false;
      if (!e.closest("#column-center, .bubbles, .chat") && !e.getAttribute("data-mid")) return false;
      return true;
    });
  };
  const bubbleTimestamp = (bubble) => {
    const raws = [
      bubble.getAttribute("data-timestamp"),
      bubble.getAttribute("data-time"),
      bubble.querySelector("[data-timestamp]")?.getAttribute("data-timestamp"),
      bubble.querySelector(".time")?.getAttribute("data-timestamp"),
      bubble.querySelector(".time")?.getAttribute("title")
    ];
    for (const raw of raws) {
      if (raw == null || raw === "") continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n > 1e9) return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
      const d = Date.parse(String(raw));
      if (Number.isFinite(d) && d > 1e11) return Math.floor(d / 1000);
    }
    return 0;
  };
  const bubbleMid = (bubble) =>
    bubble.getAttribute("data-mid")
    || bubble.getAttribute("data-message-id")
    || bubble.querySelector("[data-mid]")?.getAttribute("data-mid")
    || "";
  const bubbleText = (bubble) => {
    const el = firstHit(bubble, TEXT_SELS);
    if (!el) return "";
    const clone = el.cloneNode(true);
    clone.querySelectorAll(
      ".time, .time-inner, .message-status, .message-time, .reactions, [data-hx-tg-translation], [data-hx-tg-media-result], [data-hx-tg-media-img-btn], [data-hx-tg-media-audio-btn]"
    ).forEach((n) => n.remove());
    return (clone.textContent || "").replace(/\u200b/g, " ").replace(/\s+/g, " ").trim().slice(0, 8000);
  };
  const softMid = (peer, text, bubble) => {
    let h = 5381;
    const raw = peer + "|" + text.slice(0, 48) + "|" + (bubble.className || "");
    for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
    return "fp_" + ("00000000" + h.toString(16)).slice(-8);
  };
  const normalizePeerNum = (raw) => {
    const s = String(raw || "").replace(/^tg:/, "").trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : s;
  };
  const collectGroupInfo = (chatId) => {
    const title = peerName();
    const peerKey = normalizePeerNum(chatId);
    let memberCount = 0;
    let creator = "";
    let creatorName = "";
    const members = [];
    try {
      const chat =
        (peerKey != null && w.appChatsManager?.getChat?.(peerKey))
        || (peerKey != null && w.appChatsManager?.chats?.get?.(peerKey))
        || null;
      if (chat) {
        memberCount =
          Number(chat.participants_count || chat.participantsCount || chat.pFlags?.participants_count || 0) || 0;
        const ownerId = chat.creator || chat.admin_rights?.creator || chat.pFlags?.creator;
        if (ownerId) {
          creator = "tg:" + String(ownerId);
          try {
            const u = w.appUsersManager?.getUser?.(ownerId);
            creatorName = ((u?.first_name || "") + " " + (u?.last_name || "")).trim() || u?.username || "";
          } catch (e) {}
        }
        const parts =
          chat.participants?.participants
          || chat.participants
          || (typeof w.appProfileManager?.getParticipants === "function"
            ? w.appProfileManager.getParticipants(peerKey)
            : null);
        const arr = Array.isArray(parts) ? parts : (parts?.participants || []);
        if (Array.isArray(arr)) {
          for (const p of arr.slice(0, 500)) {
            const uid = p?.user_id || p?.userId || p?.peerId || p?.id;
            if (uid == null) continue;
            let displayName = "";
            let username = "";
            let phone = "";
            try {
              const u = w.appUsersManager?.getUser?.(uid);
              displayName = ((u?.first_name || "") + " " + (u?.last_name || "")).trim();
              username = u?.username || "";
              phone = u?.phone || "";
            } catch (e) {}
            const isAdmin = !!(p?.pFlags?.admin || p?.admin_rights || p?.isAdmin || p?.role === "admin");
            const isOwner = !!(p?.pFlags?.creator || p?.role === "creator" || p?.role === "owner");
            members.push({
              account: "tg:" + String(uid),
              displayName: displayName || username || undefined,
              phone: phone || undefined,
              role: isOwner ? "owner" : isAdmin ? "admin" : "member",
              isAdmin: isAdmin || isOwner
            });
          }
        }
      }
    } catch (e) {}
    if (!memberCount && members.length) memberCount = members.length;
    // DOM 人数兜底（如「123 members」）
    if (!memberCount) {
      try {
        const sub =
          document.querySelector(".chat-info .person-subtitle, .sidebar-header .peer-subtitle, .chat .person-status")
          || document.querySelector(".person-subtitle");
        const m = (sub?.textContent || "").match(/(\d[\d\s,]{0,12})\s*(members|subscribers|成员|位成员)/i);
        if (m) memberCount = Number(String(m[1]).replace(/[\s,]/g, "")) || 0;
      } catch (e) {}
    }
    return { title, memberCount, creator, creatorName, members };
  };
  const emitActiveGroup = (chatId) => {
    if (!chatId || !isGroupChat(chatId)) return;
    const groupId = normalizePeer(chatId);
    const info = collectGroupInfo(groupId);
    const memberSig = (info.members || [])
      .map((m) => String(m.account || ""))
      .filter(Boolean)
      .sort()
      .join(",");
    const key = [info.title || "", info.memberCount || 0, memberSig].join("|");
    if (state.groupSnapshots[groupId] === key) return;
    const prev = state.groupSnapshots[groupId];
    state.groupSnapshots[groupId] = key;
    state.queue.push({
      kind: "group",
      event: prev ? "updated" : "created",
      group: {
        groupId,
        title: info.title || undefined,
        creator: info.creator || undefined,
        creatorName: info.creatorName || undefined,
        memberCount: info.memberCount || undefined,
        members: info.members,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    });
    if (state.queue.length > 400) state.queue.splice(0, state.queue.length - 400);
  };
  const bubbleType = (bubble) => {
    if (bubble.querySelector("audio, .audio, .audio-time, .voice-message, .media-voice-message")) return "voice";
    if (bubble.querySelector("video, .media-video, .video-message")) return "video";
    if (bubble.querySelector("img.media-photo, .media-photo, .attachment.photo")) return "image";
    if (bubble.querySelector(".document-container, .document, a.document-name, .document-message")) return "file";
    return "text";
  };
  const scan = () => {
    let chatId = peerId();
    const bubbles = findBubbles();
    let queued = 0;
    // 气泡上的 data-peer-id 兜底（避免 peerId 空导致整轮不入库）
    if (!chatId && bubbles.length) {
      for (const b of bubbles) {
        const p =
          b.getAttribute("data-peer-id")
          || b.closest("[data-peer-id]")?.getAttribute("data-peer-id")
          || "";
        chatId = normalizePeer(p);
        if (chatId) break;
      }
    }
    if (!chatId) chatId = "tg:active";
    const group = isGroupChat(chatId);
    const self = selfAccount();
    const name = peerName();
    bubbles.forEach((bubble) => {
      const body = bubbleText(bubble);
      const type = bubbleType(bubble);
      let mid = bubbleMid(bubble);
      if (!mid) {
        if (!body && type === "text") return;
        mid = softMid(chatId, body || type, bubble);
      }
      const key = chatId + "|" + mid;
      if (state.seen[key]) return;
      state.seen[key] = 1;
      if (!body && type === "text") return;
      const fromMe =
        bubble.classList.contains("is-out")
        || bubble.classList.contains("is-outgoing")
        || bubble.classList.contains("out")
        || !!bubble.closest(".is-out, .bubble.is-out");
      const ts = bubbleTimestamp(bubble);
      state.queue.push({
        kind: "message",
        event: "created",
        message: {
          id: mid,
          chatId,
          fromMe,
          body: body || ("[" + type + "]"),
          type,
          // 无真实时间戳则不传：避免整批同秒触发后端 soft-dedupe 只留 1 条
          timestamp: ts || undefined,
          isGroup: group,
          groupName: group ? name || undefined : undefined,
          selfAccount: self,
          peerAccount: chatId,
          peerName: name || undefined
        }
      });
      queued++;
      if (state.queue.length > 400) state.queue.splice(0, state.queue.length - 400);
    });
    state.last_scan_peer = chatId;
    state.last_scan_bubble_count = bubbles.length;
    state.last_scan_queued = queued;
    state.last_scan_at = new Date().toISOString();
    const keys = Object.keys(state.seen);
    if (keys.length > 4000) {
      keys.slice(0, keys.length - 3000).forEach((k) => { delete state.seen[k]; });
    }
    emitActiveGroup(chatId);
  };

  state.scanNow = scan;
  if (!state.scanner_started) {
    state.scanner_started = true;
    setInterval(scan, 1200);
    try {
      const mo = new MutationObserver(() => scan());
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    scan();
  }
  return {
    installed: true,
    reused: false,
    version: "tg-archive-v5",
    queue_size: state.queue.length,
    last_scan_peer: state.last_scan_peer,
    last_scan_bubble_count: state.last_scan_bubble_count,
    last_scan_queued: state.last_scan_queued,
    last_scan_at: state.last_scan_at
  };
})()
`;

const DRAIN_INJECTION = String.raw`
(() => {
  const state = window.__hxTgArchiveTrace;
  if (!state) return { missing: true };
  try { if (typeof state.scanNow === "function") state.scanNow(); } catch (e) {}
  const batch = state.queue.splice(0, 80);
  return {
    events: batch,
    version: state.version || null,
    last_scan_peer: state.last_scan_peer || null,
    last_scan_bubble_count: state.last_scan_bubble_count || 0,
    last_scan_queued: state.last_scan_queued || 0,
    last_scan_at: state.last_scan_at || null,
    queue_size: state.queue.length
  };
})()
`;

export class TelegramArchiveTrace {
  private wc: WebContentsLike | null = null;
  private config: ArchiveTraceConfig | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private syncing = false;
  private installed = false;
  private lastError: string | null = null;
  private pendingEvents: TgTraceEvent[] = [];
  private syncedFingerprints = new Set<string>();
  private syncedGroupRefs = new Map<string, string>();
  private status: ArchiveTraceStatus = {
    enabled: false,
    installed: false,
    last_error: null,
    captured_message_count: 0,
    synced_message_count: 0,
    synced_operation_count: 0,
    synced_group_count: 0,
    failed_sync_count: 0,
    last_scan_peer: null,
    last_scan_bubble_count: 0,
    last_scan_queued: 0,
    last_scan_at: null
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
      failed_sync_count: 0,
      last_scan_peer: null,
      last_scan_bubble_count: 0,
      last_scan_queued: 0,
      last_scan_at: null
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
    this.syncedGroupRefs.clear();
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

  private applyScanDiag(result: Record<string, unknown> | null | undefined): void {
    if (!result || typeof result !== "object") return;
    if (typeof result.last_scan_peer === "string" || result.last_scan_peer === null) {
      this.status.last_scan_peer = (result.last_scan_peer as string | null) ?? null;
    }
    if (typeof result.last_scan_bubble_count === "number") {
      this.status.last_scan_bubble_count = result.last_scan_bubble_count;
    }
    if (typeof result.last_scan_queued === "number") {
      this.status.last_scan_queued = result.last_scan_queued;
    }
    if (typeof result.last_scan_at === "string" || result.last_scan_at === null) {
      this.status.last_scan_at = (result.last_scan_at as string | null) ?? null;
    }
  }

  private async install(): Promise<void> {
    if (!this.wc || this.wc.isDestroyed()) throw new Error("tg_view_not_ready");
    const result = (await this.wc.executeJavaScript(TRACE_INJECTION, true)) as Record<string, unknown>;
    this.installed = result?.installed === true;
    this.status.installed = this.installed;
    this.applyScanDiag(result);
  }

  private async drain(): Promise<void> {
    if (this.syncing || !this.wc || !this.config || this.wc.isDestroyed()) return;
    this.syncing = true;
    try {
      if (!this.installed) await this.install();
      else {
        // 热升级：旧版注入 peerId 为空会整轮跳过，强制换到 v3
        try {
          const ver = (await this.wc.executeJavaScript(
            `window.__hxTgArchiveTrace?.version || null`,
            true
          )) as string | null;
          if (ver !== "tg-archive-v5") {
            await this.wc.executeJavaScript(
              `try { window.__hxTgArchiveTrace = null; } catch (e) {}`,
              true
            );
            await this.install();
            // 重报以纠偏历史误标的 chat_type=group
            this.syncedFingerprints.clear();
            this.syncedGroupRefs.clear();
          }
        } catch {
          /* ignore version probe failures */
        }
      }
      let drained: unknown;
      try {
        drained = await this.wc.executeJavaScript(DRAIN_INJECTION, true);
      } catch (error) {
        this.lastError = `tg_archive_drain:${String(error)}`;
        this.status.failed_sync_count++;
        drained = { missing: true, events: [] };
      }
      // 兼容旧注入：直接返回数组
      let eventsBatch: TgTraceEvent[] = [];
      if (Array.isArray(drained)) {
        eventsBatch = drained as TgTraceEvent[];
      } else if (drained && typeof drained === "object") {
        const obj = drained as Record<string, unknown>;
        if (obj.missing === true) {
          this.installed = false;
          this.status.installed = false;
          await this.install();
          return;
        }
        this.applyScanDiag(obj);
        if (Array.isArray(obj.events)) eventsBatch = obj.events as TgTraceEvent[];
      } else {
        this.installed = false;
        this.status.installed = false;
        await this.install();
        return;
      }
      const events = [...this.pendingEvents, ...eventsBatch];
      this.pendingEvents = [];
      for (const event of events) {
        try {
          if (event.kind === "message") await this.syncMessage(event.message);
          else if (event.kind === "group") await this.syncGroup(event.event, event.group);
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
    const chatId = message.chatId.startsWith("tg:") ? message.chatId : `tg:${message.chatId}`;
    const mid = String(message.id).replace(/^tg:/, "");
    const fp = `tg:${mid}`;
    if (this.syncedFingerprints.has(fp)) return;
    this.status.captured_message_count++;
    const body = (message.body || "").trim() || undefined;
    const sentAt =
      typeof message.timestamp === "number" && message.timestamp > 1e9
        ? new Date(message.timestamp * 1000).toISOString()
        : undefined;
    const item = {
      env_id: config.accountEnvId,
      platform: "telegram",
      chat_type: message.isGroup ? ("group" as const) : ("direct" as const),
      conversation_id: chatId,
      group_name: message.isGroup ? message.groupName || undefined : undefined,
      direction: message.fromMe ? ("out" as const) : ("in" as const),
      type: message.type || "text",
      self_account: message.selfAccount || undefined,
      self_name: message.selfName || undefined,
      peer_account: message.peerAccount || chatId,
      peer_name: message.peerName || undefined,
      body,
      fingerprint: fp,
      ...(sentAt ? { sent_at: sentAt } : {})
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
      this.lastError = `archive_http_${res.status}:${config.baseUrl}`;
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

  private async syncGroup(event: "created" | "updated" | "dissolved", group: RawTgGroup): Promise<void> {
    const config = this.config;
    if (!config || !group.groupId) return;
    const groupId = group.groupId.startsWith("tg:") ? group.groupId : `tg:${group.groupId}`;
    const members = Array.isArray(group.members) ? group.members : [];
    const rosterCount = members.filter((m) => m && typeof m.account === "string" && m.account.trim()).length;
    const declared =
      typeof group.memberCount === "number" && group.memberCount > 0 ? group.memberCount : 0;
    const effectiveCount = (rosterCount > 0 ? rosterCount : declared) || undefined;
    const memberSig = members
      .map((m) => String((m && m.account) || "").trim())
      .filter(Boolean)
      .sort()
      .join(",");
    const key = `${groupId}:${group.title || ""}:${effectiveCount ?? ""}:${memberSig}:${event}`;
    if (this.syncedGroupRefs.get(groupId) === key) return;
    const occurredAt = group.dissolvedAt || group.updatedAt || group.createdAt || new Date().toISOString();
    const upsertBody = {
      env_id: config.accountEnvId,
      platform: "telegram",
      group_id: groupId,
      title: group.title || undefined,
      creator: group.creator || undefined,
      creator_name: group.creatorName || undefined,
      member_count: effectiveCount,
      members: rosterCount
        ? members
            .filter((m) => m && typeof m.account === "string" && m.account.trim())
            .slice(0, 2000)
            .map((m) => ({
              account: String(m.account).trim(),
              display_name: m.displayName || undefined,
              phone: m.phone || undefined,
              role: m.role || undefined,
              is_admin: m.isAdmin === true
            }))
        : undefined,
      event: event === "created" ? "created" : "updated",
      created_at: group.createdAt || (event === "created" ? occurredAt : undefined),
      updated_at: group.updatedAt || occurredAt
    };
    const post = async (path: string, body: unknown) =>
      fetch(`${config.baseUrl}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.accessToken}`,
          "content-type": "application/json"
        },
        body: JSON.stringify(body)
      });

    if (event === "dissolved") {
      const upsertRes = await post("/archive/groups", upsertBody);
      if (!upsertRes.ok) throw new Error(`tg_archive_group_upsert_failed:${upsertRes.status}`);
      const dissolveRes = await post("/archive/groups/dissolve", {
        group_id: groupId,
        dissolved_at: group.dissolvedAt || occurredAt
      });
      if (!dissolveRes.ok) throw new Error(`tg_archive_group_dissolve_failed:${dissolveRes.status}`);
    } else {
      const res = await post("/archive/groups", upsertBody);
      if (!res.ok) throw new Error(`tg_archive_group_upsert_failed:${res.status}`);
    }
    this.syncedGroupRefs.set(groupId, key);
    this.status.synced_group_count++;
    this.lastError = null;
  }
}
