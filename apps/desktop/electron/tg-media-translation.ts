/**
 * Telegram 图片/语音「点击翻译」：气泡按钮 → 抽 base64 → 后端 /translation/media/recognize。
 */

import {
  TG_CONV_ROOT_SELS,
  TG_MSG_SELS,
  TG_TEXT_SELS,
  firstHit,
  getTgBubbleTextContainer,
  resolveTgMessageId,
  isTgOutgoingBubble,
  isTgFileOrVideoBubble,
  readTgBubbleText,
  sanitizeTgMessagePlainText,
  stripTgTranslationUi
} from "./tg-adapter";

function djb2(str: string): string {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}

export function buildTgEnsureMediaButtonsInjection(): string {
  return `(function(){
    var TG_CONV_ROOT_SELS=${JSON.stringify(TG_CONV_ROOT_SELS)};
    var TG_MSG_SELS=${JSON.stringify(TG_MSG_SELS)};
    var TG_TEXT_SELS=${JSON.stringify(TG_TEXT_SELS)};
    var firstHit=${firstHit.toString()};
    var getTgBubbleTextContainer=${getTgBubbleTextContainer.toString()};
    var sanitizeTgMessagePlainText=${sanitizeTgMessagePlainText.toString()};
    var readTgBubbleText=${readTgBubbleText.toString()};
    var resolveTgMessageId=${resolveTgMessageId.toString()};
    var isTgOutgoingBubble=${isTgOutgoingBubble.toString()};
    var isTgFileOrVideoBubble=${isTgFileOrVideoBubble.toString()};
    var stripTgTranslationUi=${stripTgTranslationUi.toString()};
    var djb2=${djb2.toString()};
    var exports={TG_TEXT_SELS:TG_TEXT_SELS,TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,TG_MSG_SELS:TG_MSG_SELS,sanitizeTgMessagePlainText:sanitizeTgMessagePlainText,isTgFileOrVideoBubble:isTgFileOrVideoBubble,stripTgTranslationUi:stripTgTranslationUi};
    var tg_adapter_1={
      TG_TEXT_SELS:TG_TEXT_SELS,
      TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,
      TG_MSG_SELS:TG_MSG_SELS,
      firstHit:firstHit,
      getTgBubbleTextContainer:getTgBubbleTextContainer,
      sanitizeTgMessagePlainText:sanitizeTgMessagePlainText,
      readTgBubbleText:readTgBubbleText,
      resolveTgMessageId:resolveTgMessageId,
      isTgOutgoingBubble:isTgOutgoingBubble,
      isTgFileOrVideoBubble:isTgFileOrVideoBubble,
      stripTgTranslationUi:stripTgTranslationUi
    };
    var w = window;
    var store = w.__hxTgMediaXlate || (w.__hxTgMediaXlate = {
      queue: [],
      cancels: [],
      busy: {},
      results: {}
    });
    if (!store.results) store.results = {};
    function hxTgUiDark(){
      try {
        var t = localStorage.getItem("hx_ui_theme");
        if (t === "light") return false;
        if (t === "dark") return true;
      } catch (e) {}
      try {
        return document.documentElement.classList.contains("night") || document.documentElement.classList.contains("dark");
      } catch (e2) { return true; }
    }
    function hxTgMediaBtnCss(){
      return hxTgUiDark()
        ? "display:inline-block;margin-top:6px;padding:4px 8px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;font:12px/1.3 system-ui,-apple-system,sans-serif;cursor:pointer;"
        : "display:inline-block;margin-top:6px;padding:4px 8px;border-radius:8px;border:1px solid #16c47f;background:#e8f7f1;color:#0ba15f;font:12px/1.3 system-ui,-apple-system,sans-serif;cursor:pointer;";
    }
    function hxTgMediaPanelCss(){
      return hxTgUiDark()
        ? "margin-top:6px;padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.35);border:1px solid rgba(31,209,142,0.35);"
        : "margin-top:6px;padding:8px 10px;border-radius:8px;background:#ffffff;border:1px solid #e4e7ec;box-shadow:0 4px 12px rgba(29,33,41,0.06);";
    }
    function hxTgBodyColor(){ return hxTgUiDark() ? "#e2e8f0" : "#2d3642"; }
    function hxTgLabelColor(){ return hxTgUiDark() ? "rgba(226,232,240,0.65)" : "#697586"; }
    function hxTgAccent(){ return hxTgUiDark() ? "#0f9f6e" : "#16c47f"; }
    function restyleHxTgMediaUi(){
      document.querySelectorAll("[data-hx-tg-media-img-btn],[data-hx-tg-media-audio-btn]").forEach(function(btn){
        try { btn.style.cssText = hxTgMediaBtnCss(); } catch (e) {}
      });
      document.querySelectorAll("[data-hx-tg-media-result]").forEach(function(panel){
        try { panel.style.cssText = hxTgMediaPanelCss(); } catch (e) {}
      });
    }
    try {
      if (!w.__hxTgMediaThemeHook) {
        w.__hxTgMediaThemeHook = true;
        window.addEventListener("hx-theme-change", restyleHxTgMediaUi);
      }
    } catch (e) {}
    function mkLabel(text){
      var el = document.createElement("div");
      el.style.cssText = "color:"+hxTgLabelColor()+";font:12px/1.35 system-ui,-apple-system,sans-serif;margin:0 0 4px;";
      el.textContent = text;
      return el;
    }
    function mkBody(text, color){
      var el = document.createElement("div");
      el.style.cssText = "color:"+color+";font:13px/1.45 system-ui,-apple-system,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 8px;";
      el.textContent = text || "—";
      return el;
    }
    function mountCachedResult(bubble, mid, r){
      if (!r || bubble.querySelector("[data-hx-tg-media-result]")) return;
      bubble.querySelectorAll("[data-hx-tg-translation]").forEach(function(n){ n.remove(); });
      var panel = document.createElement("div");
      panel.setAttribute("data-hx-tg-media-result", "1");
      panel.setAttribute("data-hx-ui", "1");
      panel.style.cssText = hxTgMediaPanelCss();
      if (!r.ok) {
        panel.style.borderColor = "rgba(248,113,113,0.45)";
        panel.appendChild(mkBody(r.error_safe_message || "识别失败", "#f87171"));
      } else {
        var kind = r.kind === "image" ? "image" : "audio";
        panel.appendChild(mkLabel(kind === "image" ? "识别文本（OCR）" : "识别文本（语音转写）"));
        panel.appendChild(mkBody(String(r.recognized_text || "").trim() || "—", hxTgBodyColor()));
        panel.appendChild(mkLabel(r.skipped_same_language ? "译文（已是目标语言）" : "译文"));
        panel.appendChild(mkBody(String(r.translated_text || r.recognized_text || "").trim() || "—", hxTgAccent()));
        if (r.skipped_same_language) {
          var tip = document.createElement("div");
          tip.style.cssText = "margin-top:2px;font:12px/1.35 system-ui,-apple-system,sans-serif;color:"+hxTgAccent()+";";
          tip.textContent = "已是目标语言，未调用翻译";
          panel.appendChild(tip);
        }
      }
      var mount = bubble.querySelector(".bubble-content, .message") || bubble;
      mount.appendChild(panel);
    }
    function bubbles(){
      var set = {};
      var list = [];
      function add(el){
        if (!el || !(el instanceof Element)) return;
        if (el.classList.contains("service") || el.classList.contains("service-msg") || el.closest(".bubble.service, .service-msg")) return;
        if (el.closest(".chatlist, #column-left, .chat-input, .sidebar-left, .folders-tabs")) return;
        if (!el.closest("#column-center, .bubbles, .chat") && !el.getAttribute("data-mid") && !el.querySelector("[data-mid]")) return;
        var k = el.getAttribute("data-mid") || el.getAttribute("data-hx-tg-msg-id") || String(list.length);
        if (set[k] && set[k] === el) return;
        for (var j=0;j<list.length;j++){ if (list[j]===el) return; }
        list.push(el);
        set[k]=el;
      }
      for (var i=0;i<TG_MSG_SELS.length;i++){
        try { document.querySelectorAll(TG_MSG_SELS[i]).forEach(add); } catch(e){}
      }
      if (!list.length) {
        document.querySelectorAll(".bubbles .bubble, #column-center .bubble, .bubble[data-mid]").forEach(add);
      }
      return list;
    }
    function ensureBtn(bubble, kind){
      var mid = resolveTgMessageId(bubble);
      var prevId = bubble.getAttribute("data-hx-tg-msg-id") || "";
      bubble.setAttribute("data-hx-tg-msg-id", mid);
      // 自己刚发出的消息：临时 mid → 正式 mid 后，把 busy/results/queue 迁到新 id
      if (prevId && prevId !== mid) {
        try {
          if (store.busy && store.busy[prevId]) {
            store.busy[mid] = store.busy[prevId];
            delete store.busy[prevId];
          }
          if (store.results && store.results[prevId] && !store.results[mid]) {
            store.results[mid] = store.results[prevId];
            store.results[mid].message_id = mid;
            delete store.results[prevId];
          }
          if (store.queue && store.queue.length) {
            for (var qi=0; qi<store.queue.length; qi++) {
              if (store.queue[qi] && store.queue[qi].message_id === prevId) {
                store.queue[qi].message_id = mid;
              }
            }
          }
        } catch (e) {}
      }
      var attr = kind === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
      var existing = bubble.querySelector("[" + attr + "]");
      if (!existing) {
        var mount = bubble.querySelector(".bubble-content, .message") || bubble;
        var btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute(attr, "1");
        btn.setAttribute("data-hx-ui", "1");
        btn.style.cssText = hxTgMediaBtnCss();
        btn.addEventListener("click", function(ev){
          try { ev.preventDefault(); ev.stopPropagation(); } catch(e){}
          // 关键时重新解析 mid：新发图临时 mid 会变，不能用创建按钮时的闭包 id
          var liveBubble = null;
          try {
            liveBubble = (ev.currentTarget && ev.currentTarget.closest)
              ? ev.currentTarget.closest(".bubble")
              : bubble;
          } catch (e2) { liveBubble = bubble; }
          if (!liveBubble) liveBubble = bubble;
          var liveMid = resolveTgMessageId(liveBubble);
          try { liveBubble.setAttribute("data-hx-tg-msg-id", liveMid); } catch (e3) {}
          if (store.busy[liveMid]) return;
          try { delete store.results[liveMid]; } catch(e){}
          liveBubble.querySelectorAll("[data-hx-tg-media-result]").forEach(function(n){ n.remove(); });
          store.queue.push({ message_id: liveMid, kind: kind, enqueued_at: Date.now(), retries: 0 });
          btn.textContent = "识别翻译中…";
          btn.disabled = true;
          store.busy[liveMid] = kind;
        }, true);
        mount.appendChild(btn);
        existing = btn;
      }
      // 恢复 busy / 常态文案（勿每秒重建按钮）；顺带同步主题色
      try { existing.style.cssText = hxTgMediaBtnCss(); } catch (e) {}
      if (store.busy[mid] === kind) {
        existing.disabled = true;
        existing.textContent = "识别翻译中…";
      } else {
        existing.disabled = false;
        existing.textContent = kind === "image" ? "点击翻译图片" : "点击翻译语音";
      }
      // TG 重绘丢面板时，从缓存贴回（含 mid 迁移后的 key）
      if (store.results[mid]) mountCachedResult(bubble, mid, store.results[mid]);
      else if (prevId && store.results[prevId]) mountCachedResult(bubble, mid, store.results[prevId]);
    }
    var list = bubbles();
    var added = 0;
    var stripped = 0;
    var restored = 0;
    for (var i=0;i<list.length;i++){
      var bubble = list[i];
      if (isTgFileOrVideoBubble(bubble)) {
        try { stripTgTranslationUi(bubble); stripped++; } catch(e){}
        continue;
      }
      // 语音气泡常带波形/缩略图 img，绝不能再挂「翻译图片」；图片也要避开反应/头像里的 img
      var hasAudio = !!bubble.querySelector("audio, .audio, .audio-time, .voice-message, audio source, .document-message.audio, .media-voice-message");
      var mediaRoot = bubble.querySelector(
        ".media-photo, .attachment.photo, .album-item, .media-container .media-photo, .bubble-content .photo"
      );
      var hasImg = false;
      if (!hasAudio && mediaRoot && !mediaRoot.closest(".reactions, .reaction, .avatar, .peer-avatar, .user-avatar, .chatlist")) {
        hasImg = !!mediaRoot.querySelector("img") || mediaRoot.matches("img") || mediaRoot.classList.contains("media-photo")
          || !!bubble.querySelector("img.media-photo, .media-photo img, .attachment.photo img, .photo img, .media-container img.media-photo, .attachment.photo canvas, canvas.media-photo");
      }
      if (hasAudio) {
        try {
          bubble.querySelectorAll("[data-hx-tg-translation],[data-hx-tg-media-img-btn]").forEach(function(n){ n.remove(); });
        } catch(e){}
        var midA = resolveTgMessageId(bubble);
        var had = !!bubble.querySelector("[data-hx-tg-media-result]");
        ensureBtn(bubble, "audio"); added++;
        if (!had && store.results[midA] && bubble.querySelector("[data-hx-tg-media-result]")) restored++;
      } else if (hasImg) {
        var midI = resolveTgMessageId(bubble);
        var hadI = !!bubble.querySelector("[data-hx-tg-media-result]");
        ensureBtn(bubble, "image"); added++;
        if (!hadI && store.results[midI] && bubble.querySelector("[data-hx-tg-media-result]")) restored++;
      } else {
        try {
          bubble.querySelectorAll("[data-hx-tg-media-img-btn], [data-hx-tg-media-result]").forEach(function(n){ n.remove(); });
        } catch(e){}
      }
    }
    return { ok:true, buttons_touched: added, stripped_file_video: stripped, restored_results: restored, queue: store.queue.length, outgoing_enabled: true };
  })()`;
}

