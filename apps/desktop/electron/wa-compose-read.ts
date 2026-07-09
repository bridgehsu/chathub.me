/** 读取 WhatsApp 输入框当前文本（供 TTS 等功能使用；不写入诊断日志）。 */
export function buildReadComposeTextInjection(): string {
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
    try{
      var el=getComposeEl();
      var text=el?(el.innerText||el.textContent||'').trim():'';
      return { ok:true, text:text, has_compose:!!el };
    }catch(err){
      return { ok:false, reason:'read_compose_failed', error:String(err) };
    }
  })()`;
}
