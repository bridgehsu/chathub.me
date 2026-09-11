/**
 * 清空 WhatsApp 输入框（TTS / AI 低风险放行后）。
 * Lexical 会回滚直接改 textContent，必须走 selectAll + delete（与 Send Guard 同策略），并重试。
 * 不记录聊天正文。
 */

export function buildClearComposeTextInjection(): string {
  return `(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    function getComposeEl(){
      var selectors=[
        '[data-testid="conversation-compose-box-input"]',
        'footer div[contenteditable="true"][data-lexical-editor="true"]',
        'div[contenteditable="true"][data-lexical-editor="true"]',
        'div[contenteditable="true"][data-tab="10"]',
        'footer div[contenteditable="true"]',
        '#main footer div[contenteditable="true"]'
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
    function composeLooksLexical(el){
      try{
        return (el.hasAttribute&&el.hasAttribute('data-lexical-editor'))||!!(el.closest&&el.closest('[data-lexical-editor]'));
      }catch(e){ return false; }
    }
    function textLen(el){
      return ((el.innerText||el.textContent||'')+'').replace(/\\u200b/g,'').trim().length;
    }
    function tryClearStoreDraft(){
      try{
        if(typeof window.require!=='function') return false;
        var Chat=window.require('WAWebCollections').Chat;
        var chat=null;
        if(typeof Chat.getActive==='function') chat=Chat.getActive();
        if(!chat) return false;
        try{
          if(typeof chat.setComposeContents==='function'){
            chat.setComposeContents({ text:'', timestamp:Date.now() });
          }
        }catch(e){}
        try{ if('composeText' in chat) chat.composeText=''; }catch(e){}
        try{
          var actions=window.require('WAWebComposeBoxActions');
          if(actions){
            if(typeof actions.setTextContent==='function') actions.setTextContent('');
            if(typeof actions.clear==='function') actions.clear();
            if(typeof actions.reset==='function') actions.reset();
          }
        }catch(e){}
        return true;
      }catch(e){ return false; }
    }
    function clearOnce(el){
      if(!el) return false;
      var isLexical=composeLooksLexical(el);
      try{ el.focus(); }catch(e){}
      try{
        for(var i=0;i<16 && textLen(el)>0;i++){
          var before=textLen(el);
          document.execCommand('selectAll');
          document.execCommand('delete');
          if(textLen(el)>=before){
            try{
              document.execCommand('selectAll');
              document.execCommand('forwardDelete');
            }catch(e2){}
            if(textLen(el)>=before) break;
          }
        }
      }catch(e){}
      if(textLen(el)===0) return true;
      try{
        var sel=window.getSelection?window.getSelection():null;
        if(sel&&document.createRange){
          var range=document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('delete');
        }
      }catch(e){}
      if(textLen(el)===0) return true;
      try{
        el.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'deleteContentBackward',data:null}));
        el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward',data:null}));
      }catch(e){}
      if(textLen(el)===0) return true;
      // Lexical 禁止 DOM 直写（会回滚）；仅非 Lexical 兜底
      if(!isLexical){
        try{
          el.textContent='';
          try{
            el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward',data:null}));
          }catch(e2){
            el.dispatchEvent(new Event('input',{bubbles:true}));
          }
        }catch(e){}
      }
      return textLen(el)===0;
    }
    try{
      var el=getComposeEl();
      if(!el) return { ok:true, cleared:false, reason:'no_compose', remaining_len:0, no_chat_text_logged:true };
      tryClearStoreDraft();
      var cleared=false;
      for(var round=0; round<5; round++){
        cleared=clearOnce(el);
        if(cleared) break;
        await sleep(60 + round*40);
        el=getComposeEl()||el;
      }
      tryClearStoreDraft();
      // 再扫一轮：Store 清草稿后 Lexical 偶发回填
      if(!cleared){
        await sleep(80);
        el=getComposeEl()||el;
        cleared=clearOnce(el);
      }
      return {
        ok:true,
        cleared:cleared,
        remaining_len:textLen(el),
        lexical:composeLooksLexical(el),
        no_chat_text_logged:true
      };
    }catch(err){
      return { ok:false, reason:'clear_compose_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
