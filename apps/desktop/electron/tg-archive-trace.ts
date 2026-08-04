/**
 * Telegram Web 归档抓取（Phase 3）：DOM 扫描可见气泡 → POST /archive/messages。
 * 无 WA Store；指纹 tg:{mid}；正文仅入库、不进诊断日志。
 * 图片/视频/语音/贴纸：DOM 抽字节 → archive-media-queue。
 * 文件（PDF/txt 等）：TG 点击只能本地下载、无 blob —— 素材 seed 预上传 + will-download 捕获。
 */
import { app, type Session, type WebContents } from "electron";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { archiveMediaUploadQueue } from "./archive-media-queue.js";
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
  /** softMid → 真实 data-mid 时带上，主进程合并指纹避免双行 */
  previousId?: string;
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
  hasMedia?: boolean;
  mediaMime?: string;
  mediaFilename?: string;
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

type WebContentsLike = Pick<WebContents, "executeJavaScript" | "isDestroyed"> & {
  session?: Session;
};

function normalizeBaseUrl(url: string): string {
  return String(url || "").replace(/\/+$/, "");
}

const TRACE_INJECTION = String.raw`
(() => {
  const w = window;
  // v13：peer 规范化（减轻重登双会话）；文件归档沿用 v12
  if (w.__hxTgArchiveTrace?.version === "tg-archive-v13") {
    try { if (typeof w.__hxTgArchiveTrace.scanNow === "function") w.__hxTgArchiveTrace.scanNow(); } catch (e) {}
    return {
      installed: true,
      reused: true,
      version: "tg-archive-v13",
      queue_size: w.__hxTgArchiveTrace.queue.length,
      last_scan_peer: w.__hxTgArchiveTrace.last_scan_peer || null,
      last_scan_bubble_count: w.__hxTgArchiveTrace.last_scan_bubble_count || 0,
      last_scan_queued: w.__hxTgArchiveTrace.last_scan_queued || 0,
      last_scan_at: w.__hxTgArchiveTrace.last_scan_at || null
    };
  }
  try { w.__hxTgArchiveTrace = null; } catch (e) {}
  const state = {
    version: "tg-archive-v13",
    queue: [],
    seen: {},
    groupSnapshots: {},
    mediaById: {},
    mediaExtracting: {},
    softMidSeq: {},
    bubbleKeys: new WeakMap(),
    outboundMedia: [],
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
    if (!s || s === "0" || s === "active" || s === "tg:active" || s === "tg:0") return "";
    // 去掉偶发前缀，统一成 tg:数字（单聊正数 / 群负数）
    const bare = s.replace(/^tg:/i, "").replace(/^peer[_-]?/i, "").replace(/^u[_-]?/i, "").trim();
    if (/^-?\d+$/.test(bare)) return "tg:" + bare;
    if (s.startsWith("tg:")) return s;
    return "tg:" + s;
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
    }).sort((a, b) => {
      const at = Number(a.offsetTop) || 0;
      const bt = Number(b.offsetTop) || 0;
      if (at !== bt) return at - bt;
      return 0;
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
  const softMid = (peer, bubble, ts) => {
    // 勿把 type/body/offsetTop 放进指纹：封面 image→video、reaction 改高度都会拆成两条或漏扫
    let h = 5381;
    const fromMe =
      bubble.classList.contains("is-out")
      || bubble.classList.contains("is-outgoing")
      || bubble.classList.contains("out")
      || !!bubble.closest(".is-out, .bubble.is-out");
    if (!state.softMidSeq) state.softMidSeq = {};
    const bucket = String(peer || "") + "|" + String(ts || 0) + "|" + (fromMe ? "1" : "0");
    const n = Number(state.softMidSeq[bucket] || 0);
    state.softMidSeq[bucket] = n + 1;
    const raw = bucket + "|" + String(n);
    for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
    return "fp_" + ("00000000" + h.toString(16)).slice(-8);
  };
  const migrateMediaKey = (fromId, toId) => {
    if (!fromId || !toId || fromId === toId) return;
    if (state.mediaById[fromId] && !state.mediaById[toId]) {
      state.mediaById[toId] = state.mediaById[fromId];
      delete state.mediaById[fromId];
    } else {
      delete state.mediaById[fromId];
    }
    delete state.mediaExtracting[fromId];
  };
  const resolveBubbleMid = (peer, bubble, ts) => {
    const real = bubbleMid(bubble);
    const cached = state.bubbleKeys && state.bubbleKeys.get(bubble);
    if (real) {
      if (cached && cached !== real && String(cached).indexOf("fp_") === 0) {
        const oldKey = peer + "|" + cached;
        const newKey = peer + "|" + real;
        if (state.seen[oldKey] && !state.seen[newKey]) state.seen[newKey] = state.seen[oldKey];
        delete state.seen[oldKey];
        migrateMediaKey(cached, real);
        state.bubbleKeys.set(bubble, real);
        return { mid: real, previousId: cached };
      }
      if (state.bubbleKeys) state.bubbleKeys.set(bubble, real);
      return { mid: real, previousId: null };
    }
    if (cached) return { mid: cached, previousId: null };
    const soft = softMid(peer, bubble, ts);
    if (state.bubbleKeys) state.bubbleKeys.set(bubble, soft);
    return { mid: soft, previousId: null };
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
  const looksLikeVideoBubble = (bubble) => {
    if (
      bubble.querySelector(
        "video, .media-video, .video-message, .media-round, .round, .video-round, .attachment.video, .document-message.video"
      )
    ) return true;
    if (
      bubble.querySelector(
        ".video-play, .media-video-play, .tgico-play, .play-button, .video-time, .video-duration, .time-video, .media-photo.video"
      )
    ) return true;
    if (bubble.classList.contains("video") || bubble.classList.contains("is-video")) return true;
    const media = bubble.querySelector(".media-container, .attachment, .media, .bubble-content");
    if (media && /video/i.test(String(media.className || ""))) return true;
    return false;
  };
  const bubbleType = (bubble) => {
    if (bubble.querySelector("audio, .audio, .audio-time, .voice-message, .media-voice-message")) return "voice";
    if (looksLikeVideoBubble(bubble)) return "video";
    if (
      bubble.querySelector(
        ".media-sticker, .sticker-media, img.sticker, .sticker, .media-container.sticker, .animated-sticker"
      )
    ) return "sticker";
    // 文档必须先于 image：PDF 缩略图常带 img/.photo，否则会误判成图片并错过 file seed
    if (
      bubble.querySelector(
        ".document-container, .document, a.document-name, .document-message, .media-document, .document-thumb, .document-name, .audio-download, .document-size"
      )
    ) return "file";
    // 视频封面 img 不得落成 image
    const photo = bubble.querySelector("img.media-photo, .media-photo, .attachment.photo, .album-item, .photo");
    if (
      photo
      && !photo.closest(".media-video, .video-message, .media-round, .round, .video-round, .attachment.video, .document, .document-container, .media-document")
    ) return "image";
    return "text";
  };
  const documentFilename = (bubble) => {
    const nodes = [
      bubble.querySelector("a.document-name"),
      bubble.querySelector(".document-name"),
      bubble.querySelector(".document-title"),
      bubble.querySelector(".media-document .name"),
      bubble.querySelector(".document .name"),
      bubble.querySelector("[data-filename]"),
      bubble.querySelector(".document-container .text")
    ].filter(Boolean);
    for (const el of nodes) {
      const raw = (
        el.getAttribute("download")
        || el.getAttribute("title")
        || el.getAttribute("data-filename")
        || el.textContent
        || ""
      ).trim().replace(/\s+/g, " ");
      if (raw && raw.length >= 2 && raw.length < 240 && !/^\d+(\.\d+)?\s*(KB|MB|GB)$/i.test(raw)) return raw.slice(0, 180);
    }
    return "";
  };
  const bytesToBase64 = (bytes) => {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };
  const fetchUrlMedia = async (url) => {
    if (!url) return null;
    try {
      if (String(url).indexOf("data:") === 0) {
        const m = String(url).match(/^data:([^;]+);base64,(.+)$/i);
        if (!m || !m[2] || m[2].length < 32) return null;
        return { base64: m[2], mime: m[1] || "application/octet-stream", bytes: Math.floor(m[2].length * 3 / 4) };
      }
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 200 || buf.byteLength > 80 * 1024 * 1024) return null;
      return {
        base64: bytesToBase64(new Uint8Array(buf)),
        mime: res.headers.get("content-type") || "",
        bytes: buf.byteLength
      };
    } catch (e) {
      return null;
    }
  };
  const canvasFromImage = (img) => {
    try {
      const w0 = img.naturalWidth || img.width || img.clientWidth || 0;
      const h0 = img.naturalHeight || img.height || img.clientHeight || 0;
      if (w0 < 16 || h0 < 16) return null;
      const c = document.createElement("canvas");
      c.width = w0;
      c.height = h0;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w0, h0);
      const dataUrl = c.toDataURL("image/jpeg", 0.92);
      return fetchUrlMedia(dataUrl);
    } catch (e) {
      return null;
    }
  };
  const defaultMime = (type) => {
    if (type === "video") return "video/mp4";
    if (type === "voice") return "audio/ogg";
    if (type === "sticker") return "image/webp";
    if (type === "image") return "image/jpeg";
    return "application/octet-stream";
  };
  const defaultFilename = (type, mime) => {
    const m = String(mime || "");
    const ext =
      m.indexOf("mp4") >= 0 ? ".mp4"
      : m.indexOf("webm") >= 0 ? ".webm"
      : m.indexOf("webp") >= 0 ? ".webp"
      : m.indexOf("png") >= 0 ? ".png"
      : m.indexOf("jpeg") >= 0 || m.indexOf("jpg") >= 0 ? ".jpg"
      : m.indexOf("ogg") >= 0 ? ".ogg"
      : m.indexOf("mpeg") >= 0 || m.indexOf("mp3") >= 0 ? ".mp3"
      : type === "video" ? ".mp4"
      : type === "voice" ? ".ogg"
      : type === "sticker" ? ".webp"
      : type === "image" ? ".jpg"
      : ".bin";
    return "tg-" + type + ext;
  };
  const extractMediaFromBubble = async (bubble, type) => {
    // 桌面端刚发出的素材优先
    try {
      if (Array.isArray(state.outboundMedia) && state.outboundMedia.length) {
        const now = Date.now();
        state.outboundMedia = state.outboundMedia.filter((m) => m && now - (m.at || 0) < 180000);
        const idx = state.outboundMedia.findIndex((m) => String(m.type || "") === type);
        if (idx >= 0) {
          const hit = state.outboundMedia.splice(idx, 1)[0];
          if (hit && hit.base64) {
            return {
              base64: hit.base64,
              mime: hit.mime || defaultMime(type),
              filename: hit.filename || defaultFilename(type, hit.mime || defaultMime(type))
            };
          }
        }
      }
    } catch (e) {}
    if (type === "voice") {
      const audio = bubble.querySelector("audio") || bubble.querySelector("audio source");
      const url = (audio && (audio.currentSrc || audio.src))
        || bubble.querySelector("source")?.getAttribute("src")
        || bubble.querySelector("[data-src]")?.getAttribute("data-src")
        || "";
      const got = await fetchUrlMedia(url);
      if (!got) return null;
      const mime = got.mime || defaultMime(type);
      return { base64: got.base64, mime, filename: defaultFilename(type, mime) };
    }
    if (type === "video") {
      // 桌面素材库 seed 已在上方 outboundMedia 命中；此处尽量早拿到 <video> blob
      let video = bubble.querySelector("video");
      if (!video) {
        // 轻触播放区触发 TG 拉流（不强制全屏）
        try {
          const play =
            bubble.querySelector(".video-play, .media-video-play, .tgico-play, .play-button, .video-time")
            || bubble.querySelector(".media-video, .video-message, .media-photo.video");
          if (play && typeof play.click === "function") play.click();
        } catch (e) {}
        await new Promise((r) => setTimeout(r, 80));
        video = bubble.querySelector("video");
      }
      const url =
        (video && (video.currentSrc || video.src))
        || bubble.querySelector("source")?.getAttribute("src")
        || bubble.querySelector("[data-src]")?.getAttribute("data-src")
        || "";
      const got = await fetchUrlMedia(url);
      // 仅有封面缩略图时不要当成品上传，否则管理端会多出一条「图片」
      if (!got) return null;
      const mime = got.mime || defaultMime(type);
      if (String(mime).indexOf("image/") === 0) return null;
      return { base64: got.base64, mime, filename: defaultFilename(type, mime) };
    }
    if (type === "file") {
      const nameHint = documentFilename(bubble) || defaultFilename(type, "");
      // 触发 TG 文档下载，生成 blob: 链（与视频轻触播放同理）
      try {
        const dl =
          bubble.querySelector(
            ".document-download, .audio-download, .tgico-download, .download, button.download, .document .download"
          )
          || bubble.querySelector("a.document-name, a[download]");
        if (dl && typeof dl.click === "function") dl.click();
      } catch (e) {}
      await new Promise((r) => setTimeout(r, 120));
      const anchors = Array.from(bubble.querySelectorAll(
        "a.document-name, a[download], a[href*='blob:'], .document a[href], a[href*='download'], .document-download, .download, a[href]"
      ));
      for (const a of anchors) {
        const url = a.href || a.getAttribute("href") || "";
        if (!url || String(url).indexOf("javascript:") === 0) continue;
        if (String(url).indexOf("blob:") !== 0 && String(url).indexOf("http") !== 0 && String(url).indexOf("data:") !== 0) continue;
        const got = await fetchUrlMedia(url);
        if (!got) continue;
        // 文档缩略图可能是 image/*，跳过继续找真正 PDF/文件
        if (String(got.mime || "").indexOf("image/") === 0 && got.bytes < 80 * 1024) continue;
        const name = (a.getAttribute("download") || nameHint || a.textContent || "").trim().slice(0, 180) || defaultFilename(type, got.mime);
        return { base64: got.base64, mime: got.mime || defaultMime(type), filename: name };
      }
      // 无 blob 链时仍返回文件名，供主进程先占位入库（继续重试抽字节）
      if (nameHint) return { base64: "", mime: "", filename: nameHint, pendingNameOnly: true };
      return null;
    }
    // image / sticker
    const nodes = Array.from(bubble.querySelectorAll(
      "img.media-photo, .media-photo img, img.sticker, .sticker img, .media-sticker img, .attachment img, .photo img, img.thumbnail, .media-container img, canvas.media-photo, canvas, img[src]"
    )).filter((el) => !el.closest(".reactions, .reaction, .avatar, .peer-avatar, .user-avatar, .chatlist, .time"));
    nodes.sort((a, b) => {
      const aw = (a.naturalWidth || a.width || a.clientWidth || 0) * (a.naturalHeight || a.height || a.clientHeight || 0);
      const bw = (b.naturalWidth || b.width || b.clientWidth || 0) * (b.naturalHeight || b.height || b.clientHeight || 0);
      return bw - aw;
    });
    let best = null;
    for (const el of nodes) {
      let got = null;
      if (el.tagName === "CANVAS") {
        try {
          const dataUrl = el.toDataURL(type === "sticker" ? "image/png" : "image/jpeg", 0.92);
          got = await fetchUrlMedia(dataUrl);
        } catch (e) {}
      } else {
        const url = el.currentSrc || el.src || "";
        got = await fetchUrlMedia(url);
        if (!got) got = await canvasFromImage(el);
      }
      if (got && got.bytes >= 400 && (!best || got.bytes > best.bytes)) best = got;
    }
    if (!best) return null;
    const mimeHint = type === "sticker" ? "image/webp" : "image/jpeg";
    const mime = best.mime && best.mime.indexOf("image/") === 0 ? best.mime : mimeHint;
    return { base64: best.base64, mime, filename: defaultFilename(type, mime) };
  };
  const enqueueMessage = (message, eventName) => {
    state.queue.push({
      kind: "message",
      event: eventName || "created",
      message
    });
    if (state.queue.length > 400) state.queue.splice(0, state.queue.length - 400);
  };
  const scheduleMediaExtract = (bubble, message) => {
    const mid = String(message.id || "");
    const type = String(message.type || "");
    if (!mid || !["image", "video", "file", "voice", "sticker"].includes(type)) return;
    if (state.mediaById[mid]?.base64 && !(type === "video" && String(state.mediaById[mid].mime || "").indexOf("image/") === 0)) return;
    if (state.mediaExtracting[mid]) return;
    state.mediaExtracting[mid] = 1;
    void (async () => {
      let media = null;
      // 前几次紧凑重试，尽快吃到 blob / outboundMedia；文件多等几轮等 TG 点下载出链
      const delays = type === "file"
        ? [0, 150, 300, 500, 800, 1200, 1600, 2200, 3000, 4000]
        : type === "video"
        ? [0, 120, 200, 300, 450, 600, 800, 1000, 1200, 1500]
        : [0, 200, 350, 500, 700, 900, 1100, 1300, 1500, 1800];
      for (let i = 0; i < delays.length; i++) {
        if (delays[i] > 0) await new Promise((r) => setTimeout(r, delays[i]));
        media = await extractMediaFromBubble(bubble, type);
        if (media && media.base64) break;
        // 文件仅有文件名时继续重试，勿提前结束（否则永远停在「正在落盘」）
      }
      delete state.mediaExtracting[mid];
      if (media && media.base64) {
        state.mediaById[mid] = {
          base64: media.base64,
          mime: media.mime || "",
          filename: media.filename || ""
        };
        enqueueMessage({ ...message, hasMedia: true, mediaFilename: media.filename || message.mediaFilename }, "updated");
      } else if (media && media.filename) {
        enqueueMessage({ ...message, hasMedia: true, mediaFilename: media.filename }, "updated");
      }
    })();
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
    // 禁止 tg:active：会把不同会话糊进同一假 id，或与真实 peer 拆成多会话
    if (!chatId || chatId === "tg:active") {
      state.last_scan_peer = chatId || null;
      state.last_scan_bubble_count = bubbles.length;
      state.last_scan_queued = 0;
      state.last_scan_at = new Date().toISOString();
      return;
    }
    const group = isGroupChat(chatId);
    const self = selfAccount();
    const name = peerName();
    bubbles.forEach((bubble) => {
      const body = bubbleText(bubble);
      const type = bubbleType(bubble);
      const ts = bubbleTimestamp(bubble);
      if (!bubbleMid(bubble) && !body && type === "text") return;
      const resolved = resolveBubbleMid(chatId, bubble, ts);
      const mid = resolved.mid;
      const previousId = resolved.previousId || undefined;
      const key = chatId + "|" + mid;
      const fromMe =
        bubble.classList.contains("is-out")
        || bubble.classList.contains("is-outgoing")
        || bubble.classList.contains("out")
        || !!bubble.closest(".is-out, .bubble.is-out");
      const wantsMedia = ["image", "video", "file", "voice", "sticker"].includes(type);
      const fileName = type === "file" ? documentFilename(bubble) : "";
      const message = {
        id: mid,
        previousId,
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
        peerName: name || undefined,
        hasMedia: wantsMedia || undefined,
        mediaFilename: fileName || undefined
      };
      const seenPrev = state.seen[key];
      if (previousId) {
        // softMid → 真实 mid：强制再入队，主进程合并指纹
        state.seen[key] = { type };
        enqueueMessage(message, "updated");
        if (wantsMedia) {
          delete state.mediaExtracting[mid];
          scheduleMediaExtract(bubble, message);
        }
        queued++;
        return;
      }
      if (seenPrev) {
        // 同一气泡从封面误判 image → 纠正为 video：再入队一次
        const prevType = typeof seenPrev === "object" ? seenPrev.type : seenPrev;
        if (prevType === "image" && type === "video") {
          state.seen[key] = { type: "video" };
          // 丢掉封面字节 / 进行中的 image 抽取，强制重抽视频
          delete state.mediaById[mid];
          delete state.mediaExtracting[mid];
          enqueueMessage(message, "updated");
          scheduleMediaExtract(bubble, message);
          queued++;
          return;
        }
        if (wantsMedia && !state.mediaById[mid]?.base64) {
          scheduleMediaExtract(bubble, message);
          // 媒体长时间无字节：偶尔再推 updated，避免末条反应后永久漏档
          const miss = Number((typeof seenPrev === "object" && seenPrev.miss) || 0) + 1;
          state.seen[key] = { type: prevType || type, miss };
          if (miss === 3 || miss === 8 || miss === 15) {
            enqueueMessage(message, "updated");
            queued++;
          }
        }
        return;
      }
      state.seen[key] = { type };
      if (!body && type === "text") return;
      enqueueMessage(message, "created");
      if (wantsMedia) scheduleMediaExtract(bubble, message);
      queued++;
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
    version: "tg-archive-v13",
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
  private uploadTimer: ReturnType<typeof setInterval> | null = null;
  private syncing = false;
  private installed = false;
  private lastError: string | null = null;
  private pendingEvents: TgTraceEvent[] = [];
  private syncedFingerprints = new Set<string>();
  private syncedGroupRefs = new Map<string, string>();
  private messageBodiesByFingerprint = new Map<string, string>();
  private messageTypesByFingerprint = new Map<string, string>();
  private mediaRetryCount = new Map<string, number>();
  /** softMid → 真实 mid 的指纹合并 */
  private fingerprintAliases = new Map<string, string>();
  private pendingOutboundMedia: Array<{
    base64: string;
    mime: string;
    filename: string;
    type: string;
    at: number;
  }> = [];
  /** 素材文件预上传结果（TG DOM 无法读 blob，必须走主进程字节） */
  private preUploadedFiles: Array<{
    filename: string;
    mime: string;
    base64: string;
    url?: string;
    uploading: boolean;
    at: number;
  }> = [];
  /** pending 文件消息的入库上下文，供 will-download 回灌 */
  private fileIngestByFingerprint = new Map<string, {
    chat_type: "group" | "direct";
    conversation_id: string;
    group_name?: string;
    direction: "in" | "out";
    self_account?: string;
    self_name?: string;
    peer_account?: string;
    peer_name?: string;
    sent_at?: string;
    filename?: string;
  }>();
  private downloadHookAttached = false;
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
    archiveMediaUploadQueue.configure(
      { baseUrl: this.config.baseUrl, accessToken: this.config.accessToken },
      {
        onIngest: async (meta, body) => {
          await this.ingestArchivedItem({
            env_id: meta.env_id,
            platform: meta.platform || "telegram",
            chat_type: meta.chat_type,
            conversation_id: meta.conversation_id,
            group_name: meta.ingest.group_name,
            direction: meta.ingest.direction,
            type: meta.ingest.type,
            self_account: meta.ingest.self_account,
            self_name: meta.ingest.self_name,
            peer_account: meta.ingest.peer_account,
            peer_name: meta.ingest.peer_name,
            body,
            fingerprint: meta.fingerprint,
            sent_at: meta.ingest.sent_at
          });
          this.messageBodiesByFingerprint.set(meta.fingerprint, body);
          this.messageTypesByFingerprint.set(meta.fingerprint, String(meta.ingest.type || ""));
          this.syncedFingerprints.add(meta.fingerprint);
          this.fileIngestByFingerprint.delete(meta.fingerprint);
          this.status.synced_message_count++;
          this.lastError = null;
        },
        onError: (err) => {
          this.lastError = err;
          this.status.failed_sync_count++;
          // 上传失败时解开 __pending_upload__ 死锁，允许后续 drain 用 seed/peek 重试
          for (const [fp, body] of this.messageBodiesByFingerprint) {
            if (body === "__pending_upload__") {
              this.messageBodiesByFingerprint.set(fp, "__pending_disk__");
            }
          }
        }
      },
      "tg"
    );
    await archiveMediaUploadQueue.resumePending();
    await this.install();
    this.attachDownloadCapture();
    this.timer = setInterval(() => void this.drain(), 1000);
    this.uploadTimer = setInterval(() => void archiveMediaUploadQueue.pump(), 2500);
    void this.drain();
    return this.getStatus();
  }

  stop(): ArchiveTraceStatus {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.uploadTimer) clearInterval(this.uploadTimer);
    this.uploadTimer = null;
    archiveMediaUploadQueue.clearConfig("tg");
    this.wc = null;
    this.config = null;
    this.installed = false;
    this.downloadHookAttached = false;
    this.pendingEvents = [];
    this.syncedFingerprints.clear();
    this.syncedGroupRefs.clear();
    this.messageBodiesByFingerprint.clear();
    this.messageTypesByFingerprint.clear();
    this.mediaRetryCount.clear();
    this.fingerprintAliases.clear();
    this.pendingOutboundMedia = [];
    this.preUploadedFiles = [];
    this.fileIngestByFingerprint.clear();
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
    archiveMediaUploadQueue.updateAccessToken(token, "tg");
  }

  /** 素材库发出前调用：主进程缓存 +（小文件）页面注入，必须在 send 之前。 */
  async seedOutboundMedia(input: {
    base64: string;
    mime?: string;
    filename?: string;
    type: "image" | "video" | "file" | "voice" | "sticker";
  }): Promise<boolean> {
    const base64 = String(input.base64 || "").trim();
    if (!base64) return false;
    const now = Date.now();
    const filename = String(input.filename || "");
    const mime = String(input.mime || "");
    // PDF/文档：按扩展名与 mime 纠偏，避免素材 type 误标成 image 导致 seed 对不上
    let type = input.type;
    if (
      type !== "file"
      && (
        /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv)$/i.test(filename)
        || /^application\//i.test(mime)
        || mime === "text/plain"
      )
    ) {
      type = "file";
    }
    this.pendingOutboundMedia = this.pendingOutboundMedia.filter((m) => now - m.at < 180000);
    this.pendingOutboundMedia.push({
      base64,
      mime,
      filename,
      type,
      at: now
    });
    if (this.pendingOutboundMedia.length > 20) {
      this.pendingOutboundMedia.splice(0, this.pendingOutboundMedia.length - 20);
    }
    // 文件：主进程预上传 MinIO（TG 点下载不会产生可 fetch 的 blob）
    if (type === "file") {
      void this.ensureFilePreUpload({ base64, mime, filename });
    }
    if (!this.wc || this.wc.isDestroyed()) return true;
    // 大文件勿注入页面：2MB+ base64 的 executeJavaScript 易卡住，且热升级窗口会丢 seed
    if (type === "file" || base64.length > 120_000) return true;
    try {
      await this.wc.executeJavaScript(
        `(() => {
          const state = window.__hxTgArchiveTrace;
          if (!state) return false;
          if (!Array.isArray(state.outboundMedia)) state.outboundMedia = [];
          const now = Date.now();
          state.outboundMedia = state.outboundMedia.filter((m) => m && now - (m.at || 0) < 180000);
          state.outboundMedia.push({
            base64: ${JSON.stringify(base64)},
            mime: ${JSON.stringify(mime)},
            filename: ${JSON.stringify(filename)},
            type: ${JSON.stringify(type)},
            at: now
          });
          if (state.outboundMedia.length > 20) state.outboundMedia.splice(0, state.outboundMedia.length - 20);
          return true;
        })()`,
        true
      );
    } catch {
      /* ignore — 主进程 seed 仍可用 */
    }
    return true;
  }

  private peekPendingOutbound(type: string): { base64: string; mime: string; filename: string; type: string } | null {
    const t = String(type || "");
    const now = Date.now();
    this.pendingOutboundMedia = this.pendingOutboundMedia.filter((m) => now - m.at < 180000);
    let idx = this.pendingOutboundMedia.findIndex((m) => String(m.type || "") === t);
    if (idx < 0 && t === "file") {
      idx = this.pendingOutboundMedia.findIndex((m) => {
        const mt = String(m.type || "");
        const mime = String(m.mime || "");
        const name = String(m.filename || "");
        return mt === "file"
          || /^application\//i.test(mime)
          || /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv)$/i.test(name);
      });
    }
    if (idx < 0) return null;
    const hit = this.pendingOutboundMedia[idx];
    if (!hit?.base64) return null;
    return { base64: hit.base64, mime: hit.mime, filename: hit.filename, type: hit.type };
  }

  private takePendingOutbound(type: string): { base64: string; mime: string; filename: string } | null {
    const peeked = this.peekPendingOutbound(type);
    if (!peeked) return null;
    const now = Date.now();
    this.pendingOutboundMedia = this.pendingOutboundMedia.filter((m) => now - m.at < 180000);
    const idx = this.pendingOutboundMedia.findIndex(
      (m) => m.base64 === peeked.base64 && String(m.filename || "") === String(peeked.filename || "")
    );
    if (idx >= 0) this.pendingOutboundMedia.splice(idx, 1);
    return { base64: peeked.base64, mime: peeked.mime, filename: peeked.filename };
  }

  private fileNamesLooselyMatch(a?: string, b?: string): boolean {
    const na = String(a || "").trim().toLowerCase().replace(/\s+/g, " ");
    const nb = String(b || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!na || !nb) return false;
    if (na === nb) return true;
    if (na.includes(nb) || nb.includes(na)) return true;
    // 管理端/DOM 截断：HX_TRANSLATO...T_DESIGN.pdf 或 …
    for (const sep of ["...", "…"]) {
      if (na.includes(sep)) {
        const [p, s] = na.split(sep);
        if (p && s && nb.startsWith(p) && nb.endsWith(s)) return true;
      }
      if (nb.includes(sep)) {
        const [p, s] = nb.split(sep);
        if (p && s && na.startsWith(p) && na.endsWith(s)) return true;
      }
    }
    return false;
  }

  private findPreUploaded(filename?: string): (typeof this.preUploadedFiles)[number] | null {
    const now = Date.now();
    this.preUploadedFiles = this.preUploadedFiles.filter((m) => now - m.at < 180000);
    if (!filename) {
      // 无文件名时只认领 60s 内最新一条，避免误绑旧文件
      const recent = [...this.preUploadedFiles].filter((m) => now - m.at < 60000 && (m.url || m.base64));
      return recent.sort((a, b) => b.at - a.at)[0] || null;
    }
    return this.preUploadedFiles.find((m) => this.fileNamesLooselyMatch(m.filename, filename)) || null;
  }

  private async uploadBytesToArchive(bytes: Buffer, filename: string, mime: string): Promise<string> {
    const config = this.config;
    if (!config) throw new Error("tg_archive_not_configured");
    const form = new FormData();
    form.append("chat_type", "direct");
    form.append("conversation_id", "tg:preupload");
    form.append("platform", "telegram");
    form.append("env_id", config.accountEnvId || "unknown");
    form.append("remark", "TG文件预上传");
    const fileBytes = new Uint8Array(bytes);
    form.append("file", new Blob([fileBytes], { type: mime || "application/octet-stream" }), filename || "tg-file.bin");
    const res = await fetch(`${config.baseUrl}/archive/upload-file`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.accessToken}` },
      body: form
    });
    if (!res.ok) throw new Error(`tg_file_preupload_failed:${res.status}`);
    const json = (await res.json()) as { ok?: boolean; data?: { url?: string } };
    const url = json?.data?.url;
    if (!json?.ok || !url) throw new Error("tg_file_preupload_invalid_response");
    return url;
  }

  private async ensureFilePreUpload(input: { base64: string; mime: string; filename: string }): Promise<void> {
    const existing = this.findPreUploaded(input.filename);
    if (existing?.url) return;
    if (existing?.uploading) return;
    const entry: {
      filename: string;
      mime: string;
      base64: string;
      url?: string;
      uploading: boolean;
      at: number;
    } = {
      filename: input.filename || "tg-file.bin",
      mime: input.mime || "application/octet-stream",
      base64: input.base64,
      uploading: true,
      at: Date.now()
    };
    if (existing) {
      existing.uploading = true;
      existing.base64 = input.base64;
      existing.mime = entry.mime;
    } else {
      this.preUploadedFiles.push(entry);
      if (this.preUploadedFiles.length > 20) {
        this.preUploadedFiles.splice(0, this.preUploadedFiles.length - 20);
      }
    }
    const target: {
      filename: string;
      mime: string;
      base64: string;
      url?: string;
      uploading: boolean;
      at: number;
    } = existing || entry;
    try {
      const url = await this.uploadBytesToArchive(
        Buffer.from(input.base64, "base64"),
        target.filename,
        target.mime
      );
      target.url = url;
      target.uploading = false;
      this.lastError = null;
    } catch (error) {
      target.uploading = false;
      this.lastError = String(error);
      this.status.failed_sync_count++;
    }
  }

  /** Electron will-download：TG 点下载落到临时文件后回灌归档 */
  private attachDownloadCapture(): void {
    const wc = this.wc as WebContents | null;
    if (!wc || wc.isDestroyed() || !wc.session || this.downloadHookAttached) return;
    this.downloadHookAttached = true;
    const ses = wc.session;
    if ((ses as Session & { __hxTgArchiveDl?: boolean }).__hxTgArchiveDl) return;
    (ses as Session & { __hxTgArchiveDl?: boolean }).__hxTgArchiveDl = true;
    ses.on("will-download", (_event, item) => {
      const filename = String(item.getFilename() || "tg-download.bin");
      const tmp = path.join(app.getPath("temp"), `hx-tg-dl-${Date.now()}-${filename.replace(/[^\w.\-()+@]/g, "_")}`);
      try {
        item.setSavePath(tmp);
      } catch {
        return;
      }
      item.once("done", (_e, state) => {
        if (state !== "completed") return;
        void (async () => {
          try {
            const bytes = await readFile(tmp);
            await unlink(tmp).catch(() => undefined);
            await this.ingestCapturedDownload(filename, bytes, item.getMimeType() || "");
          } catch (error) {
            this.lastError = `tg_download_capture:${String(error)}`;
            this.status.failed_sync_count++;
          }
        })();
      });
    });
  }

  private async ingestCapturedDownload(filename: string, bytes: Buffer, mime: string): Promise<void> {
    if (!bytes.length || !this.config) return;
    let targetFp: string | null = null;
    for (const [fp, body] of this.messageBodiesByFingerprint) {
      if (!this.isPendingDiskBody(body) && body !== "__pending_upload__") continue;
      const typ = this.messageTypesByFingerprint.get(fp) || "";
      if (typ && typ !== "file") continue;
      const ctx = this.fileIngestByFingerprint.get(fp);
      const pendingName =
        ctx?.filename
        || (body.includes("\n") ? body.split(/\r?\n/).slice(1).join(" ").trim() : "");
      if (pendingName && !this.fileNamesLooselyMatch(pendingName, filename) && !this.fileNamesLooselyMatch(filename, pendingName)) {
        continue;
      }
      targetFp = fp;
      break;
    }
    if (!targetFp) {
      const base64 = bytes.toString("base64");
      void this.ensureFilePreUpload({
        base64,
        mime: mime || "application/octet-stream",
        filename
      });
      return;
    }
    const ctx = this.fileIngestByFingerprint.get(targetFp);
    if (!ctx) {
      void this.ensureFilePreUpload({
        base64: bytes.toString("base64"),
        mime: mime || "application/octet-stream",
        filename
      });
      return;
    }
    this.messageBodiesByFingerprint.set(targetFp, "__pending_upload__");
    this.messageTypesByFingerprint.set(targetFp, "file");
    try {
      await archiveMediaUploadQueue.enqueue({
        fingerprint: targetFp,
        bytes,
        filename: filename || ctx.filename || "tg-file.bin",
        mime: mime || "application/octet-stream",
        chat_type: ctx.chat_type,
        conversation_id: ctx.conversation_id,
        env_id: this.config.accountEnvId,
        platform: "telegram",
        remark: "TG下载捕获",
        ingest: {
          group_name: ctx.group_name,
          direction: ctx.direction,
          type: "file",
          self_account: ctx.self_account,
          self_name: ctx.self_name,
          peer_account: ctx.peer_account,
          peer_name: ctx.peer_name,
          sent_at: ctx.sent_at
        }
      });
    } catch (error) {
      this.messageBodiesByFingerprint.set(targetFp, this.buildPendingDiskBody(filename || ctx.filename));
      throw error;
    }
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
          if (ver !== "tg-archive-v13") {
            await this.wc.executeJavaScript(
              `try { window.__hxTgArchiveTrace = null; } catch (e) {}`,
              true
            );
            await this.install();
            // 重报以纠偏历史误标的 chat_type=group；保留 outbound seed，避免大文件注入期间热升级丢 seed
            this.syncedFingerprints.clear();
            this.syncedGroupRefs.clear();
            this.messageBodiesByFingerprint.clear();
            this.messageTypesByFingerprint.clear();
            this.mediaRetryCount.clear();
            this.fingerprintAliases.clear();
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

  private async peekPageMedia(messageId: string): Promise<{ base64: string; mime?: string; filename?: string } | null> {
    if (!this.wc || this.wc.isDestroyed() || !messageId) return null;
    try {
      const peeked = await this.wc.executeJavaScript(
        `(() => {
          const state = window.__hxTgArchiveTrace;
          if (!state?.mediaById) return null;
          const m = state.mediaById[${JSON.stringify(messageId)}];
          return m && typeof m.base64 === "string" && m.base64 ? m : null;
        })()`,
        true
      ) as { base64?: string; mime?: string; filename?: string } | null;
      if (!peeked?.base64) return null;
      return { base64: peeked.base64, mime: peeked.mime, filename: peeked.filename };
    } catch (error) {
      this.lastError = `tg_archive_take_media:${String(error)}`;
      return null;
    }
  }

  private async dropPageMedia(messageId: string): Promise<void> {
    if (!this.wc || this.wc.isDestroyed() || !messageId) return;
    await this.wc
      .executeJavaScript(
        `(() => {
          const state = window.__hxTgArchiveTrace;
          if (state?.mediaById) delete state.mediaById[${JSON.stringify(messageId)}];
          return true;
        })()`,
        true
      )
      .catch(() => undefined);
  }

  private async ingestArchivedItem(item: Record<string, unknown>): Promise<void> {
    const config = this.config;
    if (!config) throw new Error("tg_archive_not_configured");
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
  }

  private isMediaType(type?: string): boolean {
    return ["image", "video", "file", "voice", "sticker"].includes(String(type || ""));
  }

  private canUpgradeMediaType(prev?: string, next?: string): boolean {
    return prev === "image" && next === "video";
  }

  private migrateFingerprint(fromFp: string, toFp: string): void {
    if (!fromFp || !toFp || fromFp === toFp) return;
    this.fingerprintAliases.set(fromFp, toFp);
    const body = this.messageBodiesByFingerprint.get(fromFp);
    const typ = this.messageTypesByFingerprint.get(fromFp);
    if (body != null && !this.messageBodiesByFingerprint.has(toFp)) {
      this.messageBodiesByFingerprint.set(toFp, body);
    }
    if (typ != null && !this.messageTypesByFingerprint.has(toFp)) {
      this.messageTypesByFingerprint.set(toFp, typ);
    }
    const retries = this.mediaRetryCount.get(fromFp);
    if (retries != null && !this.mediaRetryCount.has(toFp)) {
      this.mediaRetryCount.set(toFp, retries);
    }
    if (this.syncedFingerprints.has(fromFp)) this.syncedFingerprints.add(toFp);
    this.messageBodiesByFingerprint.delete(fromFp);
    this.messageTypesByFingerprint.delete(fromFp);
    this.mediaRetryCount.delete(fromFp);
    this.syncedFingerprints.delete(fromFp);
  }

  private resolveCanonicalFingerprint(fp: string): string {
    let cur = fp;
    const seen = new Set<string>();
    while (this.fingerprintAliases.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = this.fingerprintAliases.get(cur)!;
    }
    return cur;
  }

  private isPendingDiskBody(body?: string): boolean {
    const t = (body || "").trim();
    return t === "__pending_disk__" || t.startsWith("__pending_disk__\n") || t.startsWith("__pending_disk__:");
  }

  private buildPendingDiskBody(filename?: string): string {
    const name = (filename || "").trim().slice(0, 180);
    return name ? `__pending_disk__\n${name}` : "__pending_disk__";
  }

  private isMediaPlaceholderBody(body?: string): boolean {
    if (!body) return false;
    const t = body.trim();
    return /^\[(image|video|file|voice|sticker)\](\n|$)/i.test(t) || this.isPendingDiskBody(t);
  }

  private async syncMessage(message: RawTgMessage): Promise<void> {
    const config = this.config;
    if (!config || !message.chatId || !message.id) return;
    const chatId = message.chatId.startsWith("tg:") ? message.chatId : `tg:${message.chatId}`;
    const mid = String(message.id).replace(/^tg:/, "");
    let fp = `tg:${mid}`;
    if (message.previousId) {
      const oldFp = `tg:${String(message.previousId).replace(/^tg:/, "")}`;
      this.migrateFingerprint(oldFp, fp);
    }
    fp = this.resolveCanonicalFingerprint(fp);
    const type = this.isMediaType(message.type) ? String(message.type) : message.type || "text";
    const wantsMedia = this.isMediaType(type);
    const body = (message.body || "").trim();
    const previousBody = this.messageBodiesByFingerprint.get(fp);
    const previousType = this.messageTypesByFingerprint.get(fp);
    // __pending_upload__ 不再永久短路：队列失败后必须能再次拿 seed/peek 上传
    const uploadInFlight = previousBody === "__pending_upload__";
    const alreadyFinal =
      previousBody != null
      && previousBody !== "__media_pending__"
      && previousBody !== "__pending_upload__"
      && !this.isMediaPlaceholderBody(previousBody)
      && /^https?:\/\//i.test(previousBody.split(/\r?\n/)[0] || previousBody);
    // 已落成图片 URL 后纠正为视频：允许继续上传覆盖
    if (alreadyFinal && !this.canUpgradeMediaType(previousType, type) && !message.previousId) return;
    // 纯文本已入库：跳过；媒体类型且尚未有 URL 时继续尝试上传/升级
    if (this.syncedFingerprints.has(fp) && !wantsMedia) return;
    if (
      this.syncedFingerprints.has(fp)
      && wantsMedia
      && previousBody
      && /^https?:\/\//i.test(previousBody.split(/\r?\n/)[0] || "")
      && !this.canUpgradeMediaType(previousType, type)
      && !message.previousId
    ) {
      return;
    }

    this.status.captured_message_count++;
    const sentAt =
      typeof message.timestamp === "number" && message.timestamp > 1e9
        ? new Date(message.timestamp * 1000).toISOString()
        : undefined;
    const baseItem = {
      env_id: config.accountEnvId,
      platform: "telegram" as const,
      chat_type: message.isGroup ? ("group" as const) : ("direct" as const),
      conversation_id: chatId,
      group_name: message.isGroup ? message.groupName || undefined : undefined,
      direction: message.fromMe ? ("out" as const) : ("in" as const),
      type: type as RawTgMessage["type"],
      self_account: message.selfAccount || undefined,
      self_name: message.selfName || undefined,
      peer_account: message.peerAccount || chatId,
      peer_name: message.peerName || undefined,
      fingerprint: fp,
      ...(sentAt ? { sent_at: sentAt } : {})
    };

    // softMid 行已有最终 URL：迁到真实 mid，避免管理端双行
    if (message.previousId && alreadyFinal && previousBody) {
      await this.ingestArchivedItem({
        ...baseItem,
        body: previousBody,
        type: (previousType || type) as RawTgMessage["type"]
      });
      this.messageBodiesByFingerprint.set(fp, previousBody);
      this.syncedFingerprints.add(fp);
      this.status.synced_message_count++;
      return;
    }

    if (wantsMedia) {
      let mediaBase64: string | undefined;
      let mediaMime = message.mediaMime;
      let mediaFilename = message.mediaFilename;
      // 出站 seed（素材库）：peek 不消费，入队成功后再 take，避免上传失败丢 PDF 字节
      let pendingSeed: { base64: string; mime: string; filename: string } | null = null;
      if (!uploadInFlight) {
        pendingSeed = this.peekPendingOutbound(String(type));
        if (pendingSeed) {
          mediaBase64 = pendingSeed.base64;
          mediaMime = pendingSeed.mime || mediaMime;
          mediaFilename = pendingSeed.filename || mediaFilename;
        }
      }

      // 文件：认领素材预上传 URL（TG DOM 无 blob，只能靠主进程字节）
      if (type === "file") {
        let pre = this.findPreUploaded(mediaFilename || pendingSeed?.filename);
        if (!pre && pendingSeed?.filename) pre = this.findPreUploaded(pendingSeed.filename);
        if (!pre) pre = this.findPreUploaded(undefined);
        if (pre && !pre.url && (pre.uploading || pre.base64)) {
          if (!pre.uploading && pre.base64) {
            void this.ensureFilePreUpload({
              base64: pre.base64,
              mime: pre.mime,
              filename: pre.filename
            });
          }
          for (let i = 0; i < 40 && pre && !pre.url; i++) {
            await new Promise((r) => setTimeout(r, 250));
            pre = this.findPreUploaded(mediaFilename || pendingSeed?.filename || pre.filename);
          }
        }
        if (pre?.url) {
          const finalBody = pre.url;
          await this.ingestArchivedItem({ ...baseItem, body: finalBody, type: "file" });
          this.messageBodiesByFingerprint.set(fp, finalBody);
          this.messageTypesByFingerprint.set(fp, "file");
          this.syncedFingerprints.add(fp);
          this.mediaRetryCount.delete(fp);
          this.fileIngestByFingerprint.delete(fp);
          this.status.synced_message_count++;
          this.lastError = null;
          if (pendingSeed) this.takePendingOutbound("file");
          // 消费已用预上传
          this.preUploadedFiles = this.preUploadedFiles.filter((m) => m !== pre);
          return;
        }
        if (pre?.base64 && !mediaBase64) {
          mediaBase64 = pre.base64;
          mediaMime = pre.mime || mediaMime;
          mediaFilename = pre.filename || mediaFilename;
        }
      }

      // 先占位入库，管理端立刻可见「正在落盘」（勿等 peek 循环）
      if (!this.isPendingDiskBody(previousBody) && !this.isMediaPlaceholderBody(previousBody) && !alreadyFinal) {
        const pendingBody = this.buildPendingDiskBody(mediaFilename);
        await this.ingestArchivedItem({ ...baseItem, body: pendingBody });
        this.messageBodiesByFingerprint.set(fp, pendingBody);
        this.messageTypesByFingerprint.set(fp, type);
        this.syncedFingerprints.add(fp);
        this.status.synced_message_count++;
        this.lastError = null;
      } else if (this.canUpgradeMediaType(previousType, type)) {
        this.messageTypesByFingerprint.set(fp, type);
        await this.ingestArchivedItem({
          ...baseItem,
          body: this.isPendingDiskBody(previousBody) || this.isMediaPlaceholderBody(previousBody)
            ? (previousBody || this.buildPendingDiskBody(mediaFilename))
            : this.buildPendingDiskBody(mediaFilename)
        });
      }

      if (type === "file") {
        this.fileIngestByFingerprint.set(fp, {
          chat_type: baseItem.chat_type,
          conversation_id: chatId,
          group_name: baseItem.group_name,
          direction: baseItem.direction,
          self_account: baseItem.self_account,
          self_name: baseItem.self_name,
          peer_account: baseItem.peer_account,
          peer_name: baseItem.peer_name,
          sent_at: sentAt,
          filename: mediaFilename
        });
      }

      if (!mediaBase64 && type !== "file") {
        const peekDelays = [0, 100, 150, 200, 300, 400];
        for (let i = 0; i < peekDelays.length; i++) {
          if (peekDelays[i] > 0) await new Promise((r) => setTimeout(r, peekDelays[i]));
          const media = await this.peekPageMedia(mid);
          if (media?.base64) {
            mediaBase64 = media.base64;
            mediaMime = media.mime || mediaMime;
            mediaFilename = media.filename || mediaFilename;
            break;
          }
          if (message.previousId) {
            const oldMedia = await this.peekPageMedia(String(message.previousId).replace(/^tg:/, ""));
            if (oldMedia?.base64) {
              mediaBase64 = oldMedia.base64;
              mediaMime = oldMedia.mime || mediaMime;
              mediaFilename = oldMedia.filename || mediaFilename;
              break;
            }
          }
        }
      }

      // 文件：再等一轮预上传（seed 刚写入时可能还在传）
      if (type === "file" && !mediaBase64) {
        const pre2 = this.findPreUploaded(mediaFilename);
        if (pre2?.url) {
          await this.ingestArchivedItem({ ...baseItem, body: pre2.url, type: "file" });
          this.messageBodiesByFingerprint.set(fp, pre2.url);
          this.messageTypesByFingerprint.set(fp, "file");
          this.syncedFingerprints.add(fp);
          this.fileIngestByFingerprint.delete(fp);
          this.preUploadedFiles = this.preUploadedFiles.filter((m) => m !== pre2);
          this.status.synced_message_count++;
          return;
        }
        if (pre2?.base64) {
          mediaBase64 = pre2.base64;
          mediaMime = pre2.mime || mediaMime;
          mediaFilename = pre2.filename || mediaFilename;
        }
      }

      // 视频不得用 image/* 字节当成品（封面误抽）
      if (type === "video" && mediaMime && String(mediaMime).startsWith("image/")) {
        mediaBase64 = undefined;
      }

      if (mediaBase64) {
        this.messageBodiesByFingerprint.set(fp, "__pending_upload__");
        this.messageTypesByFingerprint.set(fp, type);
        this.mediaRetryCount.delete(fp);
        try {
          const bytes = Buffer.from(mediaBase64, "base64");
          await archiveMediaUploadQueue.enqueue({
            fingerprint: fp,
            bytes,
            filename: mediaFilename || `tg-${type}.bin`,
            mime: mediaMime || "application/octet-stream",
            chat_type: baseItem.chat_type,
            conversation_id: chatId,
            env_id: config.accountEnvId,
            platform: "telegram",
            remark: "TG归档附件",
            ingest: {
              group_name: baseItem.group_name,
              direction: baseItem.direction,
              type: type as "image" | "video" | "file" | "voice" | "sticker",
              self_account: baseItem.self_account,
              self_name: baseItem.self_name,
              peer_account: baseItem.peer_account,
              peer_name: baseItem.peer_name,
              caption: body && !this.isMediaPlaceholderBody(body) && !/^\[(image|video|file|voice|sticker)\]$/i.test(body)
                ? body
                : undefined,
              sent_at: sentAt
            }
          });
          // 入队落盘成功后再消费 seed
          if (pendingSeed) this.takePendingOutbound(String(type));
          if (type === "file") {
            this.preUploadedFiles = this.preUploadedFiles.filter(
              (m) => !this.fileNamesLooselyMatch(m.filename, mediaFilename || "")
            );
          }
          await this.dropPageMedia(mid);
          if (message.previousId) {
            await this.dropPageMedia(String(message.previousId).replace(/^tg:/, ""));
          }
        } catch (error) {
          this.messageBodiesByFingerprint.set(fp, this.buildPendingDiskBody(mediaFilename));
          throw error;
        }
        return;
      }

      const retries = (this.mediaRetryCount.get(fp) || 0) + 1;
      this.mediaRetryCount.set(fp, retries);
      // 勿用 [file] 覆盖服务端 pending（否则管理端永久「正在落盘」且无法升级）
      const maxRetry = type === "file" ? 80 : 40;
      this.messageBodiesByFingerprint.set(fp, this.buildPendingDiskBody(mediaFilename));
      this.messageTypesByFingerprint.set(fp, type);
      const retryMsg = { ...message, id: mid, previousId: undefined, hasMedia: true, mediaFilename };
      const waitMs =
        retries > maxRetry ? 8000
        : type === "file"
          ? (retries <= 12 ? 700 : retries <= 30 ? 1200 : 2500)
          : (retries <= 8 ? 500 : retries <= 16 ? 900 : 1500);
      setTimeout(() => {
        void this.syncMessage(retryMsg).catch((err) => {
          this.lastError = String(err);
          this.status.failed_sync_count++;
        });
      }, waitMs);
      return;
    }

    const fallbackBody = body || undefined;
    await this.ingestArchivedItem({ ...baseItem, body: fallbackBody });
    this.messageBodiesByFingerprint.set(fp, fallbackBody || "");
    this.messageTypesByFingerprint.set(fp, type);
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
