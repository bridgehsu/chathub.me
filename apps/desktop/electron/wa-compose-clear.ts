/** 清空 WhatsApp 输入框（TTS 生成前/后，避免草稿文字被当作文本消息发出）。不记录聊天正文。 */
export function buildClearComposeTextInjection(): string {
  return `(function(){
    function getComposeEl(){
      var selectors=[
        'div[contenteditable="true"][data-tab="10"]',
        'footer div[contenteditable="true"]',
        '#main footer div[contenteditable="true"]',
        '[data-testid="conversation-compose-box-input"]'
      ];
      for(var i=0;i<selectors.length;i++){
        var el=document.querySelector(selectors[i]);
        if(el) return el;
      }
      var all=document.querySelectorAll('div[contenteditable="true"]');
      for(var j=all.length-1;j>=0;j--){
        var node=all[j];
        if(node.closest('footer')||node.closest('[data-testid="conversation-compose-box-input"]')) return node;
      }
      return null;
    }
    function textLen(el){
      return ((el.innerText||el.textContent||'')+'').trim().length;
    }
    function clearCompose(el){
      if(!el) return false;
      try{ el.focus(); }catch(e){}
      try{
        for(var i=0;i<12 && textLen(el)>0;i++){
          var before=textLen(el);
          document.execCommand('selectAll');
          document.execCommand('delete');
          if(textLen(el)>=before) break;
        }
      }catch(e){}
      if(textLen(el)===0) return true;
      try{
        var sel=window.getSelection?window.getSelection():null;
        if(sel && document.createRange){
          var range=document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('delete');
        }
      }catch(e){}
      if(textLen(el)===0) return true;
      try{
        el.textContent='';
        try{
          el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward',data:null}));
        }catch(e2){
          el.dispatchEvent(new Event('input',{bubbles:true}));
        }
      }catch(e){}
      return textLen(el)===0;
    }
    try{
      var el=getComposeEl();
      if(!el) return { ok:true, cleared:false, reason:'no_compose', no_chat_text_logged:true };
      var cleared=clearCompose(el);
      return { ok:true, cleared:cleared, no_chat_text_logged:true };
    }catch(err){
      return { ok:false, reason:'clear_compose_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
