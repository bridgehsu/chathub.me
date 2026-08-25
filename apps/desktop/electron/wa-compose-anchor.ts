/**
 * 测量 WhatsApp 聊天输入栏矩形（相对 WA WebContentsView viewport），
 * 供译发确认浮层与输入框同宽对齐。
 */
export function buildWaMeasureComposeAnchorInjection(): string {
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
    function resolveBar(compose){
      try{
        var footer=compose.closest('footer');
        if(footer) return footer;
        var box=compose.closest('[data-testid="conversation-compose-box-input"]');
        if(box && box.parentElement) return box.parentElement;
      }catch(e){}
      return compose;
    }
    try{
      var compose=getComposeEl();
      if(!compose) return { ok:false, error:'no_compose', platform:'whatsapp' };
      var bar=resolveBar(compose);
      var r=bar.getBoundingClientRect();
      if(!(r.width>24) || !(r.height>8)) return { ok:false, error:'tiny_compose', platform:'whatsapp' };
      return {
        ok:true,
        left:r.left,
        top:r.top,
        width:r.width,
        height:r.height,
        bottom:r.bottom,
        platform:'whatsapp'
      };
    }catch(err){
      return { ok:false, error:String(err), platform:'whatsapp' };
    }
  })()`;
}
