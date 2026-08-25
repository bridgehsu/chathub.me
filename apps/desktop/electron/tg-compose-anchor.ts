/**
 * 测量 Telegram 聊天输入栏矩形（相对 TG WebContentsView viewport），
 * 供译发确认浮层与输入框同宽对齐。
 */
import { TG_COMPOSE_SELS } from "./tg-adapter.js";

export function buildTgMeasureComposeAnchorInjection(): string {
  return `(function(){
    var sels=${JSON.stringify(TG_COMPOSE_SELS)};
    function getComposeEl(){
      for(var i=0;i<sels.length;i++){
        try{
          var el=document.querySelector(sels[i]);
          if(el) return el;
        }catch(e){}
      }
      return null;
    }
    function resolveBar(compose){
      try{
        var chatInput=compose.closest('.chat-input');
        if(chatInput) return chatInput;
        var wrap=compose.closest('.new-message-wrapper, .input-message-container, .chat-input-main');
        if(wrap) return wrap;
      }catch(e){}
      return compose;
    }
    try{
      var compose=getComposeEl();
      if(!compose) return { ok:false, error:'no_compose', platform:'telegram' };
      var bar=resolveBar(compose);
      var r=bar.getBoundingClientRect();
      if(!(r.width>24) || !(r.height>8)) return { ok:false, error:'tiny_compose', platform:'telegram' };
      return {
        ok:true,
        left:r.left,
        top:r.top,
        width:r.width,
        height:r.height,
        bottom:r.bottom,
        platform:'telegram'
      };
    }catch(err){
      return { ok:false, error:String(err), platform:'telegram' };
    }
  })()`;
}
