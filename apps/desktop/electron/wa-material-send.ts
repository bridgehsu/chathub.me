/**
 * WhatsApp Web 素材图片发送：通过 file input 注入图片并点击发送。
 * 仅操作附件/发送控件，不记录聊天正文。
 */

export interface MaterialSendPayload {
  base64: string;
  mimeType: string;
  fileName: string;
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildSendMaterialImageInjection(payload: MaterialSendPayload): string {
  const b64 = jsString(payload.base64);
  const mime = jsString(payload.mimeType);
  const name = jsString(payload.fileName);
  return `(async function(){
    var B64=${b64};
    var MIME=${mime};
    var NAME=${name};
    function bytesFromB64(b64){
      var bin=atob(b64);
      var arr=new Uint8Array(bin.length);
      for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
      return arr;
    }
    function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
    function findFileInput(){
      var inputs=Array.from(document.querySelectorAll('input[type="file"]'));
      for(var i=0;i<inputs.length;i++){
        var el=inputs[i];
        var accept=(el.getAttribute('accept')||'').toLowerCase();
        if(accept.indexOf('image')>=0||accept.indexOf('*')>=0||accept==='') return el;
      }
      return inputs[0]||null;
    }
    function openAttachMenu(){
      var selectors=[
        '[data-testid="attach-menu-plus"]',
        'span[data-icon="attach-menu-plus"]',
        'span[data-icon="plus"]',
        '[data-icon="attach-menu-plus"]',
        'button[aria-label*="Attach" i]',
        'button[aria-label*="附件" i]'
      ];
      for(var i=0;i<selectors.length;i++){
        var hit=document.querySelector(selectors[i]);
        if(!hit) continue;
        var btn=hit.closest('button,[role="button"]')||hit;
        try{ btn.click(); return true; }catch(e){}
      }
      return false;
    }
    function openPhotosMenuItem(){
      var items=Array.from(document.querySelectorAll('[role="menuitem"],li,button,span'));
      for(var i=0;i<items.length;i++){
        var t=(items[i].textContent||'').trim();
        if(/photos|videos|照片|视频|图片/i.test(t)){
          try{ (items[i].closest('button,[role="menuitem"],li')||items[i]).click(); return true; }catch(e){}
        }
      }
      return false;
    }
    function attachFile(input,file){
      var dt=new DataTransfer();
      dt.items.add(file);
      input.files=dt.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    function findSendButton(){
      var selectors=[
        '[data-testid="send"]',
        'span[data-icon="send"]',
        'span[data-icon="wds-ic-send-filled"]',
        '[data-icon="send"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送"]'
      ];
      for(var i=0;i<selectors.length;i++){
        var hit=document.querySelector(selectors[i]);
        if(!hit) continue;
        var btn=hit.closest('button,[role="button"]')||hit;
        if(btn instanceof HTMLElement) return btn;
      }
      return null;
    }
    try{
      var input=findFileInput();
      if(!input){
        openAttachMenu();
        await sleep(250);
        openPhotosMenuItem();
        await sleep(250);
        input=findFileInput();
      }
      if(!input){
        openAttachMenu();
        await sleep(400);
        input=findFileInput();
      }
      if(!input) return { ok:false, reason:'file_input_not_found', no_chat_text_logged:true };
      var bytes=bytesFromB64(B64);
      var blob=new Blob([bytes],{type:MIME});
      var file=new File([blob],NAME,{type:MIME});
      attachFile(input,file);
      for(var attempt=0;attempt<25;attempt++){
        await sleep(200);
        var sendBtn=findSendButton();
        if(sendBtn){
          sendBtn.click();
          return { ok:true, sent:true, file_name:NAME, no_chat_text_logged:true };
        }
      }
      return { ok:true, attached:true, sent:false, reason:'send_button_timeout', file_name:NAME, no_chat_text_logged:true };
    }catch(err){
      return { ok:false, reason:'inject_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