export function buildTgDrainMediaTranslationRequestsInjection(): string {
  return `(async function(){
    var w = window;
    var resolveTgMessageId=${resolveTgMessageId.toString()};
    var store = w.__hxTgMediaXlate;
    if (!store) return { requests: [], errors: [] };
    var batch = store.queue.splice(0, 4);
    var requests = [];
    var errors = [];
    function stableHash(str){
      var h = 5381;
      var s = String(str || "");
      for (var i=0;i<s.length;i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
      var hex = ("00000000" + h.toString(16)).slice(-8);
      // 再混一次，凑够更稳的指纹
      var h2 = 5381;
      for (var j=0;j<hex.length;j++) h2 = ((h2 << 5) + h2 + hex.charCodeAt(j)) >>> 0;
      return hex + ("00000000" + h2.toString(16)).slice(-8);
    }
    async function blobToB64(blob){
      var buf = await blob.arrayBuffer();
      var bytes = new Uint8Array(buf);
      var chunk = 0x8000;
      var binary = "";
      for (var i=0;i<bytes.length;i+=chunk){
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i+chunk));
      }
      return btoa(binary);
    }
    async function fetchUrl(url){
      var res = await fetch(url);
      if (!res.ok) throw new Error("fetch_" + res.status);
      var blob = await res.blob();
      var b64 = await blobToB64(blob);
      return { base64: b64, mime: blob.type || "", bytes: blob.size };
    }
    function parseDataUrl(url){
      var m = String(url || "").match(/^data:([^;]+);base64,(.+)$/i);
      if (!m) return null;
      var b64 = m[2];
      if (!b64 || b64.length < 32) return null;
      return { base64: b64, mime: m[1] || "image/jpeg", bytes: Math.floor(b64.length * 3 / 4) };
    }
    function canvasFromImage(img){
      try {
        var w = img.naturalWidth || img.width || img.clientWidth || 0;
        var h = img.naturalHeight || img.height || img.clientHeight || 0;
        if (w < 16 || h < 16) return null;
        var c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        var ctx = c.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, w, h);
        var dataUrl = c.toDataURL("image/jpeg", 0.92);
        return parseDataUrl(dataUrl);
      } catch (e) {
        return null;
      }
    }
    function canvasFromEl(el){
      try {
        if (el.tagName === "CANVAS") {
          var dataUrl = el.toDataURL("image/jpeg", 0.92);
          return parseDataUrl(dataUrl);
        }
      } catch (e) {}
      return null;
    }
    function bgUrl(el){
      try {
        var bg = (window.getComputedStyle(el).backgroundImage || "").trim();
        var m = /url\\(["']?(.*?)["']?\\)/i.exec(bg);
        return m && m[1] && m[1] !== "none" ? m[1] : "";
      } catch (e) {
        return "";
      }
    }
    async function extractImage(bubble){
      var nodes = Array.from(bubble.querySelectorAll(
        "img.media-photo, .media-photo img, .attachment.photo img, .attachment img, .photo img, img.thumbnail, .media-container img, .media img, canvas.media-photo, canvas, img[src]"
      ));
      // 按显示面积优先（避开极小缩略）
      nodes.sort(function(a, b){
        var aw = (a.naturalWidth || a.width || a.clientWidth || 0) * (a.naturalHeight || a.height || a.clientHeight || 0);
        var bw = (b.naturalWidth || b.width || b.clientWidth || 0) * (b.naturalHeight || b.height || b.clientHeight || 0);
        return bw - aw;
      });
      var best = null;
      for (var i=0;i<nodes.length;i++){
        var el = nodes[i];
        var got = null;
        if (el.tagName === "CANVAS") {
          got = canvasFromEl(el);
        } else {
          var url = el.currentSrc || el.src || "";
          if (url.indexOf("data:") === 0) got = parseDataUrl(url);
          if (!got && url) {
            try { got = await fetchUrl(url); } catch (e) { got = null; }
          }
          if (!got) got = canvasFromImage(el);
        }
        if (got && got.bytes >= 400 && (!best || got.bytes > best.bytes)) best = got;
      }
      if (best) return best;
      // background-image 兜底（部分 TG 相册/贴纸）
      var hosts = Array.from(bubble.querySelectorAll(".media-photo, .photo, .attachment.photo, .media-container, .attachment"));
      for (var j=0;j<hosts.length;j++){
        var u = bgUrl(hosts[j]);
        if (!u) continue;
        try {
          var g = u.indexOf("data:") === 0 ? parseDataUrl(u) : await fetchUrl(u);
          if (g && g.bytes >= 400) return g;
        } catch (e) {}
      }
      return null;
    }
    async function extractAudio(bubble){
      function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
      function pushUrl(list, u){
        var url = String(u || "").trim();
        if (!url || list.indexOf(url) >= 0) return;
        list.push(url);
      }
      function collectUrls(root){
        var urls = [];
        if (!root) return urls;
        root.querySelectorAll("audio, source").forEach(function(el){
          pushUrl(urls, el.currentSrc || el.src || el.getAttribute("src") || "");
        });
        root.querySelectorAll("a[href^='blob:'], a[href*='.ogg'], a[href*='.opus'], a[href*='.mp3'], a[href*='.oga']").forEach(function(el){
          pushUrl(urls, el.href || el.getAttribute("href") || "");
        });
        root.querySelectorAll("[data-src], [data-url], [data-blob-url]").forEach(function(el){
          pushUrl(urls, el.getAttribute("data-src") || el.getAttribute("data-url") || el.getAttribute("data-blob-url") || "");
        });
        return urls;
      }
      function expectedDurationSec(){
        // TG：短语音常显示 1" / 0:01；长语音 1:07
        var nodes = bubble.querySelectorAll(".audio-time, .audio .time, .time, .time-inner, .audio-subtitle, .audio");
        for (var i=0;i<nodes.length;i++){
          var t = String(nodes[i].textContent || "").trim();
          var m = t.match(/(\\d{1,2}):(\\d{2})(?:\\s*\\/\\s*(\\d{1,2}):(\\d{2}))?/);
          if (m) {
            // 优先取总时长（右侧 1:07），否则取单一时间
            if (m[3] != null) return parseInt(m[3],10)*60 + parseInt(m[4],10);
            return parseInt(m[1],10)*60 + parseInt(m[2],10);
          }
          var m2 = t.match(/(\\d{1,3})\\s*[\"″]/);
          if (m2) return parseInt(m2[1],10);
        }
        return 0;
      }
      function approxDurationFromBytes(bytes, mime){
        // opus/ogg voip ~16kbps；保守估计
        var bps = /mpeg|mp3/i.test(String(mime||"")) ? 32000 : 16000;
        return Math.max(1, Math.round((bytes * 8) / bps));
      }
      function durationMatches(got){
        var expect = expectedDurationSec();
        if (!expect || expect <= 0 || !got) return true;
        var approx = approxDurationFromBytes(got.bytes, got.mime);
        // 允许较大误差，但 1s vs 67s 必须拦下
        var lo = Math.max(1, expect * 0.35);
        var hi = Math.max(expect + 8, expect * 2.8);
        return approx >= lo && approx <= hi;
      }
      async function tryUrls(urls){
        for (var i=0;i<urls.length;i++){
          try {
            var got = await fetchUrl(urls[i]);
            if (got && got.bytes >= 64) {
              if (!got.mime || got.mime.indexOf("audio/") !== 0) {
                if (got.mime === "application/ogg" || /\\.ogg|\\.opus|\\.oga/i.test(urls[i])) got.mime = "audio/ogg";
                else if (!got.mime || got.mime === "application/octet-stream") got.mime = "audio/ogg";
              }
              if (!durationMatches(got)) continue;
              return got;
            }
          } catch (e) {}
        }
        return null;
      }
      function pausePlayback(){
        try {
          bubble.querySelectorAll("audio").forEach(function(a){
            try { a.pause(); a.currentTime = 0; } catch (e) {}
          });
        } catch (e) {}
        // 停掉连播：页面上其它正在播的语音一并 pause（避免抓到下一段）
        try {
          document.querySelectorAll("audio").forEach(function(a){
            try { if (!a.paused) { a.pause(); } } catch (e) {}
          });
        } catch (e) {}
        // 若仍显示播放中，再点一次 toggle 暂停
        try {
          var tog =
            bubble.querySelector(".audio.is-playing .toggle, .audio.is-playing .audio-toggle, .audio.playing .toggle")
            || bubble.querySelector(".audio-toggle, .toggle.audio-toggle, .audio .btn-icon.toggle");
          var root = bubble.querySelector(".audio.is-playing, .audio.playing, .media-voice-message.is-playing");
          if (root && tog) {
            try { tog.dispatchEvent(new MouseEvent("click", { bubbles:true, cancelable:true, view:window })); } catch (e) {
              try { tog.click(); } catch (e2) {}
            }
          }
        } catch (e) {}
      }
      async function maybeAwait(v){
        if (v && typeof v.then === "function") {
          try { return await v; } catch (e) { return null; }
        }
        return v;
      }
      async function downloadViaManagers(){
        try {
          var midAttr = bubble.getAttribute("data-mid")
            || (bubble.querySelector("[data-mid]") && bubble.querySelector("[data-mid]").getAttribute("data-mid"))
            || "";
          var midNum = Number(midAttr);
          if (!Number.isFinite(midNum)) midNum = Number(String(midAttr).replace(/[^0-9-]/g, ""));
          if (!Number.isFinite(midNum)) return null;
          function resolvePeer(){
            try {
              var im = w.appImManager;
              if (im && im.chat && im.chat.peerId != null) return im.chat.peerId;
            } catch (e) {}
            var raw =
              bubble.getAttribute("data-peer-id")
              || (document.querySelector(".chat.active, #column-center .chat") || {}).getAttribute?.("data-peer-id")
              || "";
            if (!raw) return null;
            var n = Number(raw);
            return Number.isFinite(n) ? n : raw;
          }
          var peer = resolvePeer();
          var managers = (w.rootScope && w.rootScope.managers) || w.Managers || null;
          var appMessages = (managers && managers.appMessagesManager) || w.appMessagesManager;
          try {
            var im2 = w.appImManager;
            if (!appMessages && im2 && im2.managers) appMessages = im2.managers.appMessagesManager;
            if (!appMessages && im2 && im2.chat && im2.chat.managers) appMessages = im2.chat.managers.appMessagesManager;
          } catch (e) {}
          var apiFile = (managers && managers.apiFileManager) || w.apiFileManager;
          var appDocs = (managers && managers.appDocsManager) || w.appDocsManager;
          var msg = null;
          if (appMessages) {
            if (peer != null && appMessages.getMessageByPeer) {
              msg = await maybeAwait(appMessages.getMessageByPeer(peer, midNum));
            }
            if (!msg && appMessages.getMessageById) msg = await maybeAwait(appMessages.getMessageById(midNum));
            if (!msg && appMessages.getMessage) msg = await maybeAwait(appMessages.getMessage(midNum));
          }
          var media = (msg && (msg.media || (msg.message && msg.message.media))) || null;
          var doc = media && (media.document || media.voice || (media.webpage && media.webpage.document) || null);
          if (!doc && media && media._ === "document") doc = media;
          if (doc && appDocs && appDocs.getDoc && doc.id) {
            try { doc = (await maybeAwait(appDocs.getDoc(doc.id))) || doc; } catch (e) {}
          }
          if (!doc || !apiFile) return null;
          if (apiFile.downloadMediaURL) {
            try {
              var url = await maybeAwait(apiFile.downloadMediaURL({ media: doc }));
              if (url) {
                var g1 = await fetchUrl(url);
                if (g1 && g1.bytes >= 64) {
                  if (!g1.mime || g1.mime.indexOf("audio/") !== 0) g1.mime = "audio/ogg";
                  if (durationMatches(g1)) return g1;
                }
              }
            } catch (e) {}
          }
          if (apiFile.downloadMedia) {
            try {
              var blob = await maybeAwait(apiFile.downloadMedia({ media: doc }));
              if (blob && blob.size >= 64) {
                var b64 = await blobToB64(blob);
                var g2 = { base64: b64, mime: blob.type || "audio/ogg", bytes: blob.size };
                if (durationMatches(g2)) return g2;
              }
            } catch (e) {}
          }
        } catch (e) {}
        return null;
      }

      // 1) 优先按 mid 走 managers 下载（不点播放，避免 TG 连播下一段）
      var got = await downloadViaManagers();
      if (got) return got;

      // 2) 仅当前气泡内已有 src / blob（绝不扫整页 document）
      got = await tryUrls(collectUrls(bubble));
      if (got) return got;

      // 3) 仍无流：点播放拉流，但只认本气泡 URL，拿到立刻暂停，防止连播污染
      var play =
        bubble.querySelector(".audio-toggle, .toggle.audio-toggle, .audio .btn-icon.toggle, .audio-play, .voice-message .btn-icon, .audio .tgico-play, .audio .tgico-download, button.audio-play")
        || bubble.querySelector(".audio .toggle, .media-voice-message .toggle, .document-message.audio .toggle");
      if (play) {
        try { play.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window })); } catch (e) {
          try { play.click(); } catch (e2) {}
        }
        for (var t=0;t<12;t++){
          await sleep(250);
          got = await tryUrls(collectUrls(bubble));
          if (got) {
            pausePlayback();
            return got;
          }
        }
        pausePlayback();
      }

      // 4) 最后再试一次 managers（播放可能触发了本地缓存）
      got = await downloadViaManagers();
      if (got) {
        pausePlayback();
        return got;
      }
      pausePlayback();
      return null;
    }
    function findBubble(mid, kind){
      var id = String(mid || "");
      var raw = id.replace(/^tg_/, "");
      var nodes = Array.from(document.querySelectorAll("[data-hx-tg-msg-id]"));
      for (var i=0;i<nodes.length;i++){
        var attr = nodes[i].getAttribute("data-hx-tg-msg-id") || "";
        if (attr === id || attr === raw || attr === ("tg_" + raw)) {
          return nodes[i].classList && nodes[i].classList.contains("bubble")
            ? nodes[i]
            : (nodes[i].closest ? (nodes[i].closest(".bubble") || nodes[i]) : nodes[i]);
        }
      }
      if (raw) {
        var esc = raw.replace(/"/g, "");
        var byMid =
          document.querySelector('.bubble[data-mid="'+esc+'"]')
          || document.querySelector('[data-mid="'+esc+'"]');
        if (byMid) {
          var bubble = byMid.closest ? (byMid.closest(".bubble") || byMid) : byMid;
          try { bubble.setAttribute("data-hx-tg-msg-id", id.indexOf("tg_") === 0 ? id : ("tg_" + raw)); } catch (e) {}
          return bubble;
        }
      }
      // 临时 mid 已翻成正式 mid：按「识别中」按钮 + busy 回绑（仅唯一候选时）
      try {
        var btnAttr = kind === "audio" ? "data-hx-tg-media-audio-btn" : "data-hx-tg-media-img-btn";
        var matches = [];
        var busyBtns = document.querySelectorAll("[" + btnAttr + "]");
        for (var bi=0; bi<busyBtns.length; bi++) {
          var bbtn = busyBtns[bi];
          if (!bbtn.disabled) continue;
          var bb = bbtn.closest ? bbtn.closest(".bubble") : null;
          if (!bb) continue;
          var nowId = resolveTgMessageId(bb);
          if (nowId === id || nowId === ("tg_" + raw) || String(nowId).replace(/^tg_/, "") === raw) {
            try { bb.setAttribute("data-hx-tg-msg-id", nowId); } catch (e) {}
            return bb;
          }
          if (store.busy && store.busy[nowId] === kind) matches.push(bb);
        }
        if (matches.length === 1) {
          var only = matches[0];
          var onlyId = resolveTgMessageId(only);
          try { only.setAttribute("data-hx-tg-msg-id", onlyId); } catch (e) {}
          return only;
        }
      } catch (e) {}
      return null;
    }
    function requeue(item, mid, kind){
      var retries = Number(item && item.retries || 0);
      if (retries >= 15) return false;
      try {
        if (store.busy) store.busy[mid] = kind;
      } catch (e) {}
      store.queue.push({
        message_id: mid,
        kind: kind,
        enqueued_at: Date.now(),
        retries: retries + 1
      });
      return true;
    }
    function failLocal(mid, kind, code, safeMsg){
      errors.push({ message_id: mid, kind: kind, error: code });
      try { if (store.busy) delete store.busy[mid]; } catch (e) {}
      if (!store.results) store.results = {};
      store.results[mid] = {
        message_id: mid,
        kind: kind,
        ok: false,
        error_safe_message: safeMsg
      };
      var bubble = findBubble(mid, kind);
      if (!bubble) return;
      try { bubble.setAttribute("data-hx-tg-msg-id", mid); } catch (e) {}
      var attr = kind === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
      var btn = bubble.querySelector("["+attr+"]");
      if (btn) {
        btn.disabled = false;
        btn.textContent = kind === "image" ? "点击翻译图片" : "点击翻译语音";
      }
      if (bubble.querySelector("[data-hx-tg-media-result]")) return;
      var panel = document.createElement("div");
      panel.setAttribute("data-hx-tg-media-result", "1");
      panel.setAttribute("data-hx-ui", "1");
      panel.style.cssText =
        "margin-top:6px;padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.06);border:1px solid rgba(248,113,113,0.45);";
      var body = document.createElement("div");
      body.style.cssText = "color:#f87171;font:13px/1.45 system-ui,-apple-system,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;";
      body.textContent = safeMsg || "识别失败";
      panel.appendChild(body);
      var mount = bubble.querySelector(".bubble-content, .message") || bubble;
      mount.appendChild(panel);
    }
    for (var i=0;i<batch.length;i++){
      var item = batch[i];
      var mid = String(item.message_id || "");
      var kind = item.kind === "image" ? "image" : "audio";
      try {
        var bubble = findBubble(mid, kind);
        if (!bubble) {
          if (requeue(item, mid, kind)) continue;
          failLocal(mid, kind, "bubble_not_found", "找不到对应消息气泡，请滚动到该消息可见后再试");
          continue;
        }
        // 气泡 mid 已从临时值翻成正式值：迁移 busy，后续请求用新 id
        var liveMid = resolveTgMessageId(bubble);
        if (liveMid && liveMid !== mid) {
          try {
            if (store.busy && store.busy[mid]) {
              store.busy[liveMid] = store.busy[mid];
              delete store.busy[mid];
            }
          } catch (e) {}
          mid = liveMid;
          try { bubble.setAttribute("data-hx-tg-msg-id", mid); } catch (e) {}
        }
        // 自己刚发出的临时 mid（负值）媒体常未就绪 → 静默重试，避免误报「找不到气泡」
        var midAttrNow = bubble.getAttribute("data-mid")
          || (bubble.querySelector("[data-mid]") && bubble.querySelector("[data-mid]").getAttribute("data-mid"))
          || "";
        var midNumNow = Number(midAttrNow);
        if (Number.isFinite(midNumNow) && midNumNow < 0) {
          if (requeue(item, mid, kind)) continue;
          failLocal(mid, kind, "message_pending", "消息还在发送中，请等发送成功后再点翻译");
          continue;
        }
        var got = kind === "image" ? await extractImage(bubble) : await extractAudio(bubble);
        var minBytes = kind === "audio" ? 64 : 400;
        if (!got || !got.base64 || got.bytes < minBytes) {
          // 新发图可能还在加载：多等几轮再失败
          if (Number(item.retries || 0) < 8 && requeue(item, mid, kind)) continue;
          failLocal(
            mid,
            kind,
            kind === "image" ? "media_extract_failed" : "media_url_missing",
            kind === "audio"
              ? "无法读取语音，请先点击播放待波形加载后再点「点击翻译语音」"
              : "无法读取图片内容，请点开预览加载完成后再试"
          );
          continue;
        }
        var mimeHint = kind === "image" ? "image/jpeg" : "audio/ogg";
        var mime = (got.mime && got.mime.length >= 3) ? got.mime : mimeHint;
        if (kind === "image" && mime.indexOf("image/") !== 0) mime = "image/jpeg";
        // 必须含 "hash" 才能过后端 safeHashSchema
        var fp = "media_hash_" + stableHash(mid + ":" + kind + ":" + String(got.bytes || 0));
        var msgFp = "msg_hash_" + stableHash(mid);
        requests.push({
          kind: kind,
          mime_type: mime,
          content_base64: got.base64,
          byte_length: got.bytes,
          message_id: mid,
          media_fingerprint_hash: fp,
          message_fingerprint_hash: msgFp
        });
      } catch (e) {
        failLocal(mid, kind, "extract_failed", "读取媒体失败，请稍后重试");
      }
    }
    return { requests: requests, errors: errors };
  })()`;
}

