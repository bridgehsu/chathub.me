/**
 * Telegram 素材发送（tweb /k/）。
 * 优先走 appMessagesManager.sendFile（与语音消息同路径，不依赖附件菜单/弹层）。
 * managers 不可用时再回退：注入 chat-input file input + 强制点 popup-new-media 发送。
 */
import { buildTgSendTextInjection } from "./tg-text-send";
import { TG_ATTACH_SELS } from "./tg-adapter";

export interface TgMaterialSendPayload {
  base64: string;
  mimeType: string;
  fileName: string;
  mediaKind?: "image" | "video" | "file" | "audio";
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildTgSendMediaInjection(payload: TgMaterialSendPayload): string {
  const b64 = jsString(payload.base64);
  const mime = jsString(payload.mimeType);
  const name = jsString(payload.fileName);
  const kind = jsString(payload.mediaKind || "file");
  return `(async function(){
    var B64=${b64};
    var MIME=${mime};
    var NAME=${name};
    var KIND=${kind};
    var ATTACH_SELS=${JSON.stringify(TG_ATTACH_SELS)};
    function bytesFromB64(b64){
      var bin=atob(b64);
      var arr=new Uint8Array(bin.length);
      for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
      return arr;
    }
    function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
    function clearOutboundDismissCatcher(){
      try {
        var dismiss=document.getElementById("hx-tg-outbound-confirm-dismiss");
        if (dismiss && dismiss.parentNode) dismiss.parentNode.removeChild(dismiss);
      } catch(e){}
    }
    function resolvePeerId(){
      try {
        var im=window.appImManager;
        if(im && im.chat && im.chat.peerId!=null) return im.chat.peerId;
      } catch(e){}
      try {
        var chats=window.appImManager && window.appImManager.chats;
        if(chats && chats.length){
          for(var i=chats.length-1;i>=0;i--){
            if(chats[i] && chats[i].peerId!=null) return chats[i].peerId;
          }
        }
      } catch(e){}
      var chat=document.querySelector(".chat.active")
        || document.querySelector("#column-center .chat")
        || document.querySelector(".chat");
      var raw=chat && (chat.getAttribute("data-peer-id")||chat.getAttribute("data-chat-id"));
      if(!raw){
        var hdr=document.querySelector(".sidebar-header");
        raw=hdr && hdr.getAttribute("data-peer-id");
      }
      if(!raw) return null;
      var n=Number(raw);
      return Number.isFinite(n) ? n : raw;
    }
    function resolveSendingParams(peerId){
      try {
        var im=window.appImManager;
        if(im && im.chat && typeof im.chat.getMessageSendingParams==="function"){
          return im.chat.getMessageSendingParams();
        }
      } catch(e){}
      return { peerId: peerId, clearDraft: true };
    }
    function resolveMessagesManager(){
      var w=window;
      var managers=(w.rootScope && w.rootScope.managers) || w.Managers || null;
      var fromManagers=managers && managers.appMessagesManager;
      if(fromManagers) return fromManagers;
      try {
        var im=w.appImManager;
        if(im && im.managers && im.managers.appMessagesManager) return im.managers.appMessagesManager;
        if(im && im.chat && im.chat.managers && im.chat.managers.appMessagesManager){
          return im.chat.managers.appMessagesManager;
        }
      } catch(e){}
      return w.appMessagesManager || null;
    }
    function isMicOrRecord(el){
      if (!el) return true;
      var label=((el.getAttribute("aria-label")||"")+" "+(el.getAttribute("title")||"")+" "+(el.className||"")+" "+(el.textContent||"")).toLowerCase();
      if (/record|voice|mic|录音|语音|microphone|rp-record|btn-record/.test(label)) return true;
      if (el.classList && (el.classList.contains("record") || el.classList.contains("btn-record"))) return true;
      return false;
    }
    function forceClick(el){
      if (!el) return false;
      try {
        var opts={bubbles:true,cancelable:true,view:window,composed:true};
        el.dispatchEvent(new PointerEvent("pointerdown", opts));
        el.dispatchEvent(new MouseEvent("mousedown", opts));
        el.dispatchEvent(new PointerEvent("pointerup", opts));
        el.dispatchEvent(new MouseEvent("mouseup", opts));
        el.dispatchEvent(new MouseEvent("click", opts));
        if (typeof el.click === "function") el.click();
        return true;
      } catch(e){ return false; }
    }
    function findChatFileInput(){
      var sels=[
        ".chat-input input[type='file']",
        ".new-message-wrapper input[type='file']",
        ".rows-wrapper input[type='file']",
        "#column-center input[type='file']",
        ".attach-file input[type='file']",
        "input[type='file']"
      ];
      for (var i=0;i<sels.length;i++){
        var nodes=document.querySelectorAll(sels[i]);
        for (var j=0;j<nodes.length;j++){
          var el=nodes[j];
          if (el.closest(".chatlist, #column-left, .popup")) continue;
          return el;
        }
      }
      return null;
    }
    function clickAttach(){
      for (var i=0;i<ATTACH_SELS.length;i++){
        var nodes=document.querySelectorAll(ATTACH_SELS[i]);
        for (var j=0;j<nodes.length;j++){
          var el=nodes[j];
          if (isMicOrRecord(el)) continue;
          try { forceClick(el.closest("button")||el); return true; } catch(e){}
        }
      }
      var candidates=document.querySelectorAll(".chat-input button.btn-icon, .chat-input button.btn-menu-toggle, .chat-input-container button");
      for (var k=0;k<candidates.length;k++){
        var c=candidates[k];
        if (isMicOrRecord(c)) continue;
        var cls=(c.className||"").toLowerCase();
        if (/attach|menu-toggle|btn-menu/.test(cls) && !/send|emoji|smile|sticker|bot/.test(cls)) {
          try { forceClick(c); return true; } catch(e){}
        }
      }
      return false;
    }
    function menuClick(patterns){
      var items=Array.from(document.querySelectorAll(".btn-menu-item, .menu-horizontal-div-item, [role='menuitem'], .btn-menu .btn-menu-item, .popup-menu .btn-menu-item"));
      for (var i=0;i<items.length;i++){
        var el=items[i];
        var label=((el.getAttribute("aria-label")||"")+" "+(el.textContent||"")).trim();
        if (!label) continue;
        for (var p=0;p<patterns.length;p++){
          if (patterns[p].test(label)) {
            try { forceClick(el.closest("button,[role='menuitem'],.btn-menu-item")||el); return true; } catch(e){}
          }
        }
      }
      return false;
    }
    function injectFile(input){
      try {
        var file=new File([bytesFromB64(B64)], NAME, { type: MIME });
        var dt=new DataTransfer();
        dt.items.add(file);
        input.files=dt.files;
        input.dispatchEvent(new Event("change", { bubbles:true }));
        input.dispatchEvent(new Event("input", { bubbles:true }));
        return true;
      } catch(e) {
        return false;
      }
    }
    function findPopupSendBtn(){
      var roots=[
        document.querySelector(".popup-new-media.active"),
        document.querySelector(".popup-send-photo.active"),
        document.querySelector(".popup-new-media"),
        document.querySelector(".popup-send-photo"),
        document.querySelector(".popup.active")
      ].filter(Boolean);
      var sels=[
        "button.btn-primary.btn-color-primary",
        ".popup-header button.btn-primary",
        "button.btn-primary",
        ".popup-buttons button.primary",
        "button.popup-button.primary"
      ];
      for (var r=0;r<roots.length;r++){
        var root=roots[r];
        for (var i=0;i<sels.length;i++){
          var el=root.querySelector(sels[i]);
          if (!el || isMicOrRecord(el)) continue;
          if (el.disabled || el.getAttribute("aria-disabled")==="true") continue;
          var rect=el.getBoundingClientRect();
          if (rect.width<8 || rect.height<8) continue;
          return el;
        }
      }
      var all=document.querySelectorAll(".popup-new-media button.btn-primary, .popup-send-photo button.btn-primary, .popup.active button.btn-primary.btn-color-primary");
      for (var j=0;j<all.length;j++){
        var b=all[j];
        if (b.disabled) continue;
        if (isMicOrRecord(b)) continue;
        return b;
      }
      return null;
    }
    function popupVisible(){
      return !!(document.querySelector(".popup-new-media.active, .popup-send-photo.active, .popup-new-media, .popup-send-photo"));
    }
    function trySendKey(){
      try {
        var opts={bubbles:true,cancelable:true,key:"Enter",code:"Enter",keyCode:13,which:13,ctrlKey:true};
        document.body.dispatchEvent(new KeyboardEvent("keydown", opts));
        return true;
      } catch(e){ return false; }
    }

    clearOutboundDismissCatcher();

    // 1) 优先 managers.sendFile（不依赖附件菜单 / 系统文件框 / 译发透明层）
    try {
      var peerId=resolvePeerId();
      var appMessages=resolveMessagesManager();
      if(peerId!=null && peerId!=="" && appMessages && typeof appMessages.sendFile==="function"){
        var bytes=bytesFromB64(B64);
        var blob=new Blob([bytes],{ type: MIME || "application/octet-stream" });
        var file=new File([blob], NAME || "file", { type: MIME || "application/octet-stream" });
        var objectURL=URL.createObjectURL(blob);
        var sendingParams=resolveSendingParams(peerId);
        if(sendingParams.peerId==null) sendingParams.peerId=peerId;
        var asMedia = KIND==="image" || KIND==="video";
        var args=Object.assign({}, sendingParams, {
          file: file,
          isMedia: asMedia,
          objectURL: objectURL,
          clearDraft: true
        });
        var ret=appMessages.sendFile(args);
        if(ret && typeof ret.then==="function") await ret;
        return {
          sent:true,
          attached:true,
          reason:"managers_sendfile",
          kind: KIND,
          send_mode:"managers",
          no_chat_text_logged:true
        };
      }
    } catch(mgrErr){
      // fall through to DOM path
    }

    // 2) DOM 回退：找到聊天区 file input；用临时 stub 拦住系统文件框
    var input=findChatFileInput();
    var opened=false;
    var menuHit=false;
    var stubbed=false;
    var origClick=null;
    if (input) {
      try {
        origClick=HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click=function(){ /* swallow OS dialog */ };
        stubbed=true;
      } catch(e){}
    }

    opened=clickAttach();
    await sleep(160);
    if (KIND==="image" || KIND==="video") {
      menuHit=menuClick([/photo|image|video|图片|相片|相册|gallery|视频|照片/i]);
    } else if (KIND==="audio") {
      menuHit=menuClick([/audio|music|音频|音乐|file|document|文件|文档/i]);
    } else {
      menuHit=menuClick([/file|document|文件|文档|attachment/i]);
    }
    await sleep(120);

    if (!input) input=findChatFileInput();
    if (!input) {
      if (stubbed && origClick) try { HTMLInputElement.prototype.click=origClick; } catch(e){}
      return { sent:false, attached:false, reason:"file_input_not_found", opened:opened, menu:menuHit, no_chat_text_logged:true };
    }

    if (!injectFile(input)) {
      if (stubbed && origClick) try { HTMLInputElement.prototype.click=origClick; } catch(e){}
      return { sent:false, attached:false, reason:"file_inject_failed", opened:opened, menu:menuHit, no_chat_text_logged:true };
    }

    if (stubbed && origClick) {
      try { HTMLInputElement.prototype.click=origClick; } catch(e){}
      stubbed=false;
    }

    var sent=false;
    var reason="attach_only_please_manual_send";
    var seenPopup=false;
    for (var attempt=0; attempt<40; attempt++){
      await sleep(250);
      if (popupVisible()) seenPopup=true;
      var btn=findPopupSendBtn();
      if (btn && forceClick(btn)) {
        await sleep(350);
        if (!popupVisible()) {
          sent=true;
          reason="send_clicked_popup_closed";
          break;
        }
        trySendKey();
        await sleep(400);
        if (!popupVisible()) {
          sent=true;
          reason="send_clicked_after_hotkey";
          break;
        }
        sent=true;
        reason="send_clicked";
      } else if (seenPopup && attempt>8 && attempt%5===0) {
        trySendKey();
      }
    }
    if (!sent && seenPopup) reason="popup_open_send_button_timeout";
    if (!sent && !seenPopup) reason="popup_not_opened_after_attach";

    return {
      sent: !!sent,
      attached: true,
      reason: reason,
      kind: KIND,
      opened: opened,
      menu: menuHit,
      popup_seen: seenPopup,
      send_mode: "dom_fallback",
      no_chat_text_logged:true
    };
  })()`;
}

export function buildTgSendMaterialTextInjection(text: string): string {
  return buildTgSendTextInjection(text);
}
