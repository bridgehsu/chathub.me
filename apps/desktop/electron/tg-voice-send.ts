/**
 * Telegram Web K 语音消息发送：经 tweb appMessagesManager.sendFile(isVoiceMessage)，
 * 展示为可即时播放的波形气泡（与手动录音同款），而非音频文件附件。
 */
export interface TgVoiceNoteSendPayload {
  base64: string;
  fileName?: string;
  /** 秒；主进程可预估，注入侧仍会尝试 decode 校正 */
  durationSec?: number;
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildTgSendVoiceNoteInjection(payload: TgVoiceNoteSendPayload): string {
  const b64 = jsString(payload.base64);
  const name = jsString(payload.fileName || "voice.ogg");
  const mime = jsString("audio/ogg");
  const durationHint =
    typeof payload.durationSec === "number" && Number.isFinite(payload.durationSec)
      ? Math.max(1, Math.round(payload.durationSec))
      : 0;
  return `(async function(){
    var B64=${b64};
    var NAME=${name};
    var MIME=${mime};
    var DURATION_HINT=${durationHint};
    function bytesFromB64(b64){
      var bin=atob(b64);
      var arr=new Uint8Array(bin.length);
      for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
      return arr;
    }
    function resolvePeerId(){
      try {
        var im=window.appImManager;
        if(im && im.chat && im.chat.peerId!=null) return im.chat.peerId;
      } catch(e){}
      try {
        var chats=window.appImManager && window.appImManager.chats;
        if(chats && chats.length){
          for(var i=chats.length-1;i>=0;i--){
            if(chats[i] && chats[i].peerId!=null) return chats[i].peerId;
          }
        }
      } catch(e){}
      var chat=document.querySelector(".chat.active")
        || document.querySelector("#column-center .chat")
        || document.querySelector(".chat");
      var raw=chat && (chat.getAttribute("data-peer-id")||chat.getAttribute("data-chat-id"));
      if(!raw){
        var hdr=document.querySelector(".sidebar-header");
        raw=hdr && hdr.getAttribute("data-peer-id");
      }
      if(!raw) return null;
      var n=Number(raw);
      return Number.isFinite(n) ? n : raw;
    }
    function resolveSendingParams(peerId){
      try {
        var im=window.appImManager;
        if(im && im.chat && typeof im.chat.getMessageSendingParams==="function"){
          return im.chat.getMessageSendingParams();
        }
      } catch(e){}
      return { peerId: peerId, clearDraft: true };
    }
    function resolveMessagesManager(){
      var w=window;
      var managers=(w.rootScope && w.rootScope.managers) || w.Managers || null;
      var fromManagers=managers && managers.appMessagesManager;
      if(fromManagers) return fromManagers;
      try {
        var im=w.appImManager;
        if(im && im.managers && im.managers.appMessagesManager) return im.managers.appMessagesManager;
        if(im && im.chat && im.chat.managers && im.chat.managers.appMessagesManager){
          return im.chat.managers.appMessagesManager;
        }
      } catch(e){}
      return w.appMessagesManager || null;
    }
    async function probeAudio(file){
      var fallbackDur=DURATION_HINT || Math.max(1, Math.round(file.size*8/16000));
      try{
        var ab=await file.arrayBuffer();
        var Ctx=window.AudioContext||window.webkitAudioContext;
        if(!Ctx) return { duration: fallbackDur, waveform: undefined };
        var ctx=new Ctx();
        var buf=await ctx.decodeAudioData(ab.slice(0));
        var duration=Math.max(1, Math.round(buf.duration||fallbackDur));
        var raw=buf.getChannelData(0);
        var samples=100;
        var block=Math.max(1, Math.floor(raw.length/samples));
        var peaks=[];
        for(var i=0;i<samples;i++){
          var peak=0;
          var start=i*block;
          for(var j=0;j<block && start+j<raw.length;j++){
            var s=Math.abs(raw[start+j])*32767;
            if(s>peak) peak=s;
          }
          peaks.push(peak);
        }
        var sum=0;
        for(var k=0;k<peaks.length;k++) sum+=peaks[k];
        var normPeak=Math.max(2500, sum*1.8/peaks.length);
        var out=new Uint8Array(63);
        for(var p=0;p<samples;p++){
          var clamped=peaks[p]<normPeak?peaks[p]:normPeak;
          var v=Math.min(31, (clamped*31/normPeak)|0);
          var bitOffset=p*5;
          var byteIndex=bitOffset>>3;
          var bitShift=bitOffset&7;
          out[byteIndex]|=(v<<bitShift)&0xFF;
          if(bitShift>3 && byteIndex+1<out.length) out[byteIndex+1]|=(v>>(8-bitShift))&0xFF;
        }
        try{ await ctx.close(); }catch(e){}
        return { duration: duration, waveform: out };
      }catch(e){
        return { duration: fallbackDur, waveform: undefined };
      }
    }
    try{
      var peerId=resolvePeerId();
      if(peerId==null || peerId===""){
        return { ok:false, sent:false, reason:"no_open_conversation", no_chat_text_logged:true };
      }
      var appMessages=resolveMessagesManager();
      if(!appMessages || typeof appMessages.sendFile!=="function"){
        return { ok:false, sent:false, reason:"managers_unavailable", no_chat_text_logged:true };
      }
      var bytes=bytesFromB64(B64);
      var blob=new Blob([bytes],{ type:MIME });
      var file=new File([blob],NAME,{ type:MIME });
      var meta=await probeAudio(file);
      var objectURL=URL.createObjectURL(blob);
      var sendingParams=resolveSendingParams(peerId);
      if(sendingParams.peerId==null) sendingParams.peerId=peerId;
      var args=Object.assign({}, sendingParams, {
        file: file,
        isVoiceMessage: true,
        isMedia: true,
        duration: meta.duration,
        waveform: meta.waveform,
        objectURL: objectURL,
        clearDraft: true
      });
      var ret=appMessages.sendFile(args);
      if(ret && typeof ret.then==="function") await ret;
      return {
        ok:true,
        sent:true,
        reason:"voice_sendfile",
        send_mode:"voice_note",
        duration: meta.duration,
        no_chat_text_logged:true
      };
    }catch(err){
      return {
        ok:false,
        sent:false,
        reason:"voice_send_failed",
        error:String(err&&err.message?err.message:err),
        no_chat_text_logged:true
      };
    }
  })()`;
}