export function buildTgMediaBusyInjection(input: {
  message_id: string;
  kind: "image" | "audio";
  busy: boolean;
}): string {
  return `(function(){
    var mid=${JSON.stringify(input.message_id)};
    var kind=${JSON.stringify(input.kind)};
    var busy=${input.busy ? "true" : "false"};
    var store = window.__hxTgMediaXlate || (window.__hxTgMediaXlate = { queue:[], cancels:[], busy:{}, results:{} });
    if (busy) store.busy[mid] = kind; else delete store.busy[mid];
    var bubble = document.querySelector('[data-hx-tg-msg-id="'+mid.replace(/"/g,'')+'"]')
      || document.querySelector('.bubble[data-mid="'+String(mid).replace(/^tg_/,"").replace(/"/g,"")+'"]');
    if (!bubble) return { ok:false };
    var attr = kind === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
    var btn = bubble.querySelector("["+attr+"]");
    if (btn) {
      btn.disabled = !!busy;
      btn.textContent = busy
        ? "识别翻译中…"
        : (kind === "image" ? "点击翻译图片" : "点击翻译语音");
    }
    return { ok:true };
  })()`;
}

export function buildTgApplyMediaResultsInjection(
  results: Array<{
    message_id: string;
    kind: "image" | "audio";
    ok: boolean;
    recognized_text?: string;
    translated_text?: string;
    skipped_same_language?: boolean;
    error_safe_message?: string;
  }>
): string {
  return `(function(){
    var results=${JSON.stringify(results)};
    var applied = 0, skipped = 0, deferred = 0;
    function hxTgUiDark(){
      try {
        var t = localStorage.getItem("hx_ui_theme");
        if (t === "light") return false;
        if (t === "dark") return true;
      } catch (e) {}
      try {
        return document.documentElement.classList.contains("night") || document.documentElement.classList.contains("dark");
      } catch (e2) { return true; }
    }
    function hxTgMediaPanelCss(){
      return hxTgUiDark()
        ? "margin-top:6px;padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.35);border:1px solid rgba(31,209,142,0.35);"
        : "margin-top:6px;padding:8px 10px;border-radius:8px;background:#ffffff;border:1px solid #e4e7ec;box-shadow:0 4px 12px rgba(29,33,41,0.06);";
    }
    function hxTgBodyColor(){ return hxTgUiDark() ? "#e2e8f0" : "#2d3642"; }
    function hxTgLabelColor(){ return hxTgUiDark() ? "rgba(226,232,240,0.65)" : "#697586"; }
    function hxTgAccent(){ return hxTgUiDark() ? "#0f9f6e" : "#16c47f"; }
    function mkLabel(text){
      var el = document.createElement("div");
      el.style.cssText = "color:"+hxTgLabelColor()+";font:12px/1.35 system-ui,-apple-system,sans-serif;margin:0 0 4px;";
      el.textContent = text;
      return el;
    }
    function mkBody(text, color){
      var el = document.createElement("div");
      el.style.cssText = "color:"+color+";font:13px/1.45 system-ui,-apple-system,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 8px;";
      el.textContent = text || "—";
      return el;
    }
    function clearTextOverlays(mid){
      try {
        var root = document.getElementById("hx-tg-translation-layer");
        if (root) {
          var raw = String(mid||"").replace(/^tg_/, "").replace(/"/g,"");
          root.querySelectorAll('[data-hx-tg-mid="'+raw+'"],[data-hx-tg-mid="tg_'+raw+'"]').forEach(function(n){ n.remove(); });
        }
      } catch (e) {}
    }
    for (var i=0;i<results.length;i++){
      var r = results[i];
      var mid = String(r.message_id || "");
      var store = window.__hxTgMediaXlate || (window.__hxTgMediaXlate = { queue:[], cancels:[], busy:{}, results:{} });
      if (!store.results) store.results = {};
      // 先缓存：即便当前气泡被 TG 重绘掉了，后续 ensure 也能贴回
      store.results[mid] = {
        message_id: mid,
        kind: r.kind === "image" ? "image" : "audio",
        ok: !!r.ok,
        recognized_text: r.recognized_text,
        translated_text: r.translated_text,
        skipped_same_language: !!r.skipped_same_language,
        error_safe_message: r.error_safe_message
      };
      if (store.busy) delete store.busy[mid];
      var rawMid = mid.replace(/^tg_/, "").replace(/"/g, "");
      var bubble =
        document.querySelector('[data-hx-tg-msg-id="'+mid.replace(/"/g,'')+'"]')
        || document.querySelector('.bubble[data-mid="'+rawMid+'"]')
        || document.querySelector('[data-mid="'+rawMid+'"]');
      if (!bubble) {
        // 虚拟列表：气泡不在 DOM 时先缓存，ensure 轮询滚回可见后会 mountCachedResult
        deferred++;
        skipped++;
        continue;
      }
      if (bubble && !bubble.classList.contains("bubble") && bubble.closest) {
        bubble = bubble.closest(".bubble") || bubble;
      }
      try { bubble.setAttribute("data-hx-tg-msg-id", mid); } catch (e) {}
      // 清掉媒体结果 + 误挂的文本译文条 + overlay
      bubble.querySelectorAll("[data-hx-tg-media-result],[data-hx-tg-translation]").forEach(function(n){ n.remove(); });
      clearTextOverlays(mid);
      try {
        var storeText = window.__hxTgTrans;
        if (storeText && storeText.byKey) {
          Object.keys(storeText.byKey).forEach(function(k){
            var row = storeText.byKey[k];
            if (row && (row.mid === rawMid || row.mid === mid || row.message_id === mid)) delete storeText.byKey[k];
          });
        }
      } catch (e) {}
      var panel = document.createElement("div");
      panel.setAttribute("data-hx-tg-media-result", "1");
      panel.setAttribute("data-hx-ui", "1");
      panel.style.cssText = hxTgMediaPanelCss();
      if (!r.ok) {
        panel.style.borderColor = "rgba(248,113,113,0.45)";
        panel.appendChild(mkBody(r.error_safe_message || "识别失败", "#f87171"));
      } else {
        var kind = r.kind === "image" ? "image" : "audio";
        var recLabel = kind === "image" ? "识别文本（OCR）" : "识别文本（语音转写）";
        var recText = String(r.recognized_text || "").trim() || "—";
        var trText = String(r.translated_text || r.recognized_text || "").trim() || "—";
        panel.appendChild(mkLabel(recLabel));
        panel.appendChild(mkBody(recText, hxTgBodyColor()));
        panel.appendChild(mkLabel(r.skipped_same_language ? "译文（已是目标语言）" : "译文"));
        panel.appendChild(mkBody(trText, hxTgAccent()));
        if (r.skipped_same_language) {
          var tip = document.createElement("div");
          tip.style.cssText = "margin-top:2px;font:12px/1.35 system-ui,-apple-system,sans-serif;color:"+hxTgAccent()+";";
          tip.textContent = "已是目标语言，未调用翻译";
          panel.appendChild(tip);
        }
        var controls = document.createElement("div");
        controls.style.cssText = "display:flex;gap:8px;margin-top:4px;align-items:center;";
        var retry = document.createElement("button");
        retry.type = "button";
        retry.setAttribute("data-hx-ui", "1");
        retry.setAttribute("title", "重新识别翻译");
        retry.setAttribute("aria-label", "重新识别翻译");
        retry.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
        retry.style.cssText =
          "border:0;background:transparent;padding:2px;cursor:pointer;color:"+hxTgAccent()+";display:inline-flex;align-items:center;line-height:1;";
        retry.addEventListener("click", function(ev){
          try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {}
          try { delete store.results[mid]; } catch (e) {}
          var attr = kind === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
          var btn = bubble.querySelector("["+attr+"]");
          panel.remove();
          if (btn) btn.click();
        }, true);
        controls.appendChild(retry);
        panel.appendChild(controls);
      }
      var mount = bubble.querySelector(".bubble-content, .message") || bubble;
      mount.appendChild(panel);
      var kindBtn = r.kind === "image" ? "image" : "audio";
      var attr = kindBtn === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
      var btn = bubble.querySelector("["+attr+"]");
      if (btn) {
        btn.disabled = false;
        btn.textContent = kindBtn === "image" ? "点击翻译图片" : "点击翻译语音";
      }
      applied++;
    }
    return { applied: applied, skipped: skipped, deferred: deferred };
  })()`;
}

