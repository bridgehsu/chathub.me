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
  /** 诊断：来源 managers / dom / mixed */
  source?: string;
}

/** 在 TG WebContents 中执行，返回 Presence 快照（async，Electron 会 await）。 */
export function buildTgPresenceSnapshotInjection(): string {
  return `(async function(){
  var w = window;
  var MAX_CHATS = 500;
  function asTg(id){
    var n = Math.abs(Number(id));
    if (!Number.isFinite(n) || n < 1000) return "";
    return "tg:" + String(n);
  }
  function selfAccount(){
    try {
      var myId = (w.rootScope && w.rootScope.myId) || (w.appImManager && w.appImManager.myId) || w.myId;
      var a = asTg(myId);
      if (a) return { account: a, name: "" };
    } catch (e) {}
    try {
      var auth = (w.appImManager && w.appImManager.apiManager && (w.appImManager.apiManager.userAuth || (w.appImManager.apiManager.getUserAuth && w.appImManager.apiManager.getUserAuth())))
        || (w.appUsersManager && w.appUsersManager.getSelf && w.appUsersManager.getSelf())
        || null;
      var id = auth && (auth.id || auth.userId || auth.user_id);
      var a2 = asTg(id);
      if (a2) {
        return {
          account: a2,
          name: String(auth.first_name || auth.firstName || auth.username || "").slice(0, 64)
        };
      }
    } catch (e) {}
    try {
      var me = (w.appUsersManager && w.appUsersManager.getSelf && w.appUsersManager.getSelf())
        || (w.appUsersManager && w.rootScope && w.appUsersManager.getUser && w.appUsersManager.getUser(w.rootScope.myId));
      if (me && (me.id || me.user_id)) {
        var a3 = asTg(me.id || me.user_id);
        if (a3) {
          return {
            account: a3,
            name: String(me.first_name || me.firstName || me.username || "").slice(0, 64)
          };
        }
      }
    } catch (e) {}
    try {
      var raw = localStorage.getItem("user_auth") || localStorage.getItem("user") || "";
      if (raw) {
        var parsed = JSON.parse(raw);
        var a4 = asTg(parsed && (parsed.id || parsed.userId || parsed.user_id));
        if (a4) return { account: a4, name: String(parsed.first_name || parsed.username || "").slice(0, 64) };
      }
    } catch (e) {}
    var el = document.querySelector(".profile-name, .my-profile .peer-title, .AccountTab .peer-title, .sidebar-tools-button .peer-title");
    var name = ((el && el.textContent) || "").trim().slice(0, 64);
    if (name) return { account: "tg_name:" + name, name: name };
    return { account: "", name: "" };
  }
  function safeTitle(t){
    if (t == null) return "";
    if (typeof t === "object") {
      if (typeof t.then === "function") return "";
      try {
        if (typeof t.textContent === "string") t = t.textContent;
        else if (t.title || t.first_name || t.firstName || t.username) {
          t = t.title || ((t.first_name || t.firstName || "") + " " + (t.last_name || t.lastName || "")).trim() || t.username;
        } else {
          t = "";
        }
      } catch (e) { t = ""; }
    }
    var s = String(t).replace(/\\u200b/g, "").replace(/\\s+/g, " ").trim();
    if (!s || s === "[object Promise]" || s === "[object Object]" || s === "[object Undefined]") return "";
    return s.slice(0, 120);
  }
  /** 电话 / 纯数字 peerId 视为弱标题，可被真实姓名覆盖 */
  function isWeakTitle(s){
    if (!s) return true;
    var t = String(s).trim();
    if (!t) return true;
    if (/^\\+?[\\d\\s()-]{6,}$/.test(t)) return true;
    if (/^-?\\d{5,}$/.test(t)) return true;
    if (/^tg(_peer)?:/i.test(t)) return true;
    return false;
  }
  function preferTitle(oldName, newName){
    var a = safeTitle(oldName);
    var b = safeTitle(newName);
    if (!b) return a || undefined;
    if (!a) return b;
    if (isWeakTitle(a) && !isWeakTitle(b)) return b;
    return a;
  }
  function pushChat(chats, seen, peer, title, isGroup){
    var p = String(peer || "").trim();
    if (!p) return;
    if (p === "0" || p === "777000") return;
    var name = safeTitle(title);
    var existing = seen[p];
    if (existing) {
      var better = preferTitle(existing.peer_name, name);
      if (better) existing.peer_name = better;
      if (isGroup) existing.chat_type = "group";
      return;
    }
    if (chats.length >= MAX_CHATS) return;
    var row = {
      conversation_id: p,
      chat_type: isGroup ? "group" : "direct",
      peer_account: p.indexOf("tg:") === 0 ? p : ("tg_peer:" + p),
      peer_name: name || undefined
    };
    seen[p] = row;
    chats.push(row);
  }
  function isGroupPeer(peerId){
    var n = Number(peerId);
    if (Number.isFinite(n) && n < 0) return true;
    var s = String(peerId);
    return s.charAt(0) === "-" || /chat|channel|megagroup/i.test(s);
  }
  async function titleFromPeer(peerId){
    try {
      var managers = (w.rootScope && w.rootScope.managers) || w.Managers;
      var peers = (managers && managers.appPeersManager) || w.appPeersManager;
      var users = (managers && managers.appUsersManager) || w.appUsersManager;
      var chatsMgr = (managers && managers.appChatsManager) || w.appChatsManager;

      // 1) 用户实体：优先姓名 / @username，电话仅作最后兜底
      try {
        if (users && users.getUser) {
          var u = users.getUser(peerId);
          if (u && typeof u.then === "function") u = await u;
          if (u) {
            var full = ((u.first_name || u.firstName || "") + " " + (u.last_name || u.lastName || "")).trim();
            if (full) return safeTitle(full);
            if (u.username) return safeTitle(u.username);
            if (u.usernames && u.usernames[0] && u.usernames[0].username) return safeTitle(u.usernames[0].username);
          }
        }
      } catch (e) {}

      // 2) 群 / 频道 title
      try {
        if (chatsMgr && (chatsMgr.getChat || chatsMgr.getChatSync)) {
          var c = chatsMgr.getChat ? chatsMgr.getChat(peerId) : chatsMgr.getChatSync(Math.abs(Number(peerId)));
          if (c && typeof c.then === "function") c = await c;
          if (c) {
            var ct = safeTitle(c.title || c.username || "");
            if (ct) return ct;
          }
        }
      } catch (e) {}

      // 3) getPeer 实体字段
      var weak = "";
      if (peers && peers.getPeer) {
        var peer = peers.getPeer(peerId);
        if (peer && typeof peer.then === "function") peer = await peer;
        if (peer) {
          var fromPeer = safeTitle(
            peer.title
            || ((peer.first_name || peer.firstName || "") + " " + (peer.last_name || peer.lastName || "")).trim()
            || peer.username
            || ""
          );
          if (fromPeer && !isWeakTitle(fromPeer)) return fromPeer;
          if (fromPeer) weak = fromPeer;
        }
      }

      // 4) getPeerTitle — tweb 可能 (peerId) / (peerId, true=plain)
      if (peers && peers.getPeerTitle) {
        var t = null;
        try { t = peers.getPeerTitle(peerId, true); } catch (e) { t = null; }
        if (t == null) {
          try { t = peers.getPeerTitle(peerId); } catch (e) { t = null; }
        }
        if (t && typeof t.then === "function") t = await t;
        var s = safeTitle(t);
        if (s) return s;
      }
      if (peers && peers.getDisplayName) {
        var t2 = peers.getDisplayName(peerId);
        if (t2 && typeof t2.then === "function") t2 = await t2;
        var s2 = safeTitle(t2);
        if (s2) return s2;
      }

      // 5) 电话兜底（仅当没有任何姓名）
      try {
        if (users && users.getUser) {
          var u2 = users.getUser(peerId);
          if (u2 && typeof u2.then === "function") u2 = await u2;
          if (u2 && (u2.phone || u2.phoneNumber)) return safeTitle(u2.phone || u2.phoneNumber);
        }
      } catch (e) {}
      if (typeof weak === "string" && weak) return weak;
    } catch (e) {}
    return "";
  }
  async function readFromManagers(){
    var chats = [];
    var seen = {};
    var managers = (w.rootScope && w.rootScope.managers) || w.Managers || null;
    var dialogsStorage = (managers && managers.dialogsStorage) || w.dialogsStorage || null;
    var appDialogs = (managers && managers.appDialogsManager) || w.appDialogsManager || null;

    async function ingestDialog(d){
      if (!d) return;
      var peer = d.peerId != null ? d.peerId : (d.peer_id != null ? d.peer_id : (d.id != null ? d.id : ""));
      if (peer == null || peer === "") return;
      var title = await titleFromPeer(peer);
      if (!title || isWeakTitle(title)) {
        var alt = safeTitle(d.title || d.name || d.peerName || "");
        title = preferTitle(title, alt) || title || alt;
      }
      pushChat(chats, seen, peer, title, isGroupPeer(peer) || !!d.isGroup || !!d.isChannel || !!d.pFlags && !!d.pFlags.channel);
    }

    async function ingestList(list){
      if (!list) return;
      var arr = Array.isArray(list) ? list : (list.dialogs || list.list || null);
      if (!arr && list instanceof Map) arr = Array.from(list.values());
      if (!arr && typeof list === "object") arr = Object.values(list);
      if (!Array.isArray(arr)) return;
      for (var i=0;i<arr.length && chats.length < MAX_CHATS;i++) await ingestDialog(arr[i]);
    }

    try {
      if (dialogsStorage) {
        // 始终合并多路数据源（不能因为 getDialogs 已有十几条就跳过全量 Map）
        if (typeof dialogsStorage.getDialogs === "function") {
          try {
            var res = dialogsStorage.getDialogs({ limit: MAX_CHATS });
            if (res && typeof res.then === "function") res = await res;
            await ingestList(res);
          } catch (e) {}
          // 部分版本按 folderId
          try {
            var resAll = dialogsStorage.getDialogs({ folderId: 0, limit: MAX_CHATS });
            if (resAll && typeof resAll.then === "function") resAll = await resAll;
            await ingestList(resAll);
          } catch (e) {}
          try {
            var resArch = dialogsStorage.getDialogs({ folderId: 1, limit: MAX_CHATS });
            if (resArch && typeof resArch.then === "function") resArch = await resArch;
            await ingestList(resArch);
          } catch (e) {}
        }
        if (typeof dialogsStorage.getAllDialogs === "function") {
          try {
            var all = dialogsStorage.getAllDialogs();
            if (all && typeof all.then === "function") all = await all;
            await ingestList(all);
          } catch (e) {}
        }
        if (dialogsStorage.dialogs) await ingestList(dialogsStorage.dialogs);
        if (Array.isArray(dialogsStorage.sortedDialogs)) await ingestList(dialogsStorage.sortedDialogs);
        // 按 folder 的 index
        if (dialogsStorage.dialogsByFolder && typeof dialogsStorage.dialogsByFolder === "object") {
          var folders = Object.keys(dialogsStorage.dialogsByFolder);
          for (var f=0;f<folders.length;f++) await ingestList(dialogsStorage.dialogsByFolder[folders[f]]);
        }
      }
    } catch (e) {}

    try {
      if (appDialogs) {
        if (typeof appDialogs.getDialogs === "function") {
          var res2 = appDialogs.getDialogs({ limit: MAX_CHATS });
          if (res2 && typeof res2.then === "function") res2 = await res2;
          await ingestList(res2);
        }
        if (appDialogs.dialogs) await ingestList(appDialogs.dialogs);
        if (Array.isArray(appDialogs.sortedDialogs)) await ingestList(appDialogs.sortedDialogs);
      }
    } catch (e) {}

    try {
      var mirrors = (managers && managers.apiManagerProxy && managers.apiManagerProxy.mirrors)
        || (w.apiManagerProxy && w.apiManagerProxy.mirrors)
        || null;
      if (mirrors && mirrors.dialogs) await ingestList(mirrors.dialogs);
      if (mirrors && mirrors.peers && typeof mirrors.peers === "object") {
        // 不把所有 peers 当会话；仅补名
        var peerKeys = Object.keys(mirrors.peers);
        for (var pi=0;pi<peerKeys.length && pi < 800;pi++){
          var pid = peerKeys[pi];
          if (!seen[pid]) continue;
          var better = await titleFromPeer(pid);
          if (better) {
            var row = seen[pid];
            row.peer_name = preferTitle(row.peer_name, better);
          }
        }
      }
    } catch (e) {}

    return { chats: chats, seen: seen };
  }
  function readFromDom(seen, chats){
    var added = 0;
    var cells = document.querySelectorAll(
      ".chatlist-chat, #column-left .chatlist a, .chatlist .ListItem, .chatlist-chat-wrap, .chatlist .chatlist-chat, #folder-1 .chatlist-chat, .folders-container .chatlist-chat, .chatlist-parts .chatlist-chat, .bubbles-group-name"
    );
    for (var i=0;i<cells.length;i++){
      var el = cells[i];
      var peer =
        el.getAttribute("data-peer-id")
        || el.getAttribute("data-chat-id")
        || (el.querySelector("[data-peer-id]") && el.querySelector("[data-peer-id]").getAttribute("data-peer-id"))
        || "";
      if (!peer) continue;
      var titleEl =
        el.querySelector(".peer-title")
        || el.querySelector(".dialog-title")
        || el.querySelector(".row-title")
        || el.querySelector(".user-title");
      var title = ((titleEl && titleEl.textContent) || "").trim().slice(0, 120);
      var isGroup =
        el.classList.contains("is-group")
        || el.classList.contains("chat-type-group")
        || el.classList.contains("is-channel")
        || String(peer).charAt(0) === "-";
      var before = seen[peer] ? 1 : 0;
      pushChat(chats, seen, peer, title, isGroup);
      if (!before && seen[peer]) added++;
    }
    var active = document.querySelector(".chat.active") || document.querySelector("#column-center .chat");
    var activePeer =
      (active && (active.getAttribute("data-peer-id") || active.getAttribute("data-chat-id"))) || "";
    if (activePeer) {
      var at =
        ((document.querySelector(".sidebar-header .peer-title, .chat-info .peer-title, #column-center .peer-title") || {}).textContent || "")
          .trim()
          .slice(0, 120);
      pushChat(chats, seen, activePeer, at, String(activePeer).charAt(0) === "-");
    }
    return added;
  }

  var self = selfAccount();
  if (!self.account) {
    return { ok: false, reason: "self_account_unavailable", chats: [], source: "none" };
  }
  var fromMgr = await readFromManagers();
  var seen = fromMgr.seen || {};
  var chats = (fromMgr.chats || []).slice();
  var source = chats.length ? "managers" : "dom";
  var domAdded = readFromDom(seen, chats);
  if (domAdded > 0 || Object.keys(seen).length > (fromMgr.chats || []).length) {
    if (fromMgr.chats && fromMgr.chats.length) source = "mixed";
    else source = "dom";
  }
  // 再扫一轮 DOM 标题覆盖弱名（列表可见项通常有完整 peer-title）
  readFromDom(seen, chats);
  for (var ci=0;ci<chats.length;ci++){
    if (chats[ci].peer_name) {
      var cleaned = safeTitle(chats[ci].peer_name);
      chats[ci].peer_name = cleaned || undefined;
    }
  }
  return {
    ok: true,
    self_account: self.account,
    self_name: self.name || undefined,
    chats: chats.slice(0, MAX_CHATS),
    source: source
  };
})()`;
}
