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
        // 用对象引用去重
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
      bubble.setAttribute("data-hx-tg-msg-id", mid);
      var attr = kind === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
      if (bubble.querySelector("[" + attr + "]")) return;
      var mount =
        bubble.querySelector(".bubble-content, .message") || bubble;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute(attr, "1");
      btn.setAttribute("data-hx-ui", "1");
      btn.textContent = kind === "image" ? "点击翻译图片" : "点击翻译语音";
      btn.style.cssText =
        "display:inline-block;margin-top:6px;padding:4px 8px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;font:12px/1.3 system-ui,-apple-system,sans-serif;cursor:pointer;";
      btn.addEventListener("click", function(ev){
        try { ev.preventDefault(); ev.stopPropagation(); } catch(e){}
        if (store.busy[mid]) return;
        store.queue.push({ message_id: mid, kind: kind, enqueued_at: Date.now() });
        btn.textContent = "识别翻译中…";
        btn.disabled = true;
        store.busy[mid] = kind;
      }, true);
      mount.appendChild(btn);
    }
    var list = bubbles();
    var added = 0;
    var stripped = 0;
    for (var i=0;i<list.length;i++){
      var bubble = list[i];
      // 文件 / 视频：不挂图片翻译按钮，并清掉误挂 UI
      if (isTgFileOrVideoBubble(bubble)) {
        try { stripTgTranslationUi(bubble); stripped++; } catch(e){}
        continue;
      }
      // 仅真实图片气泡挂按钮；反应/头像里的 img 不能当成「点击翻译图片」
      var mediaRoot = bubble.querySelector(
        ".media-photo, .attachment.photo, .album-item, .media-container .media-photo, .bubble-content .photo"
      );
      var hasImg = false;
      if (mediaRoot && !mediaRoot.closest(".reactions, .reaction, .avatar, .peer-avatar, .user-avatar, .chatlist")) {
        hasImg = !!mediaRoot.querySelector("img") || mediaRoot.matches("img") || mediaRoot.classList.contains("media-photo");
      }
      var hasAudio = !!bubble.querySelector("audio, .audio, .audio-time, .voice-message, audio source, .document-message.audio, .media-voice-message");
      if (!hasImg) {
        try {
          bubble.querySelectorAll("[data-hx-tg-media-img-btn], [data-hx-tg-media-result]").forEach(function(n){ n.remove(); });
        } catch(e){}
      }
      if (hasImg) { ensureBtn(bubble, "image"); added++; }
      if (hasAudio) { ensureBtn(bubble, "audio"); added++; }
    }
    return { ok:true, buttons_touched: added, stripped_file_video: stripped, queue: store.queue.length, outgoing_enabled: true };
  })()`;
}

export function buildTgDrainMediaTranslationRequestsInjection(): string {
  return `(async function(){
    var w = window;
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
      var audio = bubble.querySelector("audio") || bubble.querySelector("audio source");
      var url = (audio && (audio.currentSrc || audio.src)) || "";
      if (!url) {
        var srcEl = bubble.querySelector("[data-src], source");
        url = srcEl && (srcEl.getAttribute("src") || srcEl.getAttribute("data-src")) || "";
      }
      if (!url) return null;
      return await fetchUrl(url);
    }
    function findBubble(mid){
      var nodes = Array.from(document.querySelectorAll("[data-hx-tg-msg-id]"));
      for (var i=0;i<nodes.length;i++){
        if (nodes[i].getAttribute("data-hx-tg-msg-id") === mid) return nodes[i];
      }
      // 兼容 mid 数字：data-mid
      var dig = String(mid || "").replace(/^tg_/, "");
      if (dig) {
        var byMid = document.querySelector('.bubble[data-mid="'+dig.replace(/"/g,"")+'"]');
        if (byMid) return byMid;
      }
      return null;
    }
    for (var i=0;i<batch.length;i++){
      var item = batch[i];
      var mid = String(item.message_id || "");
      var kind = item.kind === "image" ? "image" : "audio";
      try {
        var bubble = findBubble(mid);
        if (!bubble) {
          errors.push({ message_id: mid, kind: kind, error: "bubble_not_found" });
          continue;
        }
        var got = kind === "image" ? await extractImage(bubble) : await extractAudio(bubble);
        if (!got || !got.base64 || got.bytes < 400) {
          errors.push({ message_id: mid, kind: kind, error: kind === "image" ? "media_extract_failed" : "media_url_missing" });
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
        errors.push({ message_id: mid, kind: kind, error: String(e && e.message || e || "extract_failed") });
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
    var bubble = document.querySelector('[data-hx-tg-msg-id="'+mid.replace(/"/g,'')+'"]');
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
    var applied = 0, skipped = 0;
    for (var i=0;i<results.length;i++){
      var r = results[i];
      var mid = String(r.message_id || "");
      var bubble = document.querySelector('[data-hx-tg-msg-id="'+mid.replace(/"/g,'')+'"]');
      if (!bubble) { skipped++; continue; }
      bubble.querySelectorAll("[data-hx-tg-media-result]").forEach(function(n){ n.remove(); });
      var panel = document.createElement("div");
      panel.setAttribute("data-hx-tg-media-result", "1");
      panel.setAttribute("data-hx-ui", "1");
      panel.style.cssText =
        "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.08);font:12px/1.45 system-ui,-apple-system,sans-serif;color:#38bdf8;white-space:pre-wrap;overflow-wrap:anywhere;";
      if (!r.ok) {
        panel.style.color = "#f87171";
        panel.textContent = r.error_safe_message || "识别失败";
      } else if (r.skipped_same_language) {
        panel.style.cssText =
          "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.04);border:1px dashed rgba(31,209,142,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#0f9f6e;white-space:pre-wrap;overflow-wrap:anywhere;";
        panel.textContent = "已是目标语言，未调用翻译";
      } else {
        panel.style.cssText =
          "margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.06);border:1px solid rgba(31,209,142,0.35);font:13px/1.45 system-ui,-apple-system,sans-serif;color:#0f9f6e;white-space:pre-wrap;overflow-wrap:anywhere;";
        var lines = [];
        if (r.recognized_text) lines.push("识别：" + r.recognized_text);
        if (r.translated_text) lines.push("译文：" + r.translated_text);
        panel.textContent = lines.join("\\n") || "完成";
      }
      var mount = bubble.querySelector(".bubble-content, .message") || bubble;
      mount.appendChild(panel);
      var kind = r.kind === "image" ? "image" : "audio";
      var attr = kind === "image" ? "data-hx-tg-media-img-btn" : "data-hx-tg-media-audio-btn";
      var btn = bubble.querySelector("["+attr+"]");
      if (btn) {
        btn.disabled = false;
        btn.textContent = kind === "image" ? "点击翻译图片" : "点击翻译语音";
      }
      var store = window.__hxTgMediaXlate;
      if (store && store.busy) delete store.busy[mid];
      applied++;
    }
    return { applied: applied, skipped: skipped };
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