export function buildTgDrainMediaCancelsInjection(): string {
  return `(function(){
    var store = window.__hxTgMediaXlate;
    if (!store) return { cancels: [] };
    var cancels = (store.cancels || []).splice(0, 20);
    return { cancels: cancels };
  })()`;
}

export function buildTgResetStuckMediaInjection(): string {
  return `(function(){
    var store = window.__hxTgMediaXlate;
    var reset = 0;
    if (store && store.busy) {
      Object.keys(store.busy).forEach(function(k){ delete store.busy[k]; reset++; });
    }
    document.querySelectorAll("[data-hx-tg-media-img-btn],[data-hx-tg-media-audio-btn]").forEach(function(btn){
      btn.disabled = false;
      if (btn.hasAttribute("data-hx-tg-media-img-btn")) btn.textContent = "点击翻译图片";
      else btn.textContent = "点击翻译语音";
    });
    return { reset: reset };
  })()`;
}

export function buildTgShowToastInjection(input: {
  message: string;
  tone?: "info" | "danger";
  ms?: number;
}): string {
  const message = JSON.stringify(String(input.message || "").slice(0, 240));
  const tone = input.tone === "danger" ? "danger" : "info";
  const ms = Math.max(1200, Math.min(8000, Number(input.ms) || 2800));
  return `(function(){
    var msg=${message};
    var tone=${JSON.stringify(tone)};
    var ms=${ms};
    var id="hx-tg-toast";
    var old=document.getElementById(id);
    if(old){
      var prev=Number(old.getAttribute("data-hx-timer")||"0");
      if(prev) try{ window.clearTimeout(prev); }catch(e){}
      try{ old.remove(); }catch(e){}
    }
    var el=document.createElement("div");
    el.id=id;
    el.setAttribute("data-hx-ui","1");
    el.textContent=msg;
    var dark=true;
    try{
      var t=localStorage.getItem("hx_ui_theme");
      if(t==="light") dark=false;
      else if(t==="dark") dark=true;
      else dark=document.documentElement.classList.contains("night")||document.documentElement.classList.contains("dark");
    }catch(e){}
    el.style.cssText=
      "position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:2147483646;max-width:min(480px,86vw);"+
      "padding:10px 14px;border-radius:10px;font:13px/1.4 system-ui,-apple-system,sans-serif;"+
      "box-shadow:0 8px 24px rgba(15,23,42,0.28);pointer-events:none;"+
      (tone==="danger"
        ? "background:#7f1d1d;color:#fecaca;border:1px solid rgba(248,113,113,0.55);"
        : (dark
          ? "background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.45);"
          : "background:#ffffff;color:#0f172a;border:1px solid rgba(148,163,184,0.55);"));
    document.body.appendChild(el);
    var timer=setTimeout(function(){ try{ el.remove(); }catch(e){} }, ms);
    try{ el.setAttribute("data-hx-timer", String(timer)); }catch(e){}
    return { ok:true };
  })()`;
}

export function buildTgClearToastInjection(): string {
  return `(function(){
    var el=document.getElementById("hx-tg-toast");
    if(!el) return { ok:true, cleared:false };
    var prev=Number(el.getAttribute("data-hx-timer")||"0");
    if(prev) try{ window.clearTimeout(prev); }catch(e){}
    try{ el.remove(); }catch(e){}
    return { ok:true, cleared:true };
  })()`;
}
