/** 读取 WhatsApp 输入框当前文本（供 TTS 等功能使用；不写入诊断日志）。 */
export function buildReadComposeTextInjection(): string {
  return `(function(){
    function getEditDialogComposeEl(){
      try{
        var candidates=document.querySelectorAll('[role="dialog"],[data-animate-modal-popup="true"],[data-animate-modal-body="true"]');
        for(var i=0;i<candidates.length;i++){
          var d=candidates[i];
          var label=((d.getAttribute('aria-label')||'')+' '+(d.textContent||'')).slice(0,600);
          if(!/编辑消息|Edit message/i.test(label)) continue;
          var ce=d.querySelector('[contenteditable="true"]');
          if(ce) return ce;
        }
        var nodes=document.querySelectorAll('h1,h2,h3,header,span,div');
        for(var k=0;k<nodes.length;k++){
          var n=nodes[k];
          var t=(n.textContent||'').trim();
          if(t!=='编辑消息' && !/^Edit message$/i.test(t)) continue;
          var root=n.closest('[role="dialog"]')||n.parentElement;
          for(var up=0;up<8 && root;up++){
            var input=root.querySelector('[contenteditable="true"]');
            var confirm=root.querySelector('[data-icon="checkmark"],[data-icon="check"],[data-icon="wds-ic-checkmark"],button[aria-label*="Save" i],button[aria-label*="保存"]');
            if(input && confirm) return input;
            root=root.parentElement;
          }
        }
      }catch(e){}
      return null;
    }
    function getComposeEl(){
      var editEl=getEditDialogComposeEl();
      if(editEl) return editEl;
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
    try{
      var el=getComposeEl();
      var text=el?(el.innerText||el.textContent||'').trim():'';
      return { ok:true, text:text, has_compose:!!el };
    }catch(err){
      return { ok:false, reason:'read_compose_failed', error:String(err) };
    }
  })()`;
}
