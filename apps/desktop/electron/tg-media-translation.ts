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
  readTgBubbleText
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
    var readTgBubbleText=${readTgBubbleText.toString()};
    var resolveTgMessageId=${resolveTgMessageId.toString()};
    var isTgOutgoingBubble=${isTgOutgoingBubble.toString()};
    var djb2=${djb2.toString()};
    var w = window;
    var store = w.__hxTgMediaXlate || (w.__hxTgMediaXlate = {
      queue: [],
      cancels: [],
      busy: {},
      results: {}
    });
    function root(){
      for (var i=0;i<TG_CONV_ROOT_SELS.length;i++){
        var el=document.querySelector(TG_CONV_ROOT_SELS[i]);
        if (el) return el;
      }
      return null;
    }
    function bubbles(){
      var r=root();
      if (!r) return [];
      for (var i=0;i<TG_MSG_SELS.length;i++){
        var found=Array.from(r.querySelectorAll(TG_MSG_SELS[i]));
        if (found.length) return found;
      }
      return [];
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
    for (var i=0;i<list.length;i++){
      var bubble = list[i];
      if (isTgOutgoingBubble(bubble)) continue;
      var hasImg = !!bubble.querySelector("img.media-photo, .media-photo img, .attachment.photo img, img[src*='blob:'], img[src*='progressive']");
      var hasAudio = !!bubble.querySelector("audio, .audio, .audio-time, .voice-message, audio source");
      if (hasImg) { ensureBtn(bubble, "image"); added++; }
      if (hasAudio) { ensureBtn(bubble, "audio"); added++; }
    }
    return { ok:true, buttons_touched: added, queue: store.queue.length };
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
    function findBubble(mid){
      var nodes = Array.from(document.querySelectorAll("[data-hx-tg-msg-id]"));
      for (var i=0;i<nodes.length;i++){
        if (nodes[i].getAttribute("data-hx-tg-msg-id") === mid) return nodes[i];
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
        var url = "";
        var mimeHint = kind === "image" ? "image/jpeg" : "audio/ogg";
        if (kind === "image") {
          var img =
            bubble.querySelector("img.media-photo")
            || bubble.querySelector(".media-photo img")
            || bubble.querySelector(".attachment.photo img")
            || bubble.querySelector("img[src]");
          url = img && (img.currentSrc || img.src) || "";
        } else {
          var audio = bubble.querySelector("audio") || bubble.querySelector("audio source");
          url = (audio && (audio.currentSrc || audio.src)) || "";
          if (!url) {
            var srcEl = bubble.querySelector("[data-src], source");
            url = srcEl && (srcEl.getAttribute("src") || srcEl.getAttribute("data-src")) || "";
          }
        }
        if (!url) {
          errors.push({ message_id: mid, kind: kind, error: "media_url_missing" });
          continue;
        }
        var got = await fetchUrl(url);
        var mime = got.mime || mimeHint;
        var fp = "tg_media_" + mid + "_" + kind + "_" + String(got.bytes || 0);
        requests.push({
          kind: kind,
          mime_type: mime,
          content_base64: got.base64,
          byte_length: got.bytes,
          message_id: mid,
          media_fingerprint_hash: fp,
          message_fingerprint_hash: "tg_msg_" + mid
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
      } else {
        var lines = [];
        if (r.recognized_text) lines.push("识别：" + r.recognized_text);
        if (r.translated_text) lines.push("译文：" + r.translated_text);
        if (r.skipped_same_language) lines.push("（同源跳过）");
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
