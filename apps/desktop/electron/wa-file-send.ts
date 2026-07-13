/**
 * WhatsApp Web 文档/文件发送（.docx / .pdf 等）：通过内部 Store API 上传并发送，
 * 避免 DOM file input 对文档类型不稳定的问题。
 */

export interface DocumentSendPayload {
  base64: string;
  mimeType: string;
  fileName: string;
}

export type VideoSendPayload = DocumentSendPayload;

function jsString(value: string): string {
  return JSON.stringify(value);
}

export function buildSendDocumentInjection(payload: DocumentSendPayload): string {
  const b64 = jsString(payload.base64);
  const mime = jsString(payload.mimeType);
  const name = jsString(payload.fileName);
  return `(async function(){
    var B64=${b64};
    var MIME=${mime};
    var NAME=${name};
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
    async function processDocumentMedia(file){
      var OpaqueData=window.require('WAWebMediaOpaqueData');
      var opaqueData=await OpaqueData.createFromData(file,MIME);
      var prepRawMedia=window.require('WAWebPrepRawMedia').prepRawMedia;
      var mediaPrep=prepRawMedia(opaqueData,{ asDocument:true });
      var mediaData=await mediaPrep.waitForPrep();
      var mediaObject=window.require('WAWebMediaStorage').getOrCreateMediaObject(mediaData.filehash);
      var mediaType=window.require('WAWebMmsMediaTypes').msgToMediaType({
        type:mediaData.type,
        isGif:mediaData.isGif,
        isNewsletter:false
      });
      if(!mediaData.filehash) throw new Error('media-fault: filehash undefined');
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
      mediaData.filename=NAME;
      mediaData.set({
        filename:NAME,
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
        var text=(nodes[i].textContent||'').trim();
        if(!text) continue;
        if(/fail|失败|couldn't send|could not send|无法发送|发送失败|error sending|didn't send/i.test(text)){
          return text.slice(0,120);
        }
      }
      return null;
    }
    async function sendDocumentToChat(chat, mediaData){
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
        body:'',
        filename:NAME,
        from:from,
        to:chat.id,
        local:true,
        self:'out',
        t:parseInt(String(new Date().getTime()/1000),10),
        isNewMsg:true,
        type:'document'
      },ephemeralFields,mediaJson);
      var sendPair=window.require('WAWebSendMsgChatAction').addAndSendMsgToChat(chat,message);
      var msg=await sendPair[0];
      await sendPair[1];
      await sleep(400);
      var toastErr=detectSendFailureToast();
      if(toastErr) return { sent:false, reason:'platform_send_failed', platform_error:toastErr, media_type:'document' };
      var ackResult=await waitForMessageAck(msg,15000);
      if(!ackResult.sent) return Object.assign({ media_type:'document' }, ackResult);
      return { sent:true, reason:'document_store_api', media_type:'document', ack:ackResult.ack };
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
      var mediaData=await processDocumentMedia(file);
      var sendResult=await sendDocumentToChat(chat,mediaData);
      if(!sendResult.sent){
        return Object.assign({ ok:false, file_name:NAME, no_chat_text_logged:true }, sendResult);
      }
      return Object.assign({ ok:true, file_name:NAME, no_chat_text_logged:true }, sendResult);
    }catch(err){
      return { ok:false, sent:false, reason:'document_send_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}

/** 视频素材：Store API 发送，避免 DOM 菜单误触「视频通话」。 */
export function buildSendVideoInjection(payload: VideoSendPayload): string {
  const b64 = jsString(payload.base64);
  const mime = jsString(payload.mimeType);
  const name = jsString(payload.fileName);
  return `(async function(){
    var B64=${b64};
    var MIME=${mime};
    var NAME=${name};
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
    async function processVideoMedia(file){
      var OpaqueData=window.require('WAWebMediaOpaqueData');
      var opaqueData=await OpaqueData.createFromData(file,MIME);
      var mediaPrep=window.require('WAWebPrepRawMedia').prepRawMedia(opaqueData,{});
      var mediaData=await mediaPrep.waitForPrep();
      var mediaObject=window.require('WAWebMediaStorage').getOrCreateMediaObject(mediaData.filehash);
      var mediaType=window.require('WAWebMmsMediaTypes').msgToMediaType({
        type:mediaData.type,
        isGif:mediaData.isGif,
        isNewsletter:false
      });
      if(!mediaData.filehash) throw new Error('media-fault: filehash undefined');
      if(!(mediaData.mediaBlob instanceof OpaqueData)){
        mediaData.mediaBlob=await OpaqueData.createFromData(mediaData.mediaBlob,mediaData.mediaBlob.type);
      }
      mediaData.renderableUrl=mediaData.mediaBlob.url();
      mediaObject.consolidate(mediaData.toJSON());
      mediaData.mediaBlob.autorelease();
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
        var text=(nodes[i].textContent||'').trim();
        if(!text) continue;
        if(/fail|失败|couldn't send|could not send|无法发送|发送失败|error sending|didn't send/i.test(text)){
          return text.slice(0,120);
        }
      }
      return null;
    }
    async function sendVideoToChat(chat, mediaData){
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
        body:'',
        from:from,
        to:chat.id,
        local:true,
        self:'out',
        t:parseInt(String(new Date().getTime()/1000),10),
        isNewMsg:true,
        type:'video'
      },ephemeralFields,mediaJson);
      var sendPair=window.require('WAWebSendMsgChatAction').addAndSendMsgToChat(chat,message);
      var msg=await sendPair[0];
      await sendPair[1];
      await sleep(400);
      var toastErr=detectSendFailureToast();
      if(toastErr) return { sent:false, reason:'platform_send_failed', platform_error:toastErr, media_type:'video' };
      var ackResult=await waitForMessageAck(msg,20000);
      if(!ackResult.sent) return Object.assign({ media_type:'video' }, ackResult);
      return { sent:true, reason:'video_store_api', media_type:'video', ack:ackResult.ack };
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
      var mediaData=await processVideoMedia(file);
      var sendResult=await sendVideoToChat(chat,mediaData);
      if(!sendResult.sent){
        return Object.assign({ ok:false, file_name:NAME, no_chat_text_logged:true }, sendResult);
      }
      return Object.assign({ ok:true, file_name:NAME, no_chat_text_logged:true }, sendResult);
    }catch(err){
      return { ok:false, sent:false, reason:'video_send_failed', error:String(err), no_chat_text_logged:true };
    }
  })()`;
}

export function resolveMaterialMimeType(fileName: string, mimeType: string): string {
  const normalized = (mimeType || "").trim().toLowerCase();
  if (normalized && normalized !== "application/octet-stream") return mimeType;
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : "";
  const map: Record<string, string> = {
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc": "application/msword",
    ".pdf": "application/pdf",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".ppt": "application/vnd.ms-powerpoint",
    ".zip": "application/zip",
    ".rar": "application/vnd.rar",
    ".7z": "application/x-7z-compressed",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo"
  };
  return map[ext] ?? mimeType ?? "application/octet-stream";
}

export function ensureMaterialFileName(fileName: string, mimeType: string): string {
  const trimmed = fileName.trim() || "file";
  if (trimmed.includes(".")) return trimmed;
  const mime = resolveMaterialMimeType(trimmed, mimeType).toLowerCase();
  if (mime.includes("wordprocessingml")) return `${trimmed}.docx`;
  if (mime === "application/msword") return `${trimmed}.doc`;
  if (mime === "application/pdf") return `${trimmed}.pdf`;
  if (mime.includes("spreadsheetml")) return `${trimmed}.xlsx`;
  if (mime.includes("presentationml")) return `${trimmed}.pptx`;
  if (mime.startsWith("video/")) return `${trimmed}.mp4`;
  return trimmed;
}
