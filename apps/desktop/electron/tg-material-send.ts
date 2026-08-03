/**
 * Telegram 素材发送（tweb /k/）。
 * 不用 WA 附件菜单流：直接注入 chat-input 内隐藏 file input，
 * 拦截 input.click 避免系统文件框；在 popup-new-media 上强制点发送。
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
          // 优先聊天区隐藏 input（tweb 挂在 new-message-wrapper）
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
      // 全局兜底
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

    // 1) 找到聊天区 file input；用临时 stub 拦住系统文件框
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

    // 2) 打开附件菜单并点类型，好让 tweb 设置 willAttachType（document/media）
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
      return { sent:false, attached:false, reason:"file_input_not_found", opened:opened, menu:menuHit };
    }

    if (!injectFile(input)) {
      if (stubbed && origClick) try { HTMLInputElement.prototype.click=origClick; } catch(e){}
      return { sent:false, attached:false, reason:"file_inject_failed", opened:opened, menu:menuHit };
    }

    if (stubbed && origClick) {
      try { HTMLInputElement.prototype.click=origClick; } catch(e){}
      stubbed=false;
    }

    // 3) 等发送预览弹层，再强制点「发送」
    var sent=false;
    var reason="attach_only_please_manual_send";
    var seenPopup=false;
    for (var attempt=0; attempt<40; attempt++){
      await sleep(250);
      if (popupVisible()) seenPopup=true;
      var btn=findPopupSendBtn();
      if (btn && forceClick(btn)) {
        await sleep(350);
        // 弹层关掉视为发送成功
        if (!popupVisible()) {
          sent=true;
          reason="send_clicked_popup_closed";
          break;
        }
        // 有的版本点完仍短暂保留；再补一次 Ctrl+Enter
        trySendKey();
        await sleep(400);
        if (!popupVisible()) {
          sent=true;
          reason="send_clicked_after_hotkey";
          break;
        }
        // 仍在：先记一次点击成功，继续重试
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
      popup_seen: seenPopup
    };
  })()`;
}

export function buildTgSendMaterialTextInjection(text: string): string {
  return buildTgSendTextInjection(text);
}
