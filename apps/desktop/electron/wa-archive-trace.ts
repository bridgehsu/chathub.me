import { createHash } from "node:crypto";
import type { WebContents } from "electron";
import { archiveMediaUploadQueue } from "./archive-media-queue.js";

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
  | { kind: "message"; event: "created" | "updated" | "deleted"; message: RawTraceMessage }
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
  /** 页面侧已抽出媒体，主进程按 id 再取 */
  hasMedia?: boolean;
  /** 媒体二进制（base64）；仅主进程内存/落盘使用，不经 drain 批量回传 */
  mediaBase64?: string;
  mediaMime?: string;
  mediaFilename?: string;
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
  members?: Array<{
    account?: string;
    displayName?: string;
    phone?: string;
    role?: string;
    isAdmin?: boolean;
    joinedAt?: string;
  }>;
};

type WebContentsLike = Pick<WebContents, "executeJavaScript" | "isDestroyed">;

type ResolvePreSendBodyInput = {
  direction: "in" | "out";
  conversation_id: string;
  body?: string;
  sent_at?: string;
};

const TRACE_INJECTION = String.raw`
(() => {
  const w = window;
  if (w.__hxArchiveTrace?.version === "mvp7-archive-v37") return { installed: true, reused: true, attached: !!w.__hxArchiveTrace.attached, queue_size: w.__hxArchiveTrace.queue.length };
  // mediaById：大文件不进 drain 回传，避免 IPC 序列化失败把整批（含文本）丢掉
  // groupSnapshots：抑制无意义群「更新」刷屏；人数 0 不采纳
  // groupJoinTs：进群时间自管（创建批=建群时间；后续加人=添加当下）
  // kindById/fromMeById：消息入队时留档类型/方向，remove 时模型字段可能已拆空，据此兜底识别出站媒体
  // 热升级：丢掉旧版注入
  try { if (w.__hxArchiveTrace && w.__hxArchiveTrace.version !== "mvp7-archive-v37") w.__hxArchiveTrace = null; } catch (e) {}
  const state = { version: "mvp7-archive-v37", queue: [], mediaById: {}, outboundMedia: [], groupSnapshots: {}, groupJoinTs: {}, kindById: {}, fromMeById: {}, seen: {}, installed_at: new Date().toISOString(), installed_unix: Math.floor(Date.now() / 1000), attached: false, scanner_started: false };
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
    let account = "";
    let phoneAccount = "";
    let name = "";
    try {
      if (typeof w.require === "function") {
        const userPrefs = w.require("WAWebUserPrefsMeUser");
        // LID 时代 getMeUser 常为 @lid；电话在 getMaybeMePnUser / getMePNandLIDWids
        const meLid =
          (typeof userPrefs.getMaybeMeLidUser === "function" && userPrefs.getMaybeMeLidUser())
          || (typeof userPrefs.getMeUser === "function" && userPrefs.getMeUser())
          || (typeof userPrefs.getMaybeMeUser === "function" && userPrefs.getMaybeMeUser())
          || null;
        const mePn =
          (typeof userPrefs.getMaybeMePnUser === "function" && userPrefs.getMaybeMePnUser())
          || (typeof userPrefs.getMePnUserOrThrow === "function" && userPrefs.getMePnUserOrThrow())
          || null;
        try {
          const pair = typeof userPrefs.getMePNandLIDWids === "function" ? userPrefs.getMePNandLIDWids() : null;
          if (Array.isArray(pair)) {
            if (!mePn && pair[0]) phoneAccount = serializedId(pair[0]);
            if (!meLid && pair[1]) account = serializedId(pair[1]);
          }
        } catch (e) {}
        account = account || serializedId(meLid) || serializedId(mePn) || "";
        phoneAccount = phoneAccount || serializedId(mePn) || "";
        name = readString(userPrefs.getPushname?.()) || readString(userPrefs.getMaybeMeDisplayName?.()) || "";
      }
    } catch (e) {}
    if (!account) {
      try {
        const conn = w.Store?.Conn || {};
        account = serializedId(conn.wid) || serializedId(conn.me) || readString(conn.user);
        name = name || readString(conn.pushname) || readString(conn.name);
      } catch (e) {}
    }
    return { account, phoneAccount, name };
  };
  const getSelfPhoneDigits = () => {
    const self = getSelf();
    return phoneFromAny(self.phoneAccount) || phoneFromAny(self.account) || "";
  };
  const groupIdFromMessageId = (messageId) => {
    const match = String(messageId || "").match(/_(\d+@g\.us)(?:_|$)/);
    return match?.[1] || "";
  };
  const resolveChatId = (msg) => {
    const idSerialized = serializedId(msg.id);
    const idGroup = groupIdFromMessageId(idSerialized);
    if (idGroup) return idGroup;
    let directChatId =
      serializedId(msg.chatId)
      || serializedId(msg.chat?.id)
      || serializedId(msg.chat)
      || serializedId(msg.peerJid)
      || serializedId(msg.remote)
      || serializedId(msg.id?.remote);
    // LID 群会话：尽量解析回 @g.us，避免同一群拆成 lid / g.us 两个会话
    if (directChatId && directChatId.indexOf("@lid") >= 0) {
      try {
        const chat = readChat(directChatId);
        const meta = resolveGroupMetadata(directChatId, chat);
        const candidates = [
          serializedId(meta.id),
          serializedId(meta.groupId),
          serializedId(chat?.id),
          serializedId(chat?.groupMetadata?.id)
        ];
        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          if (c && c.endsWith("@g.us")) return c;
        }
      } catch (e) {}
    }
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
  const toIsoFromUnix = (ts) => {
    if (typeof ts !== "number" || !(ts > 0)) return "";
    const ms = ts > 1e12 ? ts : ts * 1000;
    try { return new Date(ms).toISOString(); } catch (e) { return ""; }
  };
  /**
   * WA 成员对象无进群时间。规则：
   * - 首批成员（建群 / 首次非空快照）：进群时间 = 群创建时间
   * - 相对上次快照新增的成员：进群时间 = 捕获当下
   * - 已记录过的账号：沿用本地 groupJoinTs，避免被空值冲掉
   */
  const applyMemberJoinTimes = (groupId, members, creationIso) => {
    if (!groupId || !Array.isArray(members) || !members.length) return members || [];
    if (!state.groupJoinTs[groupId]) state.groupJoinTs[groupId] = {};
    const joinMap = state.groupJoinTs[groupId];
    const prev = state.groupSnapshots[groupId] || {};
    const prevAccounts = {};
    String(prev.accountKey || "").split(",").forEach((a) => { if (a) prevAccounts[a] = true; });
    const hadRoster = !!prev.initialSealed;
    const createIso = creationIso || prev.creationIso || "";
    const nowIso = new Date().toISOString();
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m || !m.account) continue;
      if (joinMap[m.account]) {
        m.joinedAt = joinMap[m.account];
        continue;
      }
      let iso = "";
      if (!hadRoster) {
        iso = createIso || nowIso;
      } else if (!prevAccounts[m.account]) {
        iso = nowIso;
      }
      if (iso) {
        joinMap[m.account] = iso;
        m.joinedAt = iso;
      }
    }
    return members;
  };
  /** 未命名群：用成员昵称拼展示名（与 WhatsApp 侧栏类似） */
  const digitsOnlyPhone = (raw) => {
    const d = String(raw || "").replace(/[^0-9]/g, "");
    return (d.length >= 8 && d.length <= 15) ? d : "";
  };
  /** 从 Wid / 字符串抽出电话数字；@lid 不是电话 */
  const phoneFromAny = (value) => {
    if (value == null || value === "") return "";
    if (typeof value === "object") {
      const sid = serializedId(value);
      if (sid && sid.indexOf("@lid") < 0) {
        const before = sid.includes("@") ? sid.slice(0, sid.indexOf("@")) : sid;
        const fromSid = digitsOnlyPhone(before);
        if (fromSid) return fromSid;
      }
      const user = digitsOnlyPhone(readString(value.user) || readString(value._serialized));
      if (user) return user;
      return digitsOnlyPhone(readString(value));
    }
    const s = String(value);
    if (s.indexOf("@lid") >= 0) return "";
    if (s.includes("@")) return digitsOnlyPhone(s.slice(0, s.indexOf("@")));
    return digitsOnlyPhone(s);
  };
  /** @lid 成员常见无 phoneNumber：优先本人 PN / ApiContact / lidPnCache / Contact */
  const resolveMemberPhone = (p, account) => {
    try {
      const acc = String(account || "");
      const self = getSelf();
      if (
        (acc && (acc === self.account || acc === self.phoneAccount
          || (self.account && acc.split("@")[0] === self.account.split("@")[0])
          || (self.phoneAccount && acc.split("@")[0] === self.phoneAccount.split("@")[0])))
        || p?.isMe === true
        || p?.contact?.isMe === true
      ) {
        const mePhone = getSelfPhoneDigits();
        if (mePhone) return mePhone;
      }
      const direct =
        phoneFromAny(p?.pn)
        || phoneFromAny(p?.__x_pn)
        || phoneFromAny(p?.contact?.phoneNumber)
        || phoneFromAny(p?.contact?.phone)
        || phoneFromAny(p?.phoneNumber)
        || phoneFromAny(p?.contact?.userid)
        || phoneFromAny(p?.userid);
      if (direct) return direct;
      if (acc && acc.indexOf("@lid") < 0) {
        const fromAcc = phoneFromAny(acc);
        if (fromAcc) return fromAcc;
      }
      let Contact = null;
      let ApiContact = null;
      let lidPnCache = null;
      let WidFactory = null;
      let ContactGetters = null;
      try { Contact = w.require("WAWebCollections").Contact; } catch (e) {}
      try {
        ApiContact = w.require("WAWebApiContact");
        lidPnCache = ApiContact?.lidPnCache || null;
      } catch (e) {}
      try {
        if (!lidPnCache) {
          const mod = w.require("WAWebLidPnCache") || w.require("WAWebLidPnMapping") || null;
          lidPnCache = mod?.lidPnCache || mod || null;
        }
      } catch (e) {}
      try { WidFactory = w.require("WAWebWidFactory"); } catch (e) {}
      try { ContactGetters = w.require("WAWebContactGetters"); } catch (e) {}
      const asWid = (id) => {
        if (!id) return null;
        if (typeof id === "object" && (id.user != null || id._serialized || id.server)) return id;
        try {
          if (WidFactory?.createWid) return WidFactory.createWid(String(id));
        } catch (e) {}
        return id;
      };
      const phoneFromLidApis = (id) => {
        if (!id) return "";
        const wid = asWid(id);
        const tryGet = (fn) => {
          if (typeof fn !== "function") return "";
          try {
            return phoneFromAny(fn(wid));
          } catch (e) {
            return "";
          }
        };
        let fromCache = "";
        try {
          const entry = lidPnCache?.getLidEntry?.(wid);
          fromCache = phoneFromAny(entry?.phoneNumber) || phoneFromAny(entry?.pn);
        } catch (e) {}
        return (
          fromCache
          || tryGet(ApiContact?.getPhoneNumber)
          || tryGet(lidPnCache?.getPhoneNumber)
          || tryGet(ApiContact?.getPnIfLidIsLatestMapping)
          || tryGet(ApiContact?.getAlternateUserWid)
        );
      };
      const fromLid =
        phoneFromLidApis(account)
        || phoneFromLidApis(p?.id)
        || phoneFromLidApis(p?.wid)
        || phoneFromLidApis(p?.contact?.id)
        || phoneFromLidApis(serializedId(p?.id))
        || phoneFromLidApis(serializedId(p?.contact?.id));
      if (fromLid) return fromLid;
      const tryContact = (id) => {
        if (!id || !Contact) return "";
        let c = null;
        try {
          const wid = asWid(id);
          c = Contact.get?.(wid) || Contact.get?.(id);
        } catch (e) {}
        if (!c && typeof Contact.findContact === "function") {
          try { c = Contact.findContact(id); } catch (e) {}
        }
        if (!c) return "";
        let fromGetter = "";
        try {
          fromGetter =
            phoneFromAny(ContactGetters?.getUserid?.(c))
            || phoneFromAny(ContactGetters?.getPhoneNumber?.(c));
        } catch (e) {}
        return (
          fromGetter
          || phoneFromAny(c.phoneNumber)
          || phoneFromAny(c.phone)
          || phoneFromAny(c.userid)
          || phoneFromAny(c.pn)
          || phoneFromAny(c.id)
        );
      };
      return (
        tryContact(account)
        || tryContact(serializedId(p?.id))
        || tryContact(serializedId(p?.contact?.id))
        || tryContact(serializedId(p?.wid))
        || ""
      );
    } catch (e) {}
    return "";
  };
  /**
   * LID→PN 常需先 queryWidExists 才写入缓存（与 wwebjs enforceLidAndPnRetrieval 一致）。
   * 注意：query 返回的 wid 仍可能是 @lid，不能当电话；应再读 getPhoneNumber / lidPnCache。
   */
  const resolvePhoneByAccountAsync = async (account) => {
    const acc = String(account || "").trim();
    if (!acc) return "";
    const self = getSelf();
    if (
      isSameWaAccount(acc, self.account)
      || isSameWaAccount(acc, self.phoneAccount)
    ) {
      const mePhone = getSelfPhoneDigits();
      if (mePhone) return mePhone;
    }
    const sync = resolveMemberPhone(null, acc);
    if (sync) return sync;
    try {
      if (typeof w.WWebJS?.enforceLidAndPnRetrieval === "function") {
        const pair = await w.WWebJS.enforceLidAndPnRetrieval(acc);
        const fromPair = phoneFromAny(pair?.phone) || phoneFromAny(pair?.pn);
        if (fromPair) return fromPair;
      }
    } catch (e) {}
    try {
      const WidFactory = w.require("WAWebWidFactory");
      const ApiContact = w.require("WAWebApiContact");
      const lidPnCache = ApiContact?.lidPnCache || null;
      const wid = WidFactory.createWid(acc);
      const isLid = (wid && (wid.server === "lid" || (typeof wid.isLid === "function" && wid.isLid()))) || acc.indexOf("@lid") >= 0;
      const readPn = () =>
        phoneFromAny(ApiContact.getPhoneNumber?.(wid))
        || phoneFromAny(lidPnCache?.getPhoneNumber?.(wid))
        || phoneFromAny(lidPnCache?.getLidEntry?.(wid)?.phoneNumber)
        || phoneFromAny(ApiContact.getPnIfLidIsLatestMapping?.(wid))
        || phoneFromAny(ApiContact.getAlternateUserWid?.(wid));
      if (!isLid) {
        return phoneFromAny(wid) || phoneFromAny(acc) || readPn() || "";
      }
      let phone = readPn();
      if (phone) return phone;
      try {
        await w.require("WAWebQueryExistsJob").queryWidExists(wid);
      } catch (e) {}
      phone = readPn();
      if (phone) return phone;
      // 部分版本 query 后映射写在 Contact.phoneNumber
      try {
        const Contact = w.require("WAWebCollections").Contact;
        const c = Contact.get?.(wid) || Contact.get?.(acc);
        phone =
          phoneFromAny(c?.phoneNumber)
          || phoneFromAny(c?.userid)
          || phoneFromAny(c?.pn);
        if (phone) return phone;
      } catch (e) {}
    } catch (e) {}
    return "";
  };
  const enrichMembersPhones = async (members) => {
    const list = Array.isArray(members) ? members.slice() : [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i] || {};
      if (String(m.phone || "").trim()) continue;
      if (!m.account) continue;
      try {
        const phone = await resolvePhoneByAccountAsync(m.account);
        if (phone) list[i] = Object.assign({}, m, { phone });
      } catch (e) {}
    }
    return list;
  };
  const listParticipants = (meta) => {
    const out = [];
    try {
      let arr = [];
      if (typeof meta.participants?.getModelsArray === "function") arr = meta.participants.getModelsArray() || [];
      else if (typeof meta.participants?.getModels === "function") arr = meta.participants.getModels() || [];
      else if (Array.isArray(meta.participants)) arr = meta.participants;
      else if (Array.isArray(meta.participants?.models)) arr = meta.participants.models;
      for (let i = 0; i < arr.length && out.length < 2000; i++) {
        const p = arr[i];
        const account =
          serializedId(p?.id)
          || serializedId(p?.wid)
          || serializedId(p?.contact?.id)
          || serializedId(p?.contact)
          || "";
        if (!account) continue;
        const displayName =
          readString(p?.contact?.pushname)
          || readString(p?.contact?.name)
          || readString(p?.contact?.formattedName)
          || readString(p?.pushname)
          || readString(p?.name)
          || readString(p?.formattedName)
          || "";
        const isAdmin = !!(p?.isAdmin || p?.isSuperAdmin || p?.__x_isAdmin || p?.__x_isSuperAdmin);
        const role = p?.isSuperAdmin || p?.__x_isSuperAdmin ? "owner" : isAdmin ? "admin" : "member";
        const phone = resolveMemberPhone(p, account);
        out.push({ account, displayName, phone, role, isAdmin, joinedAt: "" });
      }
    } catch (e) {}
    return out;
  };
  const titleFromParticipants = (meta) => {
    try {
      const arr = listParticipants(meta);
      const names = [];
      for (let i = 0; i < arr.length && names.length < 4; i++) {
        const n = arr[i].displayName;
        if (n && names.indexOf(n) < 0) names.push(n);
      }
      return names.length ? names.join("、") : "";
    } catch (e) {
      return "";
    }
  };
  const isWeakGroupTitle = (t) => {
    const s = String(t || "").trim();
    if (!s) return true;
    if (/\*{2,}/.test(s) && /\d/.test(s)) return true;
    // 成员昵称拼接（如「A、B」）不是正式群名
    if (/[、,]/.test(s) && s.split(/[、,]/).filter((p) => p.trim()).length >= 2) return true;
    const compact = s.replace(/\s/g, "");
    const digits = compact.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length >= Math.ceil(compact.length * 0.6)) return true;
    return false;
  };
  const pickStrongTitle = (candidates) => {
    let weak = "";
    for (let i = 0; i < candidates.length; i++) {
      const t = String(candidates[i] || "").trim();
      if (!t) continue;
      if (!isWeakGroupTitle(t)) return t;
      if (!weak) weak = t;
    }
    return weak;
  };
  const readGroupTitle = (chatId, chat, meta) => {
    const attrs = chat && chat.attributes && typeof chat.attributes === "object" ? chat.attributes : {};
    // 只认正式 subject，避免 formattedTitle/联系人名在多端间抖动成「标题变更」
    const subject = pickStrongTitle([
      readString(meta.subject),
      readString(meta.__x_subject)
    ]);
    if (subject) return subject;
    const fallbacks = [
      readString(chat?.formattedTitle),
      readString(chat?.__x_formattedTitle),
      readString(attrs.formattedTitle),
      readString(chat?.name),
      readString(chat?.__x_name),
      readString(attrs.name)
    ];
    try {
      let Contact = w.Store?.Contact;
      if (!Contact && typeof w.require === "function") {
        try { Contact = w.require("WAWebCollections").Contact; } catch (e) {}
      }
      if (Contact && typeof Contact.get === "function" && chatId) {
        let c = Contact.get(chatId);
        if (!c) {
          try { c = Contact.get(w.require("WAWebWidFactory").createWid(chatId)); } catch (e) {}
        }
        if (c) {
          fallbacks.push(
            readString(c.name),
            readString(c.formattedName),
            readString(c.displayName),
            readString(c.pushname),
            readString(c.verifiedName)
          );
        }
      }
    } catch (e) {}
    const picked = pickStrongTitle(fallbacks);
    // 不用成员昵称拼接当标题，避免建群瞬间刷出「A、B」标题变更
    return picked || "";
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
    const creatorId = serializedId(meta.owner) || serializedId(chat?.owner) || serializedId(attrs.owner);
    let creatorName = readString(meta.owner?.pushname) || readString(meta.owner?.name) || "";
    if (!creatorName && creatorId) {
      try {
        let Contact = w.Store?.Contact;
        if (!Contact && typeof w.require === "function") {
          try { Contact = w.require("WAWebCollections").Contact; } catch (e) {}
        }
        let c = Contact?.get?.(creatorId);
        if (!c && typeof w.require === "function") {
          try { c = Contact?.get?.(w.require("WAWebWidFactory").createWid(creatorId)); } catch (e) {}
        }
        creatorName = readString(c?.pushname) || readString(c?.name) || readString(c?.formattedName) || "";
      } catch (e) {}
    }
    return {
      title: readGroupTitle(chatId, chat, meta),
      memberCount: readMemberCount(chatId, chat, meta),
      creator: creatorId,
      creatorName,
      creationIso: toIsoFromUnix(readNumber(meta.creation) || readNumber(meta.__x_creation)),
      members: listParticipants(meta)
    };
  };
  /** 有成员名单时以名单为准；Store.size 加人滞后偏低、踢人滞后偏高，勿盲目取 max */
  const effectiveMemberCount = (declared, members) => {
    const listLen = Array.isArray(members) ? members.length : 0;
    if (listLen > 0) return listLen;
    const n = typeof declared === "number" && declared > 0 ? declared : 0;
    return n > 0 ? n : undefined;
  };
  const enqueue = (event) => {
    // 媒体二进制只放 mediaById，队列里只留轻量字段
    if (event && event.kind === "message" && event.message && event.message.mediaBase64 && event.message.id) {
      state.mediaById[event.message.id] = {
        base64: event.message.mediaBase64,
        mime: event.message.mediaMime || "",
        filename: event.message.mediaFilename || ""
      };
      event.message.hasMedia = true;
      delete event.message.mediaBase64;
    }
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
  const bytesToBase64 = (bytes) => {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };
  const defaultMimeForType = (type) => {
    if (type === "video") return "video/mp4";
    if (type === "image") return "image/jpeg";
    if (type === "sticker") return "image/webp";
    if (type === "ptt" || type === "audio") return "audio/ogg";
    if (type === "document") return "application/octet-stream";
    return "application/octet-stream";
  };
  const defaultFilenameForType = (type, mime) => {
    const ext =
      (mime && mime.indexOf("mp4") >= 0) ? ".mp4"
      : (mime && mime.indexOf("webp") >= 0) ? ".webp"
      : (mime && mime.indexOf("png") >= 0) ? ".png"
      : (mime && mime.indexOf("jpeg") >= 0) ? ".jpg"
      : (mime && mime.indexOf("ogg") >= 0) ? ".ogg"
      : (type === "video") ? ".mp4"
      : (type === "image" || type === "sticker") ? ".jpg"
      : (type === "ptt" || type === "audio") ? ".ogg"
      : ".bin";
    return "wa-" + type + ext;
  };
  const tryReadBlobLike = async (blob, mime) => {
    if (!blob) return null;
    try {
      if (typeof blob.arrayBuffer === "function") {
        const buf = await blob.arrayBuffer();
        if (buf && buf.byteLength > 0 && buf.byteLength <= 80 * 1024 * 1024) {
          return { bytes: new Uint8Array(buf), mime: blob.type || mime };
        }
      }
    } catch (e) {}
    try {
      if (typeof blob.url === "function") {
        const u = blob.url();
        if (u) {
          const res = await fetch(u);
          if (res.ok) {
            const buf = await res.arrayBuffer();
            if (buf.byteLength > 0 && buf.byteLength <= 80 * 1024 * 1024) {
              return { bytes: new Uint8Array(buf), mime: blob.type || mime };
            }
          }
        }
      }
    } catch (e) {}
    return null;
  };
  /** 提取媒体字节；视频/文件走上传，不塞进 body。 */
  const tryExtractMedia = async (input) => {
    const msg = messageData(input);
    const type = (readString(msg.type) || readString(msg.__x_type) || "").toLowerCase();
    if (!["image", "video", "ptt", "audio", "sticker", "document"].includes(type)) return null;
    const md = msg.mediaData || msg.__x_mediaData || {};
    const mime = readString(md.mimetype) || readString(msg.mimetype) || defaultMimeForType(type);
    const filename = readString(msg.filename) || readString(md.filename) || defaultFilenameForType(type, mime);

    // 桌面端刚发出的素材：主进程已注入 outboundMedia，优先用原文件字节（避免 Store 未就绪落成 [image]）
    try {
      if (Array.isArray(state.outboundMedia) && state.outboundMedia.length) {
        const now = Date.now();
        state.outboundMedia = state.outboundMedia.filter((m) => m && now - (m.at || 0) < 180000);
        const want =
          type === "document" ? ["document", "file"]
          : type === "ptt" || type === "audio" ? ["ptt", "audio", "voice"]
          : type === "sticker" ? ["sticker", "image"]
          : [type];
        const idx = state.outboundMedia.findIndex((m) => want.includes(String(m.type || "").toLowerCase()));
        if (idx >= 0) {
          const hit = state.outboundMedia.splice(idx, 1)[0];
          if (hit && hit.base64) {
            return {
              base64: hit.base64,
              mime: hit.mime || mime,
              filename: hit.filename || filename
            };
          }
        }
      }
    } catch (e) {}

    try {
      const url = readString(md.renderableUrl) || readString(msg.renderableUrl);
      if (url) {
        const res = await fetch(url);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 0 && buf.byteLength <= 80 * 1024 * 1024) {
            return { base64: bytesToBase64(new Uint8Array(buf)), mime: res.headers.get("content-type") || mime, filename };
          }
        }
      }
    } catch (e) {}

    try {
      const fromBlob = await tryReadBlobLike(md.mediaBlob || msg.mediaBlob, mime);
      if (fromBlob) return { base64: bytesToBase64(fromBlob.bytes), mime: fromBlob.mime || mime, filename };
    } catch (e) {}

    try {
      let DM = w.Store && w.Store.DownloadManager;
      if (!DM && typeof w.require === "function") {
        try { DM = w.require("WAWebDownloadManager"); } catch (e) {}
      }
      const download = DM && (DM.downloadAndMaybeDecrypt || DM.downloadAndDecrypt);
      if (typeof download === "function" && (msg.mediaKey || msg.directPath || md.mediaKey)) {
        const decrypted = await download.call(DM, {
          directPath: msg.directPath || md.directPath,
          encFilehash: msg.encFilehash || md.encFilehash,
          filehash: msg.filehash || md.filehash,
          mediaKey: msg.mediaKey || md.mediaKey,
          mediaKeyTimestamp: msg.mediaKeyTimestamp || md.mediaKeyTimestamp,
          mimetype: mime,
          type: msg.type || type
        });
        if (decrypted instanceof ArrayBuffer && decrypted.byteLength > 0 && decrypted.byteLength <= 80 * 1024 * 1024) {
          return { base64: bytesToBase64(new Uint8Array(decrypted)), mime, filename };
        }
        const fromDec = await tryReadBlobLike(decrypted, mime);
        if (fromDec) return { base64: bytesToBase64(fromDec.bytes), mime: fromDec.mime || mime, filename };
      }
    } catch (e) {}

    // DOM 气泡图/视频源兜底（出站缩略图常已渲染）
    try {
      const sid = serializedId(msg.id) || "";
      if (sid) {
        const safe = String(sid).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const node =
          document.querySelector('[data-id="' + safe + '"]')
          || document.querySelector('[data-id="' + safe.replace(/@/g, "\\\\@") + '"]');
        if (node) {
          if (type === "video") {
            const video = node.querySelector("video");
            const vurl = video && (video.currentSrc || video.src);
            if (vurl) {
              const res = await fetch(vurl);
              if (res.ok) {
                const buf = await res.arrayBuffer();
                if (buf.byteLength > 0 && buf.byteLength <= 80 * 1024 * 1024) {
                  return { base64: bytesToBase64(new Uint8Array(buf)), mime: res.headers.get("content-type") || mime, filename };
                }
              }
            }
          }
          if (type === "image" || type === "sticker" || type === "video") {
            const img = node.querySelector("img[src]");
            const iurl = img && (img.currentSrc || img.src);
            if (iurl) {
              const res = await fetch(iurl);
              if (res.ok) {
                const buf = await res.arrayBuffer();
                if (buf.byteLength >= 400 && buf.byteLength <= 80 * 1024 * 1024) {
                  return {
                    base64: bytesToBase64(new Uint8Array(buf)),
                    mime: res.headers.get("content-type") || (type === "sticker" ? "image/webp" : "image/jpeg"),
                    filename
                  };
                }
              }
            }
          }
        }
      }
    } catch (e) {}

    // 最后兜底：图片/贴纸正文里的缩略图 base64（可比 [image] 占位，管理端可预览）
    if (type === "image" || type === "sticker") {
      const thumb = readString(msg.body) || readString(msg.__x_body) || readString(md.preview) || "";
      const compact = thumb.replace(/\s/g, "");
      if (compact.length >= 64 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
        return { base64: compact, mime: mime || "image/jpeg", filename };
      }
    }
    return null;
  };
  const looksLikeRawBase64 = (value) => {
    const t = (value || "").replace(/\s/g, "");
    return t.length >= 64 && /^[A-Za-z0-9+/]+={0,2}$/.test(t);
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
    const chat = chatId ? readChat(chatId) : { title: "", memberCount: undefined, creator: "", creatorName: "" };
    const meta = chatId ? resolveGroupMetadata(chatId, chat) : {};
    const isGroup =
      chatId.endsWith("@g.us")
      || !!(meta && (meta.participants || meta.groupId || meta.__x_participants || meta.subject || meta.descId))
      || !!(chat && (chat.isGroup === true || chat.__x_isGroup === true || chat.groupMetadata));
    const caption = readString(msg.caption) || "";
    const rawBody = readString(msg.body) || readString(msg.__x_body) || readString(msg.conversation) || readString(msg.text);
    const type = readString(msg.type) || readString(msg.__x_type) || "chat";
    // 媒体消息 body 常为缩略图 base64，文案优先用 caption
    const body = caption || (looksLikeRawBase64(rawBody) ? "" : rawBody);
    const timestamp = readNumber(msg.timestamp) ?? readNumber(msg.t) ?? readNumber(msg.__x_t);
    const fromMe = readBoolean(msg.fromMe) || readBoolean(msg.id?.fromMe) || readBoolean(msg.isSentByMe) || readBoolean(msg.self);
    // 稳定 id：禁止把正文拼进临时 id（编辑后 body 变了会生成新指纹 → 管理端出现两条）
    // 无正式 WA id 时 id 留空，等 change:id 后再入库
    const stableId = id;
    const headerTitle = (() => {
      try {
        const el = document.querySelector("#main header span[title], #main header [data-testid='conversation-info-header-chat-title']");
        return readString(el?.getAttribute?.("title")) || readString(el?.textContent);
      } catch (e) { return ""; }
    })();
    const resolveContactName = (wid) => {
      if (!wid) return "";
      try {
        const collections = typeof w.require === "function" ? w.require("WAWebCollections") : null;
        const Contact = collections?.Contact || w.Store?.Contact;
        if (!Contact) return "";
        let c = Contact.get?.(wid);
        if (!c && typeof w.require === "function") {
          try {
            const factory = w.require("WAWebWidFactory");
            c = Contact.get?.(factory.createWid(wid));
          } catch (e) { /* ignore */ }
        }
        return readString(c?.pushname)
          || readString(c?.name)
          || readString(c?.formattedName)
          || readString(c?.displayName)
          || readString(c?.verifiedName)
          || "";
      } catch (e) {
        return "";
      }
    };
    // 单聊 peer=会话对方（与 fromMe 无关）；群聊 peer=该条消息的实际发送成员
    const peerJid = isGroup
      ? (fromMe ? "" : (author || from))
      : (fromMe ? (to || chatId) : (from || chatId));
    const peerName = isGroup
      ? (
        fromMe
          ? ""
          : (
            readString(msg.senderObj?.pushname)
            || readString(msg.senderObj?.name)
            || readString(msg.notifyName)
            || readString(msg.contact?.pushname)
            || readString(msg.contact?.name)
            || resolveContactName(peerJid)
            || ""
          )
      )
      : (
        chat.title
        || headerTitle
        || resolveContactName(peerJid)
        || readString(msg.chat?.contact?.pushname)
        || readString(msg.chat?.contact?.name)
        || readString(msg.senderObj?.pushname)
        || readString(msg.notifyName)
        || ""
      );
    return {
      id: stableId,
      chatId,
      from,
      to,
      author,
      fromMe,
      body,
      type,
      timestamp,
      isGroup,
      groupName: isGroup ? (chat.title || headerTitle || "") : "",
      selfAccount: self.account,
      selfName: self.name,
      peerName,
      ack: readNumber(msg.ack)
    };
  };
  const isRevokedMessage = (msg, message) => {
    const t = String(message?.type || readString(msg?.type) || readString(msg?.__x_type) || "").toLowerCase();
    if (t === "revoked") return true;
    if (msg?.isRevoked === true || msg?.__x_isRevoked === true) return true;
    // WA 撤回后常见：subtype / protocolMessageType 标记撤销
    const subtype = String(readString(msg?.subtype) || readString(msg?.protocolMessageType) || "").toLowerCase();
    if (subtype.includes("revoke") || subtype === "message_revoke_for_everyone" || subtype === "message_revoke_me") return true;
    // protocol + 空正文，且曾是聊天类：按撤回处理
    if (t === "protocol") {
      const body = String(message?.body || "").trim();
      if (!body) return true;
    }
    return false;
  };
  const isRecentNewMessage = (msg, message) => {
    if (!message.id || !message.chatId) return false;
    if (String(message.id).startsWith("tmp:")) return false;
    if (isRevokedMessage(msg, message)) return false;
    if (msg?.isNewMsg === true) return true;
    // 自己发出的消息一律采集（不要求 body），避免出站漏档
    if (message.fromMe === true) return true;
    if (typeof message.ack === "number" && message.ack >= 1) return true;
    if (typeof message.timestamp !== "number") return false;
    // 放宽窗口：私聊刚加载的历史/ack 未置位的文本也尽量采，后端按 fingerprint 去重不会刷屏
    return message.timestamp >= state.installed_unix - 300;
  };
  const enqueueCreatedMessage = (msg) => {
    const data = messageData(msg);
    if (data?.type === "ciphertext") return;
    const message = normalizeMessage(msg);
    // 撤回/删除占位绝不新建归档行，否则管理端会出现「原文一条 + 删除一条」
    if (isRevokedMessage(data, message)) return;
    // 必须等正式 WA id；临时 id/空 id 入库会在编辑删除时裂成两条
    if (!message.id || String(message.id).startsWith("tmp:")) return;
    // 留档类型/方向：WA 上传出站媒体时会 remove 临时模型，彼时字段常已拆空，remove 守卫靠这份留档兜底
    try {
      state.kindById[message.id] = String(message.type || "");
      if (message.fromMe === true) state.fromMeById[message.id] = true;
      const kindKeys = Object.keys(state.kindById);
      if (kindKeys.length > 5000) {
        kindKeys.slice(0, kindKeys.length - 4000).forEach((k) => {
          delete state.kindById[k];
          delete state.fromMeById[k];
        });
      }
    } catch (e) {}
    if (!isRecentNewMessage(data, message)) return;
    if (wasSeen("message:create:" + message.id)) return;
    // 自己在群内发言时也补采成员电话（静默更新，不刷标题/人数流水）
    if (message.isGroup && message.fromMe === true && message.chatId) {
      try { schedulePhoneEnrich(message.chatId); } catch (e) {}
    }
    const type = (message.type || "").toLowerCase();
    const mediaTypes = ["image", "video", "ptt", "audio", "sticker", "document"];
    if (mediaTypes.includes(type)) {
      // 先立刻入队轻量事件；媒体异步写入 mediaById，不阻塞、不塞进 drain 载荷
      message.hasMedia = true;
      enqueue({ kind: "message", event: "created", message: { ...message } });
      enqueueGroupFromMessage(message, data || msg);
      void (async () => {
        let media = null;
        for (let i = 0; i < 10; i++) {
          media = await tryExtractMedia(msg);
          if (media && media.base64) break;
          await new Promise((r) => setTimeout(r, 400));
        }
        if (media && media.base64 && message.id) {
          state.mediaById[message.id] = {
            base64: media.base64,
            mime: media.mime || "",
            filename: media.filename || ""
          };
          // 媒体就绪后补一次 updated，避免主进程已先落成 [image] 占位后不再上传
          enqueue({ kind: "message", event: "updated", message: { ...message, hasMedia: true } });
        }
      })();
      return;
    }
    enqueue({ kind: "message", event: "created", message });
    enqueueGroupFromMessage(message, data || msg);
  };
  const enqueueDeletedMessage = (msg) => {
    const message = normalizeMessage(msg);
    // 协议撤回消息的 id 是新的；优先解析被撤原文的 key，保证与入库 fingerprint 一致
    let targetId = message.id || "";
    try {
      const data = messageData(msg);
      const orig =
        serializedId(data?.protocolMessage?.key)
        || serializedId(data?.protocolMessage?.key?.id)
        || serializedId(msg?.protocolMessage?.key)
        || serializedId(msg?.protocolMessageKey)
        || serializedId(data?.latestEditMsgKey)
        || "";
      if (orig) targetId = orig;
    } catch (e) { /* ignore */ }
    if (!targetId || String(targetId).startsWith("tmp:")) return;
    if (wasSeen("message:delete:" + targetId)) return;
    message.id = targetId;
    message.type = "revoked";
    enqueue({ kind: "message", event: "deleted", message });
  };
  /** 仅在创建/解散，或标题/正数人数/成员名单相对上次快照有变化时上报 */
  const emitGroupIfChanged = (groupId, info, event) => {
    if (!groupId || !groupId.endsWith("@g.us")) return;
    const prev = state.groupSnapshots[groupId] || {};
    let title = (info.title || "").trim();
    // 本地已有正式标题时，忽略电话类弱标题，避免多客服端互相刷「标题变更」
    if (title && isWeakGroupTitle(title) && prev.title && !isWeakGroupTitle(prev.title)) {
      title = prev.title;
    } else if (!title && prev.title) {
      title = prev.title;
    }
    const countRaw = typeof info.memberCount === "number" && info.memberCount > 0 ? info.memberCount : undefined;
    const creationIso = info.creationIso || prev.creationIso || "";
    const members = applyMemberJoinTimes(
      groupId,
      Array.isArray(info.members) ? info.members.map((m) => ({ ...m })) : [],
      creationIso
    );
    const count = effectiveMemberCount(countRaw, members);
    const accountKey = members
      .map((m) => String((m && m.account) || ""))
      .filter(Boolean)
      .sort()
      .join(",");
    const memberKey = members
      .map((m) => String((m && m.account) || "") + "|" + String((m && m.joinedAt) || ""))
      .filter((s) => s && s !== "|")
      .sort()
      .join(",");
    // 电话后填（LID→PN 异步可见）时也要再上报，否则后台一直空号
    const phoneKey = members
      .map((m) => String((m && m.account) || "") + "|" + String((m && m.phone) || ""))
      .filter((s) => s && s !== "|")
      .sort()
      .join(",");
    const force = event === "created" || event === "dissolved";
    const titleChanged = !!title && title !== (prev.title || "");
    const countChanged = count != null && prev.memberCount != null && count !== prev.memberCount;
    const firstCount = count != null && prev.memberCount == null;
    const membersChanged = (!!accountKey && accountKey !== (prev.accountKey || ""))
      || (!!memberKey && memberKey !== (prev.memberKey || ""))
      || (!!phoneKey && phoneKey !== (prev.phoneKey || ""));
    if (!force && !titleChanged && !countChanged && !firstCount && !membersChanged) return;
    state.groupSnapshots[groupId] = {
      title: title || prev.title || "",
      memberCount: count != null ? count : prev.memberCount,
      accountKey: accountKey || prev.accountKey || "",
      memberKey: memberKey || prev.memberKey || "",
      phoneKey: phoneKey || prev.phoneKey || "",
      creationIso: creationIso || prev.creationIso || "",
      // 首次出现非空成员名单后封板：之后新增账号按「添加当下」记进群时间
      initialSealed: !!(prev.initialSealed || accountKey)
    };
    const now = new Date().toISOString();
    enqueue({
      kind: "group",
      event: event || "updated",
      group: {
        groupId,
        title: title || prev.title || "",
        creator: info.creator || "",
        creatorName: info.creatorName || "",
        memberCount: count,
        members,
        createdAt: event === "created" ? (creationIso || now) : undefined,
        updatedAt: event === "dissolved" ? undefined : now,
        dissolvedAt: event === "dissolved" ? (info.dissolvedAt || now) : undefined
      }
    });
  };
  const accountUserKey = (id) => {
    const s = String(id || "");
    if (!s) return "";
    return s.includes("@") ? s.slice(0, s.indexOf("@")) : s;
  };
  const isSameWaAccount = (a, b) => {
    if (!a || !b) return false;
    if (String(a) === String(b)) return true;
    const ua = accountUserKey(a);
    const ub = accountUserKey(b);
    return !!ua && !!ub && ua === ub;
  };
  const isLocalGroupOwner = (creatorId) => {
    const self = getSelf();
    return isSameWaAccount(self.account, creatorId) || isSameWaAccount(self.phoneAccount, creatorId);
  };
  /** 仅本地主动群操作（建群/改名/加踢等 fromMe 通知）才上报；被动看到别人操作不上报 */
  const isActiveGroupOpMessage = (message, raw) => {
    if (!message || message.isGroup !== true || message.fromMe !== true) return false;
    const type = String(message.type || "").toLowerCase();
    const subtype = String(
      readString(raw?.subtype)
      || readString(raw?.protocolMessageType)
      || readString(message.subtype)
      || ""
    ).toLowerCase();
    if (type === "gp2" || type === "notification_template" || type === "e2e_notification" || type === "notification") {
      return true;
    }
    if (subtype && /subject|add|remove|invite|create|modify|promote|demote|leave|delete|picture|description/.test(subtype)) {
      return true;
    }
    return false;
  };
  const pendingGroupReports = {};
  /** 主动上报后异步 queryWidExists 补电话；此前若同步为空会直接跳过导致永远无号 */
  const schedulePhoneEnrich = (groupId) => {
    if (!groupId || !groupId.endsWith("@g.us")) return;
    const delays = [1500, 5000, 15000, 30000];
    for (let i = 0; i < delays.length; i++) {
      w.setTimeout(async () => {
        try {
          const chat = readChat(groupId);
          let members = chat.members || [];
          if (!members.length) return;
          members = await enrichMembersPhones(members);
          const phoneCount = members.filter((m) => m && String(m.phone || "").trim()).length;
          if (!phoneCount) return;
          const prev = state.groupSnapshots[groupId] || {};
          const phoneKey = members
            .map((m) => String((m && m.account) || "") + "|" + String((m && m.phone) || ""))
            .filter((s) => s && s !== "|")
            .sort()
            .join(",");
          if (!phoneKey || phoneKey === (prev.phoneKey || "")) return;
          emitGroupIfChanged(groupId, {
            title: chat.title || prev.title || "",
            creator: chat.creator || "",
            creatorName: chat.creatorName || "",
            creationIso: chat.creationIso || prev.creationIso || "",
            memberCount: chat.memberCount,
            members
          }, "updated");
        } catch (e) {}
      }, delays[i]);
    }
  };
  const reportActiveGroup = (groupId, event, delayMs, retries) => {
    if (!groupId || !groupId.endsWith("@g.us")) return;
    const prev = pendingGroupReports[groupId];
    if (prev) {
      try { w.clearTimeout(prev); } catch (e) {}
    }
    const attempt = typeof retries === "number" ? retries : 0;
    pendingGroupReports[groupId] = w.setTimeout(async () => {
      delete pendingGroupReports[groupId];
      const chat = readChat(groupId);
      // 无正式标题时先不报，等 subject 就绪（避免中间名刷流水）
      if (event === "created" && isWeakGroupTitle(chat.title) && attempt < 5) {
        reportActiveGroup(groupId, "created", 1500, attempt + 1);
        return;
      }
      let members = chat.members || [];
      try { members = await enrichMembersPhones(members); } catch (e) {}
      emitGroupIfChanged(groupId, {
        title: chat.title || "",
        creator: chat.creator || "",
        creatorName: chat.creatorName || "",
        creationIso: chat.creationIso || "",
        memberCount: chat.memberCount,
        members
      }, event || "updated");
      schedulePhoneEnrich(groupId);
    }, typeof delayMs === "number" ? delayMs : 600);
  };
  const enqueueGroupFromMessage = (message, raw) => {
    if (!isActiveGroupOpMessage(message, raw)) return;
    // 建群通知：记 created；其余主动操作记 updated
    const type = String(message.type || "").toLowerCase();
    const subtype = String(readString(raw?.subtype) || "").toLowerCase();
    const isCreate = subtype.includes("create") || (type === "gp2" && subtype === "create");
    reportActiveGroup(message.chatId, isCreate ? "created" : "updated", isCreate ? 1800 : 800);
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
    // 部分出站消息 id/fromMe 在后续字段变更后才就绪
    storeMsg.on("change:id", enqueueCreatedMessage);
    storeMsg.on("change:fromMe", enqueueCreatedMessage);
    storeMsg.on("change:body", (msg) => {
      const message = normalizeMessage(msg);
      if (!message.id) return;
      if (isRevokedMessage(msg, message)) {
        enqueueDeletedMessage(msg);
        return;
      }
      // 出站空 body→有正文时，按 create 再试一次（避免仅 update 被跳过）
      if (message.fromMe === true) enqueueCreatedMessage(msg);
      if (wasSeen("message:update:" + message.id + ":" + (message.body || "").slice(0, 64))) return;
      enqueue({ kind: "message", event: "updated", message });
    });
    storeMsg.on("change:type", (msg) => {
      const message = normalizeMessage(msg);
      if (!message.id) return;
      if (isRevokedMessage(msg, message)) {
        enqueueDeletedMessage(msg);
        return;
      }
      if (message.fromMe === true) enqueueCreatedMessage(msg);
      if (wasSeen("message:update_type:" + message.id + ":" + message.type)) return;
      enqueue({ kind: "message", event: "updated", message });
    });
    // 部分环境撤回走 remove；仍按原 id 记删除，不新建行。
    // 出站媒体上传过程中 WA 也会 remove 临时模型，绝不能当成用户撤回。
    // remove 时模型字段常已拆空（type/mimetype 丢失），须用入队时的留档（kindById/fromMeById/mediaById）兜底识别。
    if (typeof storeMsg.on === "function") {
      try {
        storeMsg.on("remove", (msg) => {
          const message = normalizeMessage(msg);
          if (!message.id) return;
          const t = String(message.type || "").toLowerCase();
          const mediaTypes = ["image", "video", "ptt", "audio", "sticker", "document"];
          const recordedKind = String((state.kindById && state.kindById[message.id]) || "").toLowerCase();
          const looksMedia =
            mediaTypes.includes(t)
            || mediaTypes.includes(recordedKind)
            || !!(state.mediaById && state.mediaById[message.id])
            || msg?.isMedia === true
            || msg?.isVideo === true
            || msg?.isImage === true
            || !!msg?.mimetype
            || !!msg?.__x_mimetype;
          const fromMe = message.fromMe === true || (state.fromMeById && state.fromMeById[message.id] === true);
          if (fromMe && looksMedia && !isRevokedMessage(msg, message)) {
            return;
          }
          enqueueDeletedMessage(msg);
        });
      } catch (e) { /* ignore */ }
    }
    if (storeChat && typeof storeChat.on === "function") {
      // 仅本地群主建群时上报；被动看到别人拉群 / 打开已有群不上报
      storeChat.on("add", (chat) => {
        const groupId = serializedId(chat?.id) || readString(chat?.id);
        if (!groupId.endsWith("@g.us")) return;
        const tryCreate = (attempt) => {
          const c = readChat(groupId);
          if (isLocalGroupOwner(c.creator)) {
            reportActiveGroup(groupId, "created", 1800);
            return;
          }
          if (attempt < 5) w.setTimeout(() => tryCreate(attempt + 1), 700);
        };
        tryCreate(0);
      });
      // 仅本地群主会话被移除时记解散；被动丢会话不上报
      storeChat.on("remove", (chat) => {
        const groupId = serializedId(chat?.id) || readString(chat?.id);
        if (!groupId.endsWith("@g.us")) return;
        const c = readChat(groupId);
        if (!isLocalGroupOwner(c.creator) && !isLocalGroupOwner(serializedId(chat?.owner))) return;
        emitGroupIfChanged(groupId, {
          title: c.title,
          creator: c.creator,
          creatorName: c.creatorName,
          creationIso: c.creationIso || "",
          memberCount: c.memberCount,
          members: c.members || [],
          dissolvedAt: new Date().toISOString()
        }, "dissolved");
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
    // 扩大到 400 条：协议/系统消息刷屏时避免把真正的私聊文本挤出采集窗口
    const recent = models.slice(-400);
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

// 两阶段 drain：peek 只读不 splice；主进程处理完再 commit 精确删除已投递前缀。
// 旧版 splice 与回传同一次 IPC：序列化/传输失败时事件已出队却到不了主进程，整批永久丢失（出站视频 create 丢档的根因）。
const DRAIN_INJECTION = String.raw`
(() => {
  const state = window.__hxArchiveTrace;
  if (!state?.queue) return { missing: true };
  if (!state.mediaById) state.mediaById = {};
  const batch = state.queue.slice(0, 200);
  const head = batch[0];
  const headKey = head ? [head.kind, head.event, (head.message && head.message.id) || (head.group && head.group.id) || ""].join(":") : "";
  // 绝对禁止把 mediaBase64 塞进 IPC 回传：序列化失败会丢整批（含文本）
  const events = batch.map((ev) => {
    if (!ev || ev.kind !== "message" || !ev.message || !ev.message.mediaBase64) return ev;
    const id = ev.message.id;
    if (id) {
      state.mediaById[id] = {
        base64: ev.message.mediaBase64,
        mime: ev.message.mediaMime || "",
        filename: ev.message.mediaFilename || ""
      };
    }
    const message = Object.assign({}, ev.message, { hasMedia: true });
    delete message.mediaBase64;
    return Object.assign({}, ev, { message: message });
  });
  return { events: events, head_key: headKey, queue_size: state.queue.length };
})()
`;

/** 主进程确认批次已投递后调用：校验队首与 peek 时一致，再精确删除该前缀。 */
export function buildWaArchiveTraceCommitInjection(count: number, headKey: string): string {
  const safeCount = Math.max(0, Math.floor(count));
  return `(() => {
  const state = window.__hxArchiveTrace;
  if (!state || !Array.isArray(state.queue) || ${safeCount} <= 0) return { ok: true };
  const expected = ${JSON.stringify(headKey)};
  if (expected) {
    const head = state.queue[0];
    const headKey = head ? [head.kind, head.event, (head.message && head.message.id) || (head.group && head.group.id) || ""].join(":") : "";
    if (headKey !== expected) return { ok: false, reason: "prefix_mismatch" };
  }
  state.queue.splice(0, ${safeCount});
  return { ok: true, remaining: state.queue.length };
})()`;
}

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
  if (t === "revoked" || t === "protocol") return "system";
  if (t === "chat" || t === "text") return "text";
  if (t === "ptt" || t === "audio") return "voice";
  if (t === "document") return "file";
  if (t === "image" || t === "video" || t === "sticker") return t;
  if (t === "e2e_notification" || t === "notification") return "system";
  return "text";
}

function isRevokedType(type?: string): boolean {
  const t = (type || "").toLowerCase();
  return t === "revoked" || t === "protocol";
}

/**
 * 归档指纹：正式 WA id 优先；必须带 envId。
 * 多客服同群时 WA message id 全局相同；若指纹仅 wa:id，租户唯一约束会导致先入库的客服独占，
 * 其它客服（含真实发送方）会话永远查无此条。
 */
export function buildWaArchiveFingerprint(message: RawTraceMessage, envId?: string): string {
  const id = String(message.id || "");
  const env = String(envId || "").trim();
  const soft = () =>
    `wa:soft:${sha256([
      env,
      message.chatId || "",
      message.from || "",
      message.to || "",
      String(message.timestamp || 0),
      message.fromMe ? "1" : "0"
    ].join("|"))}`;
  if (!id || id.startsWith("tmp:")) return soft();
  return env ? `wa:${env}:${id}` : `wa:${id}`;
}

function fingerprint(message: RawTraceMessage, envId?: string): string {
  return buildWaArchiveFingerprint(message, envId);
}

function isoFromTimestamp(timestamp?: number): string | undefined {
  return typeof timestamp === "number" ? new Date(timestamp * 1000).toISOString() : undefined;
}

const PENDING_DISK = "__pending_disk__";
const MEDIA_PENDING = "__pending_media__";

function isPendingDiskBody(body?: string): boolean {
  const t = (body || "").trim();
  return t === PENDING_DISK || t.startsWith(`${PENDING_DISK}\n`) || t.startsWith(`${PENDING_DISK}:`);
}

function buildPendingDiskBody(filename?: string): string {
  const name = (filename || "").trim().slice(0, 180);
  return name ? `${PENDING_DISK}\n${name}` : PENDING_DISK;
}

function isMediaPlaceholderBody(body: string): boolean {
  const t = body.trim();
  return /^\[(image|video|file|voice|sticker)\](\n|$)/i.test(t) || isPendingDiskBody(t);
}

/** 出站媒体上传占位期间，WA Store 常误报 remove；此类 delete 应忽略。 */
export function shouldIgnoreArchiveDeleteWhileMediaPending(opts: {
  event: "created" | "updated" | "deleted";
  previousBody?: string | null;
}): boolean {
  if (opts.event !== "deleted") return false;
  const prev = (opts.previousBody || "").trim();
  if (!prev) return false;
  return (
    prev === "__pending_upload__"
    || prev === MEDIA_PENDING
    || isPendingDiskBody(prev)
  );
}

export class WhatsAppArchiveTrace {
  private wc: WebContentsLike | null = null;
  private config: ArchiveTraceConfig | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private uploadTimer: ReturnType<typeof setInterval> | null = null;
  private syncing = false;
  private installed = false;
  private lastError: string | null = null;
  private pendingEvents: RawTraceEvent[] = [];
  private messageBodiesByFingerprint = new Map<string, string>();
  private mediaRetryCount = new Map<string, number>();
  private syncedGroupRefs = new Map<string, string>();
  /** 主进程侧出站媒体缓存（不依赖页面注入时序） */
  private pendingOutboundMedia: Array<{
    base64: string;
    mime: string;
    filename: string;
    type: string;
    at: number;
  }> = [];
  private resolvePreSendBody?: (input: ResolvePreSendBodyInput) => string | null | undefined;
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

  private markSyncOk(): void {
    this.lastError = null;
  }

  private markSyncFail(err: unknown): void {
    this.lastError = String(err);
    this.status.failed_sync_count++;
  }

  setPreSendBodyResolver(
    resolver?: (input: ResolvePreSendBodyInput) => string | null | undefined
  ): void {
    this.resolvePreSendBody = resolver;
  }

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
    archiveMediaUploadQueue.configure(
      { baseUrl: this.config.baseUrl, accessToken: this.config.accessToken },
      {
        onIngest: async (meta, body) => {
          await this.ingestArchivedItem({
            env_id: meta.env_id,
            platform: meta.platform,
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
          this.status.synced_message_count++;
          this.markSyncOk();
        },
        onError: (err) => {
          // 媒体队列仅在首次失败 / 最终放弃时回调；记入失败计数与 last_error
          this.markSyncFail(err);
        }
      },
      "wa"
    );
    await archiveMediaUploadQueue.resumePending();
    await this.install();
    this.timer = setInterval(() => void this.drain(), 2000);
    void this.drain();
    // 周期性泵上传队列（失败重试）
    this.uploadTimer = setInterval(() => void archiveMediaUploadQueue.pump(), 8000);
    return this.getStatus();
  }

  stop(): ArchiveTraceStatus {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.uploadTimer) clearInterval(this.uploadTimer);
    this.uploadTimer = null;
    archiveMediaUploadQueue.clearConfig("wa");
    this.wc = null;
    this.config = null;
    this.installed = false;
    this.pendingEvents = [];
    this.messageBodiesByFingerprint.clear();
    this.mediaRetryCount.clear();
    this.syncedGroupRefs.clear();
    this.pendingOutboundMedia = [];
    this.status.enabled = false;
    this.status.installed = false;
    return this.getStatus();
  }

  getStatus(): ArchiveTraceStatus {
    return { ...this.status, installed: this.installed, last_error: this.lastError };
  }

  /**
   * 仅当当前跟踪的 wc 与传入的 wc 相同时才 stop。
   * 在 webContents.close() 前调用，防止 this.timer 回调触达正在销毁的 WebContents，
   * 导致 objc_retain use-after-free SIGSEGV。
   */
  stopIfTracking(wc: WebContentsLike): boolean {
    if (this.wc !== wc) return false;
    this.stop();
    return true;
  }

  /** 刷新鉴权：心跳 / 归档 POST 与主进程共享 renderer 刷新后的 access token。 */
  updateAccessToken(accessToken: string): void {
    const token = accessToken.trim();
    if (!token) return;
    if (this.config) {
      this.config = { ...this.config, accessToken: token };
      archiveMediaUploadQueue.updateAccessToken(token, "wa");
    }
  }

  /**
   * 素材库/译发发出前调用：主进程先缓存原文件，并尽量注入页面 outboundMedia。
   * 必须在 send 之前调用，否则归档常先落成 [image]。
   */
  async seedOutboundMedia(input: {
    base64: string;
    mime?: string;
    filename?: string;
    type: "image" | "video" | "document" | "file" | "ptt" | "audio" | "sticker";
  }): Promise<boolean> {
    const base64 = String(input.base64 || "").trim();
    if (!base64) return false;
    const type = input.type === "file" ? "document" : input.type;
    const now = Date.now();
    this.pendingOutboundMedia = this.pendingOutboundMedia.filter((m) => now - m.at < 180000);
    this.pendingOutboundMedia.push({
      base64,
      mime: input.mime || "",
      filename: input.filename || "",
      type,
      at: now
    });
    if (this.pendingOutboundMedia.length > 20) {
      this.pendingOutboundMedia.splice(0, this.pendingOutboundMedia.length - 20);
    }

    if (!this.wc || this.wc.isDestroyed()) return true;
    try {
      await this.wc.executeJavaScript(
        `(() => {
          const state = window.__hxArchiveTrace;
          if (!state) return false;
          if (!Array.isArray(state.outboundMedia)) state.outboundMedia = [];
          const now = Date.now();
          state.outboundMedia = state.outboundMedia.filter((m) => m && now - (m.at || 0) < 180000);
          state.outboundMedia.push({
            base64: ${JSON.stringify(base64)},
            mime: ${JSON.stringify(input.mime || "")},
            filename: ${JSON.stringify(input.filename || "")},
            type: ${JSON.stringify(type)},
            at: now
          });
          if (state.outboundMedia.length > 20) state.outboundMedia.splice(0, state.outboundMedia.length - 20);
          return true;
        })()`,
        true
      );
    } catch {
      /* 页面未注入时主进程缓存仍可用 */
    }
    return true;
  }

  private takePendingOutbound(type: string): { base64: string; mime: string; filename: string } | null {
    const t = String(type || "").toLowerCase();
    const want =
      t === "document" || t === "file" ? ["document", "file"]
      : t === "ptt" || t === "audio" || t === "voice" ? ["ptt", "audio", "voice"]
      : t === "sticker" ? ["sticker", "image"]
      : t === "image" ? ["image", "sticker"]
      : [t];
    const now = Date.now();
    this.pendingOutboundMedia = this.pendingOutboundMedia.filter((m) => now - m.at < 180000);
    const idx = this.pendingOutboundMedia.findIndex((m) => want.includes(String(m.type || "").toLowerCase()));
    if (idx < 0) return null;
    const hit = this.pendingOutboundMedia.splice(idx, 1)[0];
    if (!hit?.base64) return null;
    return { base64: hit.base64, mime: hit.mime, filename: hit.filename };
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
      let peeked: { missing?: boolean; events?: RawTraceEvent[]; head_key?: string };
      try {
        peeked = await this.wc.executeJavaScript(DRAIN_INJECTION, true) as { missing?: boolean; events?: RawTraceEvent[]; head_key?: string };
      } catch (error) {
        // peek 失败不丢数据：页面侧队列原样保留，下轮重试
        this.markSyncFail(`archive_drain_ipc:${String(error)}`);
        return;
      }
      if (!peeked || peeked.missing || !Array.isArray(peeked.events)) {
        this.installed = false;
        this.status.installed = false;
        await this.install();
        return;
      }
      const drained = peeked.events;
      const events = [...this.pendingEvents, ...drained];
      this.pendingEvents = [];
      if (events.length > 0) {
        let anyOk = false;
        for (const event of events) {
          try {
            if (event.kind === "message") await this.syncMessage(event.event, event.message);
            if (event.kind === "group") await this.syncGroup(event.event, event.group);
            anyOk = true;
          } catch (error) {
            this.markSyncFail(error);
            this.pendingEvents.push(event);
          }
        }
        if (anyOk && this.pendingEvents.length === 0) this.markSyncOk();
        if (this.pendingEvents.length > 500) this.pendingEvents.splice(0, this.pendingEvents.length - 500);
      }
      // commit：失败的单条已转 pendingEvents（主进程持有），整批前缀都可安全出队
      if (drained.length > 0) {
        await this.wc
          .executeJavaScript(buildWaArchiveTraceCommitInjection(drained.length, peeked.head_key || ""), true)
          .catch(() => undefined);
      }
    } catch (error) {
      this.markSyncFail(error);
    } finally {
      this.syncing = false;
    }
  }

  /** 按消息 id 窥视页面 mediaById（不删除）；落盘成功后再 drop，避免上传失败丢文件。 */
  private async peekPageMedia(messageId: string): Promise<{ base64: string; mime?: string; filename?: string } | null> {
    if (!this.wc || this.wc.isDestroyed() || !messageId) return null;
    try {
      const peeked = await this.wc.executeJavaScript(
        `(() => {
          const state = window.__hxArchiveTrace;
          if (!state?.mediaById) return null;
          const m = state.mediaById[${JSON.stringify(messageId)}];
          return m && typeof m.base64 === "string" && m.base64 ? m : null;
        })()`,
        true
      ) as { base64?: string; mime?: string; filename?: string } | null;
      if (!peeked?.base64) return null;
      return { base64: peeked.base64, mime: peeked.mime, filename: peeked.filename };
    } catch (error) {
      this.lastError = `archive_take_media:${String(error)}`;
      return null;
    }
  }

  private async dropPageMedia(messageId: string): Promise<void> {
    if (!this.wc || this.wc.isDestroyed() || !messageId) return;
    await this.wc.executeJavaScript(
      `(() => {
        const state = window.__hxArchiveTrace;
        if (state?.mediaById) delete state.mediaById[${JSON.stringify(messageId)}];
        return true;
      })()`,
      true
    ).catch(() => undefined);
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

  private async ingestArchivedItem(item: Record<string, unknown>): Promise<void> {
    const res = await this.post("/archive/messages", { items: [item] });
    if (!res.ok) throw new Error(`archive_message_failed:${res.status}`);
  }

  private needsMediaUpload(message: RawTraceMessage): boolean {
    const t = msgType(message.type);
    if (!(t === "video" || t === "file" || t === "voice" || t === "image" || t === "sticker")) return false;
    return typeof message.mediaBase64 === "string" && message.mediaBase64.length > 0;
  }

  private async attachPageMediaIfNeeded(message: RawTraceMessage): Promise<void> {
    if (message.mediaBase64 || !message.id) return;
    const mediaTypes = ["image", "video", "file", "voice", "sticker"];
    const want = message.hasMedia === true || mediaTypes.includes(msgType(message.type));
    if (!want) return;
    for (let i = 0; i < 6; i++) {
      const media = await this.peekPageMedia(message.id);
      if (media?.base64) {
        message.mediaBase64 = media.base64;
        message.mediaMime = media.mime || message.mediaMime;
        message.mediaFilename = media.filename || message.mediaFilename;
        return;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  private async syncMessage(event: "created" | "updated" | "deleted", message: RawTraceMessage): Promise<void> {
    const config = this.config;
    if (!config || !message.chatId) return;
    const id = String(message.id || "");
    // 无正式 id 不入库，避免编辑/删除时指纹分裂成两条
    if (!id || id.startsWith("tmp:")) return;
    const fp = fingerprint(message, config.accountEnvId);
    const body = (message.body || "").trim();
    const previousBody = this.messageBodiesByFingerprint.get(fp);
    this.status.captured_message_count++;

    const looksDeleted =
      event === "deleted"
      || isRevokedType(message.type)
      || (
        event === "updated"
        && !!previousBody
        && previousBody !== "__pending_upload__"
        && previousBody !== MEDIA_PENDING
        && !isMediaPlaceholderBody(previousBody)
        && !body
      );

    // 删除/撤回：同一 fingerprint 增量更新，绝不新建行
    if (looksDeleted) {
      // 视频/文件发送后几秒内 Store 常 remove 临时模型，会误记「已删除」；占位上传完成前忽略
      if (shouldIgnoreArchiveDeleteWhileMediaPending({ event, previousBody })) {
        return;
      }
      const res = await this.post("/archive/operations", {
        fingerprint: fp,
        env_id: config.accountEnvId,
        op: "delete",
        at: new Date().toISOString()
      });
      // 404：本地未见过 / 从未入库，忽略（勿新建撤回占位）
      if (!res.ok && res.status !== 404) throw new Error(`archive_operation_failed:${res.status}`);
      if (res.ok) {
        this.messageBodiesByFingerprint.set(fp, "");
        this.status.synced_operation_count++;
        this.markSyncOk();
      }
      return;
    }

    if (
      event === "updated"
      && previousBody != null
      && previousBody !== "__pending_upload__"
      && previousBody !== MEDIA_PENDING
      && !isMediaPlaceholderBody(previousBody)
      && body
      && body !== previousBody
    ) {
      const res = await this.post("/archive/operations", {
        fingerprint: fp,
        env_id: config.accountEnvId,
        op: "edit",
        edited_body: body,
        at: new Date().toISOString()
      });
      if (!res.ok && res.status !== 404) throw new Error(`archive_operation_failed:${res.status}`);
      if (res.ok) {
        this.messageBodiesByFingerprint.set(fp, body);
        this.status.synced_operation_count++;
        this.markSyncOk();
      }
      return;
    }

    // 已成功入库的正文：跳过；占位 / 等待媒体时可继续尝试上传
    if (previousBody === "__pending_upload__") return;
    if (
      previousBody != null
      && previousBody !== MEDIA_PENDING
      && !isMediaPlaceholderBody(previousBody)
    ) {
      return;
    }

    // 撤回类消息禁止走创建入库
    if (isRevokedType(message.type)) return;

    // 主进程出站缓存优先（send 前 seed），再尝试页面 mediaById
    if (!message.mediaBase64) {
      const pending = this.takePendingOutbound(msgType(message.type));
      if (pending) {
        message.mediaBase64 = pending.base64;
        message.mediaMime = pending.mime || message.mediaMime;
        message.mediaFilename = pending.filename || message.mediaFilename;
      }
    }
    await this.attachPageMediaIfNeeded(message);

    const isGroup = message.isGroup === true || message.chatId.endsWith("@g.us");
    const selfAccount =
      message.selfAccount
      || (message.fromMe ? (message.author || message.from) : message.to)
      || "";
    const peerAccount = isGroup
      ? (message.fromMe ? message.chatId : (message.author || message.from || message.chatId))
      : ((message.fromMe ? message.to : message.from) || message.chatId || "");
    const type = msgType(message.type);
    const baseItem = {
      env_id: config.accountEnvId,
      platform: "whatsapp" as const,
      chat_type: (isGroup ? "group" : "direct") as "group" | "direct",
      conversation_id: message.chatId,
      group_name: isGroup ? message.groupName || undefined : undefined,
      direction: (message.fromMe ? "out" : "in") as "in" | "out",
      type,
      self_account: selfAccount || undefined,
      self_name: message.selfName || undefined,
      peer_account: peerAccount || undefined,
      // 群聊 peer_name=实际发送成员名；群名只放 group_name，避免导出把群名/账号 id 当成发送者
      peer_name: isGroup
        ? (message.fromMe ? undefined : (message.peerName || undefined))
        : message.peerName || undefined,
      fingerprint: fp,
      sent_at: isoFromTimestamp(message.timestamp)
    };
    const preSendBody = baseItem.direction === "out"
      ? this.resolvePreSendBody?.({
          direction: baseItem.direction,
          conversation_id: baseItem.conversation_id,
          body,
          sent_at: baseItem.sent_at
        }) ?? undefined
      : undefined;

    const wantsMedia =
      type === "video" || type === "file" || type === "voice" || type === "image" || type === "sticker";

    // 媒体消息：先占位入库（管理端显示「正在落盘」），再排队上传升级
    if (wantsMedia && !isPendingDiskBody(previousBody) && !isMediaPlaceholderBody(previousBody || "")) {
      const pendingBody = buildPendingDiskBody(message.mediaFilename);
      await this.ingestArchivedItem({
        ...baseItem,
        body: pendingBody,
        ...(preSendBody ? { pre_send_body: preSendBody } : {})
      });
      this.messageBodiesByFingerprint.set(fp, pendingBody);
      this.status.synced_message_count++;
      this.markSyncOk();
    }

    // 视频/文件等：落盘排队上传，成功后再升级正文（不阻塞 drain）
    if (this.needsMediaUpload(message) && message.mediaBase64) {
      this.messageBodiesByFingerprint.set(fp, "__pending_upload__");
      this.mediaRetryCount.delete(fp);
      try {
        const bytes = Buffer.from(message.mediaBase64, "base64");
        await archiveMediaUploadQueue.enqueue({
          fingerprint: fp,
          bytes,
          filename: message.mediaFilename || `wa-${type}.bin`,
          mime: message.mediaMime || "application/octet-stream",
          chat_type: baseItem.chat_type,
          conversation_id: message.chatId,
          env_id: config.accountEnvId,
          platform: "whatsapp",
          remark: "归档附件",
          ingest: {
            group_name: baseItem.group_name,
            direction: baseItem.direction,
            type,
            self_account: baseItem.self_account,
            self_name: baseItem.self_name,
            peer_account: baseItem.peer_account,
            peer_name: baseItem.peer_name,
            caption: body || undefined,
            sent_at: baseItem.sent_at
          }
        });
        // 落盘成功后再释放页面与内存中的媒体
        message.mediaBase64 = undefined;
        if (message.id) await this.dropPageMedia(message.id);
      } catch (error) {
        this.messageBodiesByFingerprint.delete(fp);
        throw error;
      }
      return;
    }

    // 媒体类型但尚未抽到文件：先挂起重试，避免永久落成 [image]
    if (wantsMedia && !message.mediaBase64) {
      const retries = (this.mediaRetryCount.get(fp) || 0) + 1;
      this.mediaRetryCount.set(fp, retries);
      if (retries <= 20) {
        this.messageBodiesByFingerprint.set(fp, buildPendingDiskBody(message.mediaFilename));
        const retryMsg = { ...message };
        setTimeout(() => {
          void this.syncMessage("created", retryMsg).catch((err) => this.markSyncFail(err));
        }, 1500);
        return;
      }
    }

    // 媒体类型但未提取到文件：仍入库占位，避免漏档
    const fallbackBody =
      body
      || (type === "video" || type === "file" || type === "voice" || type === "image" || type === "sticker"
        ? (message.mediaFilename ? `[${type}]\n${message.mediaFilename}` : `[${type}]`)
        : undefined);
    // 已有 pending/占位：升级为失败占位；纯文本走新建
    await this.ingestArchivedItem({ ...baseItem, body: fallbackBody, ...(preSendBody ? { pre_send_body: preSendBody } : {}) });
    this.messageBodiesByFingerprint.set(fp, fallbackBody || "");
    this.mediaRetryCount.delete(fp);
    this.status.synced_message_count++;
    this.markSyncOk();
    if (message.id && message.hasMedia) await this.dropPageMedia(message.id);
  }

  private async syncGroup(event: "created" | "updated" | "dissolved", group: RawTraceGroup): Promise<void> {
    const config = this.config;
    if (!config || !group.groupId) return;
    const members = Array.isArray(group.members) ? group.members : [];
    const memberSig = members
      .map((m) => {
        const acc = String((m && m.account) || "").trim();
        if (!acc) return "";
        return acc + "|" + String((m && m.phone) || "").trim();
      })
      .filter(Boolean)
      .sort()
      .join(",");
    const rosterCount = members.filter((m) => m && typeof m.account === "string" && m.account.trim()).length;
    const phoneFilled = members.filter((m) => m && String(m.phone || "").trim()).length;
    if (rosterCount > 0) {
      console.info(
        `[archive-trace] group ${group.groupId} members=${rosterCount} phones=${phoneFilled} event=${event}`
      );
    }
    const declared =
      typeof group.memberCount === "number" && group.memberCount > 0 ? group.memberCount : 0;
    const effectiveCount = (rosterCount > 0 ? rosterCount : declared) || undefined;
    // 必须含成员名单指纹：仅人数字段滞后时仍能在加人后再次上报
    const key = `${group.groupId}:${group.title || ""}:${effectiveCount ?? ""}:${memberSig}:${event}`;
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
      // 0 多为未加载，不覆盖后端已有人数；名单长度优先于滞后的 Store.size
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
              is_admin: m.isAdmin === true,
              joined_at: m.joinedAt || undefined
            }))
        : undefined,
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
    this.markSyncOk();
  }
}

