/**
 * Telegram 文本发送：写 compose + 点发送（DOM）。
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
    function findCompose(){
      for (var i=0;i<COMPOSE_SELS.length;i++){
        var el=document.querySelector(COMPOSE_SELS[i]);
        if (el) return el;
      }
      return null;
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
    var compose = findCompose();
    if (!compose) return { sent:false, reason:"compose_not_found" };
    setCompose(compose, TEXT);
    await sleep(80);
    var sendBtn = findSend();
    if (sendBtn) {
      try { sendBtn.click(); } catch (e) {}
      await sleep(200);
      return { sent:true, reason:"send_clicked", attached:false };
    }
    return { sent:false, attached:true, reason:"send_button_missing_please_manual" };
  })()`;
}
