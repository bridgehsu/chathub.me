/**
 * Telegram 文本发送。
 * 优先走 appMessagesManager.sendText（绕过 compose 点击，避免中文素材被译发拦截）。
 * managers 不可用时再回退：写 compose + 点发送（DOM）。
 */
import { TG_COMPOSE_SELS, TG_SEND_SELS } from "./tg-adapter";

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildTgSendTextInjection(text: string): string {
  const encoded = jsString(text);
  return `(async function(){
    var TEXT=${encoded};
    var COMPOSE_SELS=${JSON.stringify(TG_COMPOSE_SELS)};
    var SEND_SELS=${JSON.stringify(TG_SEND_SELS)};
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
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
    function findCompose(){
      for (var i=0;i<COMPOSE_SELS.length;i++){
        var el=document.querySelector(COMPOSE_SELS[i]);
        if (el) return el;
      }
      return null;
    }
    function clearComposeDom(){
      var el=findCompose();
      if(!el) return false;
      try{ el.focus(); }catch(e){}
      try{
        if (el.isContentEditable || el.getAttribute("contenteditable")==="true"){
          el.textContent = "";
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: null }));
        } else if ("value" in el) {
          el.value = "";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }catch(e){}
      return true;
    }
    function findSend(){
      for (var i=0;i<SEND_SELS.length;i++){
        var el=document.querySelector(SEND_SELS[i]);
        if (el && !el.disabled) return el;
      }
      return null;
    }
    function setCompose(el, value){
      el.focus();
      if (el.isContentEditable || el.getAttribute("contenteditable")==="true"){
        el.textContent = value;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
      } else if ("value" in el) {
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }

    clearOutboundDismissCatcher();

    try {
      var peerId=resolvePeerId();
      var appMessages=resolveMessagesManager();
      if(peerId!=null && peerId!=="" && appMessages && typeof appMessages.sendText==="function"){
        var sendingParams=resolveSendingParams(peerId);
        if(sendingParams.peerId==null) sendingParams.peerId=peerId;
        var args=Object.assign({}, sendingParams, {
          text: TEXT,
          clearDraft: true
        });
        var ret=appMessages.sendText(args);
        if(ret && typeof ret.then==="function") await ret;
        clearComposeDom();
        return {
          sent:true,
          attached:false,
          reason:"managers_sendtext",
          send_mode:"managers",
          no_chat_text_logged:true
        };
      }
    } catch(mgrErr){
      // fall through
    }

    var compose = findCompose();
    if (!compose) return { sent:false, reason:"compose_not_found", no_chat_text_logged:true };
    setCompose(compose, TEXT);
    await sleep(80);
    // DOM 回退：素材直发短时放行，避免中文触发译发确认导致「假发送」
    try {
      var store=window.__hxTgSendGuard;
      if (store && typeof store==="object") {
        store.materialPassthroughUntil = Date.now() + 2500;
        store.materialPassthroughText = String(TEXT||"").trim();
      }
    } catch(e){}
    var sendBtn = findSend();
    if (sendBtn) {
      try { sendBtn.click(); } catch (e) {}
      await sleep(200);
      return { sent:true, reason:"send_clicked", attached:false, send_mode:"dom_fallback", no_chat_text_logged:true };
    }
    return { sent:false, attached:true, reason:"send_button_missing_please_manual", send_mode:"dom_fallback", no_chat_text_logged:true };
  })()`;
}

/** 清空 Telegram 输入框草稿（不记录正文）。 */
export function buildTgClearComposeTextInjection(): string {
  return `(function(){
    var COMPOSE_SELS=${JSON.stringify(TG_COMPOSE_SELS)};
    function findCompose(){
      for (var i=0;i<COMPOSE_SELS.length;i++){
        var el=document.querySelector(COMPOSE_SELS[i]);
        if (el) return el;
      }
      return null;
    }
    try {
      var el=findCompose();
      if(!el) return { ok:true, cleared:false, reason:"no_compose", no_chat_text_logged:true };
      try{ el.focus(); }catch(e){}
      if (el.isContentEditable || el.getAttribute("contenteditable")==="true"){
        el.textContent = "";
        try {
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: null }));
        } catch(e2) {
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } else if ("value" in el) {
        el.value = "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return { ok:true, cleared:true, no_chat_text_logged:true };
    } catch(err) {
      return { ok:false, reason:"clear_compose_failed", error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
