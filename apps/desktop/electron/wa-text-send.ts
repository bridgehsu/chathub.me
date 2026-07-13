/** 将文字素材写入 WhatsApp 输入框并点击发送（不记录聊天正文到日志）。 */

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildSendTextInjection(text: string): string {
  const encoded = jsString(text);
  return `(async function(){
    var TEXT=${encoded};
    function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
    function getComposeEl(){
      var selectors=[
        '[data-testid="conversation-compose-box-input"]',
        'footer div[contenteditable="true"][data-lexical-editor="true"]',
        'div[contenteditable="true"][data-tab="10"]',
        'footer div[contenteditable="true"]',
        '#main footer div[contenteditable="true"]'
      ];
      for(var i=0;i<selectors.length;i++){
        var el=document.querySelector(selectors[i]);
        if(el) return el;
      }
      return null;
    }
    function readCompose(el){
      return (el.innerText||el.textContent||'').trim();
    }
    function insertText(el, value){
      try{ el.focus(); }catch(e){}
      var matches=function(){ return readCompose(el)===value; };
      try{
        document.execCommand('selectAll');
        document.execCommand('delete');
        document.execCommand('insertText', false, value);
        if(matches()) return true;
      }catch(e){}
      try{
        var sel=window.getSelection?window.getSelection():null;
        if(sel&&document.createRange){
          var range=document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('insertText', false, value);
          if(matches()) return true;
        }
      }catch(e){}
      try{
        el.textContent=value;
        el.dispatchEvent(new Event('input',{bubbles:true}));
        if(matches()) return true;
      }catch(e){}
      return false;
    }
    function findSendButton(){
      var selectors=[
        '[data-testid="send"]',
        'span[data-icon="send"]',
        'span[data-icon="wds-ic-send-filled"]',
        '[data-icon="send"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送" i]'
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
      var compose=getComposeEl();
      if(!compose) return { ok:false, reason:'compose_not_found', no_chat_text_logged:true };
      if(!insertText(compose, TEXT)) return { ok:false, reason:'compose_insert_failed', no_chat_text_logged:true };
      await sleep(150);
      var sendBtn=findSendButton();
      if(!sendBtn) return { ok:true, attached:true, sent:false, reason:'send_button_not_found', no_chat_text_logged:true };
      sendBtn.click();
      return { ok:true, sent:true, reason:'text_sent', no_chat_text_logged:true };
    }catch(err){
      return { ok:false, reason:'inject_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
