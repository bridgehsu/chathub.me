/** 将文字素材发送到 WhatsApp（优先 Store API，DOM 输入框兜底）。 */

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildSendTextInjection(text: string): string {
  const encoded = jsString(text);
  return `(async function(){
    var TEXT=${encoded};
    function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
    function canUseStore(){
      try{ return typeof window.require==='function'; }catch(e){ return false; }
    }
    async function resolveActiveChat(){
      var Chat=window.require('WAWebCollections').Chat;
      if(typeof Chat.getActive==='function'){
        var active=Chat.getActive();
        if(active) return active;
      }
      var models=typeof Chat.getModels==='function'?Chat.getModels():(Chat.models||[]);
      for(var i=models.length-1;i>=0;i--){
        var m=models[i];
        if(m&&(m.active===true||m.__x_active===true)) return m;
      }
      try{
        var cmd=window.require('WAWebCmd');
        if(cmd&&cmd.Cmd){
          if(cmd.Cmd.chat) return cmd.Cmd.chat;
          if(cmd.Cmd.currentChat) return cmd.Cmd.currentChat;
        }
      }catch(e){}
      var msgEl=document.querySelector('#main [data-id]');
      if(msgEl){
        var did=msgEl.getAttribute('data-id')||'';
        var idx=did.lastIndexOf('_');
        if(idx>0){
          var remote=did.slice(0,idx);
          var wid=window.require('WAWebWidFactory').createWid(remote);
          var chat=Chat.get(wid);
          if(chat) return chat;
        }
      }
      return null;
    }
    async function waitForMessageAck(msg, timeoutMs){
      if(!msg) return { sent:false, reason:'message_missing' };
      var start=Date.now();
      while(Date.now()-start<timeoutMs){
        var ack=typeof msg.ack==='number'?msg.ack:(typeof msg.__x_ack==='number'?msg.__x_ack:0);
        if(ack>=1) return { sent:true, ack:ack, reason:'message_ack_ok' };
        if(ack<0||msg.sendFail||msg.type==='error'){
          return { sent:false, ack:ack, reason:'message_ack_failed' };
        }
        await sleep(250);
      }
      var finalAck=typeof msg.ack==='number'?msg.ack:(typeof msg.__x_ack==='number'?msg.__x_ack:0);
      return { sent:finalAck>=1, ack:finalAck, reason:finalAck>=1?'message_ack_ok':'message_ack_timeout' };
    }
    function detectSendFailureToast(){
      var nodes=Array.from(document.querySelectorAll('[data-testid="toast"], [role="alert"], div[data-animate-status-v2="true"]'));
      for(var i=0;i<nodes.length;i++){
        var toastText=(nodes[i].textContent||'').trim();
        if(!toastText) continue;
        if(/fail|失败|couldn't send|could not send|无法发送|发送失败|error sending|didn't send/i.test(toastText)){
          return toastText.slice(0,120);
        }
      }
      return null;
    }
    async function sendTextViaStore(chat, body){
      var me=window.require('WAWebUserPrefsMeUser');
      var lidUser=me.getMaybeMeLidUser();
      var meUser=me.getMaybeMePnUser();
      var newId=await window.require('WAWebMsgKey').newId();
      var from=chat.id.isLid&&chat.id.isLid()?lidUser:meUser;
      var participant;
      if(typeof chat.id.isGroup==='function'&&chat.id.isGroup()){
        from=(chat.groupMetadata&&chat.groupMetadata.isLidAddressingMode)?lidUser:meUser;
        participant=window.require('WAWebWidFactory').asUserWidOrThrow(from);
      }
      var newMsgKey=new (window.require('WAWebMsgKey'))({
        from:from,
        to:chat.id,
        id:newId,
        participant:participant,
        selfDir:'out'
      });
      var ephemeralFields=window.require('WAWebGetEphemeralFieldsMsgActionsUtils').getEphemeralFields(chat);
      var message=Object.assign({
        id:newMsgKey,
        ack:0,
        body:body,
        from:from,
        to:chat.id,
        local:true,
        self:'out',
        t:parseInt(String(new Date().getTime()/1000),10),
        isNewMsg:true,
        type:'chat'
      },ephemeralFields);
      var sendPair=window.require('WAWebSendMsgChatAction').addAndSendMsgToChat(chat,message);
      var msg=await sendPair[0];
      await sendPair[1];
      await sleep(400);
      var toastErr=detectSendFailureToast();
      if(toastErr) return { sent:false, reason:'platform_send_failed', platform_error:toastErr, media_type:'text' };
      var ackResult=await waitForMessageAck(msg,15000);
      if(!ackResult.sent) return Object.assign({ media_type:'text' }, ackResult);
      return { sent:true, reason:'text_store_api', media_type:'text', ack:ackResult.ack };
    }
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
    function composeLooksLexical(el){
      try{
        return (el.hasAttribute&&el.hasAttribute('data-lexical-editor'))||!!(el.closest&&el.closest('[data-lexical-editor]'));
      }catch(e){ return false; }
    }
    function composeMatchesText(el, value){
      var current=readCompose(el);
      if(current===value) return true;
      if(!value) return false;
      if(current.indexOf(value)>=0) return true;
      if(value.indexOf(current)>=0&&current.length>0) return true;
      return false;
    }
    function insertTextIntoCompose(el, value){
      if(composeMatchesText(el, value)) return true;
      var isLexical=composeLooksLexical(el);
      var textLen=function(){ return readCompose(el).length; };
      try{ el.focus(); }catch(e){}
      try{
        for(var i=0;i<10&&textLen()>0;i++){
          var before=textLen();
          document.execCommand('selectAll');
          document.execCommand('delete');
          if(textLen()>=before) break;
        }
        document.execCommand('insertText', false, value);
        if(composeMatchesText(el, value)) return true;
      }catch(e){}
      try{
        var sel=window.getSelection?window.getSelection():null;
        if(sel&&document.createRange){
          var range=document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('insertText', false, value);
          if(composeMatchesText(el, value)) return true;
        }
      }catch(e){}
      if(!isLexical){
        try{
          el.textContent=value;
          el.dispatchEvent(new Event('input',{bubbles:true}));
          if(composeMatchesText(el, value)) return true;
        }catch(e){}
      }
      return composeMatchesText(el, value);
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
    async function sendTextViaCompose(body){
      var compose=getComposeEl();
      if(!compose) return { ok:false, sent:false, reason:'compose_not_found', no_chat_text_logged:true };
      if(!insertTextIntoCompose(compose, body)){
        return { ok:false, sent:false, reason:'compose_insert_failed', no_chat_text_logged:true };
      }
      await sleep(200);
      var sendBtn=findSendButton();
      if(!sendBtn) return { ok:true, attached:true, sent:false, reason:'send_button_not_found', no_chat_text_logged:true };
      sendBtn.click();
      await sleep(600);
      var toastErr=detectSendFailureToast();
      if(toastErr) return { ok:false, sent:false, reason:'platform_send_failed', platform_error:toastErr, no_chat_text_logged:true };
      return { ok:true, sent:true, reason:'text_compose_click', no_chat_text_logged:true };
    }
    try{
      if(!document.querySelector('#main')){
        return { ok:false, sent:false, reason:'no_open_conversation', no_chat_text_logged:true };
      }
      var body=String(TEXT||'').trim();
      if(!body) return { ok:false, sent:false, reason:'empty_text', no_chat_text_logged:true };
      if(canUseStore()){
        try{
          var chat=await resolveActiveChat();
          if(chat){
            var storeResult=await sendTextViaStore(chat, body);
            if(storeResult.sent){
              // Store 直发不碰输入框；Lexical 下禁止 textContent 直写（会回滚）
              try{
                var composeEl=getComposeEl();
                if(composeEl){
                  try{ composeEl.focus(); }catch(e){}
                  var isLexical=composeLooksLexical(composeEl);
                  try{
                    for(var ci=0;ci<16;ci++){
                      var clen=((composeEl.innerText||composeEl.textContent||'')+'').trim().length;
                      if(!clen) break;
                      var before=clen;
                      document.execCommand('selectAll');
                      document.execCommand('delete');
                      var after=((composeEl.innerText||composeEl.textContent||'')+'').trim().length;
                      if(after>=before) break;
                    }
                  }catch(e){}
                  if(!isLexical){
                    try{
                      composeEl.textContent='';
                      composeEl.dispatchEvent(new Event('input',{bubbles:true}));
                    }catch(e){}
                  }
                }
              }catch(e){}
              return Object.assign({ ok:true, no_chat_text_logged:true }, storeResult);
            }
          }
        }catch(e){}
      }
      return await sendTextViaCompose(body);
    }catch(err){
      return { ok:false, sent:false, reason:'inject_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
