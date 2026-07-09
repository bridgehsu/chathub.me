/**
 * WhatsApp Web 语音消息（PTT）发送：通过内部 Store API 发送 OGG/Opus，
 * 展示为按住录音同款波形气泡，而非 MP3 文档附件。
 */

export interface VoiceNoteSendPayload {
  base64: string;
  fileName?: string;
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildSendVoiceNoteInjection(payload: VoiceNoteSendPayload): string {
  const b64 = jsString(payload.base64);
  const name = jsString(payload.fileName || "voice.ogg");
  const mime = jsString("audio/ogg; codecs=opus");
  return `(async function(){
    var B64=${b64};
    var NAME=${name};
    var MIME=${mime};
    function bytesFromB64(b64){
      var bin=atob(b64);
      var arr=new Uint8Array(bin.length);
      for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
      return arr;
    }
    function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
    function canUseStore(){
      try{ return typeof window.require==='function'; }catch(e){ return false; }
    }
    async function generateWaveform(audioFile){
      try{
        var audioData=await audioFile.arrayBuffer();
        var audioContext=new (window.AudioContext||window.webkitAudioContext)();
        var audioBuffer=await audioContext.decodeAudioData(audioData);
        var rawData=audioBuffer.getChannelData(0);
        var samples=64;
        var blockSize=Math.max(1,Math.floor(rawData.length/samples));
        var filteredData=[];
        for(var i=0;i<samples;i++){
          var blockStart=blockSize*i;
          var sum=0;
          for(var j=0;j<blockSize;j++) sum+=Math.abs(rawData[blockStart+j]);
          filteredData.push(sum/blockSize);
        }
        var max=Math.max.apply(null,filteredData);
        if(!max) return undefined;
        var multiplier=Math.pow(max,-1);
        return new Uint8Array(filteredData.map(function(n){ return Math.floor(100*n*multiplier); }));
      }catch(e){ return undefined; }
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
    async function processVoiceMedia(file){
      var OpaqueData=window.require('WAWebMediaOpaqueData');
      var opaqueData=await OpaqueData.createFromData(file,MIME);
      var mediaPrep=window.require('WAWebPrepRawMedia').prepRawMedia(opaqueData,{ isPtt:true });
      var mediaData=await mediaPrep.waitForPrep();
      var mediaObject=window.require('WAWebMediaStorage').getOrCreateMediaObject(mediaData.filehash);
      var mediaType=window.require('WAWebMmsMediaTypes').msgToMediaType({
        type:mediaData.type,
        isGif:mediaData.isGif,
        isNewsletter:false
      });
      if(!mediaData.filehash) throw new Error('media-fault: filehash undefined');
      if(mediaData.type==='ptt'){
        var waveform=mediaObject.contentInfo&&mediaObject.contentInfo.waveform;
        mediaData.waveform=waveform||await generateWaveform(file);
      }
      if(!(mediaData.mediaBlob instanceof OpaqueData)){
        mediaData.mediaBlob=await OpaqueData.createFromData(mediaData.mediaBlob,mediaData.mediaBlob.type);
      }
      mediaData.renderableUrl=mediaData.mediaBlob.url();
      mediaObject.consolidate(mediaData.toJSON());
      mediaData.mediaBlob.autorelease();
      var shouldUseMediaCache=window.require('WAWebMediaDataUtils').shouldUseMediaCache(
        window.require('WAWebMmsMediaTypes').castToV4(mediaObject.type)
      );
      if(shouldUseMediaCache&&mediaData.mediaBlob instanceof OpaqueData){
        var formData=mediaData.mediaBlob.formData();
        window.require('WAWebMediaInMemoryBlobCache').InMemoryMediaBlobCache.put(mediaObject.filehash,formData);
      }
      var uploadMedia=window.require('WAWebMediaMmsV4Upload');
      var uploadedMedia=await uploadMedia.uploadMedia({
        mimetype:mediaData.mimetype,
        mediaObject:mediaObject,
        mediaType:mediaType
      });
      var mediaEntry=uploadedMedia.mediaEntry;
      if(!mediaEntry) throw new Error('upload failed: media entry was not created');
      mediaData.set({
        clientUrl:mediaEntry.mmsUrl,
        deprecatedMms3Url:mediaEntry.deprecatedMms3Url,
        directPath:mediaEntry.directPath,
        mediaKey:mediaEntry.mediaKey,
        mediaKeyTimestamp:mediaEntry.mediaKeyTimestamp,
        filehash:mediaObject.filehash,
        encFilehash:mediaEntry.encFilehash,
        uploadhash:mediaEntry.uploadHash,
        size:mediaObject.size,
        streamingSidecar:mediaEntry.sidecar,
        firstFrameSidecar:mediaEntry.firstFrameSidecar
      });
      return mediaData;
    }
    async function sendVoiceToChat(chat, mediaData){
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
      var mediaJson=mediaData.toJSON?mediaData.toJSON():mediaData;
      var message=Object.assign({
        id:newMsgKey,
        ack:0,
        body:mediaData.preview||'',
        from:from,
        to:chat.id,
        local:true,
        self:'out',
        t:parseInt(String(new Date().getTime()/1000),10),
        isNewMsg:true,
        type:'ptt'
      },ephemeralFields,mediaJson);
      var sendPair=window.require('WAWebSendMsgChatAction').addAndSendMsgToChat(chat,message);
      await sendPair[0];
      await sendPair[1];
      return { sent:true, reason:'ptt_store_api', media_type:'ptt' };
    }
    try{
      if(!canUseStore()){
        return { ok:false, sent:false, reason:'require_unavailable', no_chat_text_logged:true };
      }
      if(!document.querySelector('#main')){
        return { ok:false, sent:false, reason:'no_open_conversation', no_chat_text_logged:true };
      }
      var chat=await resolveActiveChat();
      if(!chat){
        return { ok:false, sent:false, reason:'active_chat_not_found', no_chat_text_logged:true };
      }
      var bytes=bytesFromB64(B64);
      var blob=new Blob([bytes],{ type:MIME });
      var file=new File([blob],NAME,{ type:MIME });
      var mediaData=await processVoiceMedia(file);
      var sendResult=await sendVoiceToChat(chat,mediaData);
      return Object.assign({ ok:true, file_name:NAME, no_chat_text_logged:true }, sendResult);
    }catch(err){
      return { ok:false, sent:false, reason:'ptt_send_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}
