/**
 * WhatsApp Web 素材图片发送：通过 file input 注入图片并点击发送。
 * 仅操作附件/发送控件，不记录聊天正文。
 */

export interface MaterialSendPayload {
  base64: string;
  mimeType: string;
  fileName: string;
  /** image | video | file | audio — 控制 WhatsApp 附件菜单与 file input 选择 */
  mediaKind?: "image" | "video" | "file" | "audio";
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildSendMaterialImageInjection(payload: MaterialSendPayload): string {
  return buildSendMediaInjection(payload);
}

/** WhatsApp Web 媒体发送：图片 / 音频 mp3 等，通过 file input 注入并点击发送。 */
export function buildSendMediaInjection(payload: MaterialSendPayload): string {
  const b64 = jsString(payload.base64);
  const mime = jsString(payload.mimeType);
  const name = jsString(payload.fileName);
  const isAudio = payload.mimeType.startsWith("audio/") || payload.mediaKind === "audio";
  const mediaKind = payload.mediaKind ?? (isAudio ? "audio" : "image");
  return `(async function(){
    var B64=${b64};
    var MIME=${mime};
    var NAME=${name};
    var IS_AUDIO=${isAudio ? "true" : "false"};
    var MEDIA_KIND=${jsString(mediaKind)};
    function bytesFromB64(b64){
      var bin=atob(b64);
      var arr=new Uint8Array(bin.length);
      for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
      return arr;
    }
    function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
    function findFileInput(kind){
      var inputs=Array.from(document.querySelectorAll('input[type="file"]'));
      for(var i=0;i<inputs.length;i++){
        var el=inputs[i];
        var accept=(el.getAttribute('accept')||'').toLowerCase();
        if(kind==='file' && (accept.indexOf('*')>=0||accept.indexOf('.')>=0||accept.indexOf('application')>=0)) return el;
        if(kind==='video' && (accept.indexOf('video')>=0||accept.indexOf('*')>=0)) return el;
        if(kind==='audio' && (accept.indexOf('audio')>=0||accept.indexOf('*')>=0)) return el;
        if(kind==='image' && (accept.indexOf('image')>=0||accept.indexOf('*')>=0||accept==='')) return el;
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
    function openAttachMenuItem(patterns){
      var items=Array.from(document.querySelectorAll('[role="menuitem"],li,button,span'));
      for(var i=0;i<items.length;i++){
        var t=(items[i].textContent||'').trim();
        for(var p=0;p<patterns.length;p++){
          if(patterns[p].test(t)){
            try{ (items[i].closest('button,[role="menuitem"],li')||items[i]).click(); return true; }catch(e){}
          }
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
    function isClickable(el){
      if(!el||!(el instanceof HTMLElement)) return false;
      if(el.hasAttribute('disabled')||el.getAttribute('aria-disabled')==='true') return false;
      var rect=el.getBoundingClientRect();
      return rect.width>0&&rect.height>0;
    }
    function clickIfReady(el){
      if(!isClickable(el)) return false;
      try{ el.click(); return true; }catch(e){ return false; }
    }
    function findSendButton(){
      var selectors=[
        '[data-testid="media-preview"] [data-testid="send"]',
        '[data-testid="media-preview"] span[data-icon="send"]',
        '[data-testid="media-preview"] span[data-icon="wds-ic-send-filled"]',
        '[data-testid="media-send"]',
        '[data-testid="send"]',
        'span[data-icon="send"]',
        'span[data-icon="wds-ic-send-filled"]',
        '[data-icon="send"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送" i]'
      ];
      var roots=[document];
      var previews=document.querySelectorAll('[data-testid="media-preview"], [data-animate-media-preview="true"], div[role="dialog"]');
      for(var pi=0;pi<previews.length;pi++) roots.unshift(previews[pi]);
      for(var ri=0;ri<roots.length;ri++){
        var root=roots[ri];
        for(var i=0;i<selectors.length;i++){
          var scoped=root.querySelector?root.querySelector(selectors[i]):null;
          if(!scoped) continue;
          var btn=scoped.closest('button,[role="button"]')||scoped;
          if(btn instanceof HTMLElement) return btn;
        }
      }
      return null;
    }
    function trySendLoop(maxAttempts, delayMs){
      return new Promise(function(resolve){
        var attempt=0;
        function tick(){
          var sendBtn=findSendButton();
          if(sendBtn&&clickIfReady(sendBtn)){
            resolve({ sent:true, reason:'send_clicked' });
            return;
          }
          attempt+=1;
          if(attempt>=maxAttempts){
            resolve({ sent:false, reason:'send_button_timeout' });
            return;
          }
          setTimeout(tick, delayMs);
        }
        tick();
      });
    }
    try{
      openAttachMenu();
      await sleep(250);
      if(IS_AUDIO || MEDIA_KIND==='file'){
        openAttachMenuItem([/document|文件|audio|音频|voice|语音/i]);
      }else{
        openAttachMenuItem([/photos|videos|照片|视频|图片/i]);
      }
      await sleep(250);
      var input=findFileInput(IS_AUDIO?'audio':MEDIA_KIND);
      if(!input){
        await sleep(200);
        input=findFileInput(IS_AUDIO?'audio':MEDIA_KIND)||findFileInput('image');
      }
      if(!input) return { ok:false, reason:'file_input_not_found', no_chat_text_logged:true };
      var bytes=bytesFromB64(B64);
      var blob=new Blob([bytes],{type:MIME});
      var file=new File([blob],NAME,{type:MIME});
      attachFile(input,file);
      await sleep(IS_AUDIO ? 500 : 250);
      var sendResult=await trySendLoop(IS_AUDIO ? 50 : 30, IS_AUDIO ? 250 : 200);
      if(sendResult.sent){
        return { ok:true, sent:true, file_name:NAME, media_type:IS_AUDIO?'audio':'image', no_chat_text_logged:true };
      }
      return { ok:true, attached:true, sent:false, reason:sendResult.reason, file_name:NAME, no_chat_text_logged:true };
    }catch(err){
      return { ok:false, reason:'inject_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
