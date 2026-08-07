import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("tg-archive-trace injection", () => {
  const src = readFileSync(join(__dirname, "../tg-archive-trace.ts"), "utf8");

  it("uses v18 injection that does not invent tg:active chat ids", () => {
    expect(src).toContain("tg-archive-v18");
    expect(src).not.toContain("tg-archive-v17");
    expect(src).not.toContain('chatId = "tg:active"');
    expect(src).toContain("禁止 tg:active");
    expect(src).toContain("findBubbles");
    expect(src).toContain("appImManager?.chat?.peerId");
  });

  it("classifies TG groups by negative peer id, not .chat className", () => {
    expect(src).toContain('return peer.startsWith("-")');
    expect(src).not.toContain("/chat|channel|megagroup/i");
    expect(src).toContain("勿用 /chat/ 匹配 class");
  });

  it("scans all bubble selectors without early break on wrong root", () => {
    expect(src).toContain("全页并集");
    expect(src).toContain("document.querySelectorAll(sel).forEach");
  });

  it("avoids same-second soft-dedupe by omitting fake timestamps", () => {
    expect(src).toContain("bubbleTimestamp");
    expect(src).toContain("timestamp: ts || undefined");
    expect(src).toContain("...(sentAt ? { sent_at: sentAt } : {})");
  });

  it("drain forces scanNow and returns scan diagnostics", () => {
    expect(src).toContain("last_scan_bubble_count");
    expect(src).toContain("events: batch");
    expect(src).toContain('typeof state.scanNow === "function"');
  });

  it("hot-upgrades older page injections that are not v18", () => {
    expect(src).toContain('ver !== "tg-archive-v18"');
    expect(src).toContain("window.__hxTgArchiveTrace = null");
  });

  it("resolves TG group member count via managers Promise and getParticipants({id})", () => {
    expect(src).toContain("chatLookupIds");
    expect(src).toContain("rootScope.managers");
    expect(src).toContain("getChatFull");
    expect(src).toContain("getParticipants({ id: storeChatId");
    expect(src).toContain("memberCountFromDom");
    expect(src).toContain("pFlags?.creator === true");
    expect(src).toContain("isParticipantOwner");
    expect(src).not.toContain("const ownerId = chat.creator || chat.admin_rights?.creator");
  });

  it("resolves peer nickname from DOM and appUsersManager/appChatsManager", () => {
    expect(src).toContain("fromManagers");
    expect(src).toContain("appUsersManager?.getUser");
    expect(src).toContain("appChatsManager?.getChat");
    expect(src).toContain("chat-info-container .peer-title");
  });

  it("extracts and uploads image/video/file/voice/sticker media via archive queue", () => {
    expect(src).toContain("extractMediaFromBubble");
    expect(src).toContain("scheduleMediaExtract");
    expect(src).toContain("mediaById");
    expect(src).toContain("outboundMedia");
    expect(src).toContain('archiveMediaUploadQueue.configure');
    expect(src).toContain('"tg"');
    expect(src).toContain("platform: \"telegram\"");
    expect(src).toContain('return "sticker"');
  });

  it("ingests pending-disk placeholder before upload completes", () => {
    expect(src).toContain("__pending_disk__");
    expect(src).toContain("buildPendingDiskBody");
    expect(src).toContain("documentFilename");
  });

  it("does not archive video poster as a separate image", () => {
    expect(src).toContain("looksLikeVideoBubble");
    expect(src).toContain("视频封面 img 不得落成 image");
    expect(src).toContain("仅有封面缩略图时不要当成品上传");
    expect(src).toContain("canUpgradeMediaType");
    expect(src).toContain('prevType === "image" && type === "video"');
  });

  it("keeps stable bubble mid and migrates softMid to real mid", () => {
    expect(src).toContain("resolveBubbleMid");
    expect(src).toContain("bubbleKeys: new WeakMap()");
    expect(src).toContain("previousId");
    expect(src).toContain("migrateFingerprint");
    expect(src).toContain("勿把 type/body/offsetTop 放进指纹");
  });

  it("clicks document download and keeps retrying file bytes", () => {
    expect(src).toContain("触发 TG 文档下载");
    expect(src).toContain(".document-download");
    expect(src).toContain("勿用 [file] 覆盖服务端 pending");
    expect(src).toContain("[0, 150, 300, 500, 800, 1200, 1600, 2200, 3000, 4000]");
  });

  it("classifies documents before image thumbs and skips large page file seeds", () => {
    expect(src).toContain("文档必须先于 image");
    expect(src).toContain("大文件勿注入页面");
    expect(src).toContain("peekPendingOutbound");
    expect(src).toContain("解开 __pending_upload__ 死锁");
  });

  it("archives outbound files at send time via MinIO, not DOM bytes", () => {
    expect(src).toContain("archiveOutboundFileAtSendTime");
    expect(src).toContain("recentSendFiles");
    expect(src).toContain("claimRecentSendFile");
    expect(src).toContain("attachUrlToPendingOutboundFiles");
    expect(src).toContain("readActiveChatContext");
    expect(src).toContain("tg:file:");
    expect(src).toContain("ensureFilePreUpload");
    expect(src).toContain("attachDownloadCapture");
    expect(src).toContain("will-download");
    expect(src).toContain("无 blob");
    expect(src).toContain("ingestCapturedDownload");
    expect(src).toContain("finishOutboundFileArchive");
    expect(src).toContain("主进程字节直传 MinIO");
  });

  it("captures native Document file picker and uploads picked PDF at send time", () => {
    expect(src).toContain("pickedFiles");
    expect(src).toContain("ingestPickedFile");
    expect(src).toContain("forceNextAttachType");
    expect(src).toContain("consumePickedOutboundFiles");
    expect(src).toContain("showOpenFilePicker");
    expect(src).toContain("拦截原生");
    expect(src).toContain("__hxTgPickHook");
    expect(src).toContain("FileReader");
    expect(src).toContain("Blob.prototype");
    expect(src).toContain("captureByPickKey");
    expect(src).toContain("2 秒内视为同一捕获");
    expect(src).toContain("tg:file:${captureId}");
  });

  it("matches UUID-prefixed names but rejects cross-file fallback binding", () => {
    expect(src).toContain("normalizeArchiveFileName");
    expect(src).toContain("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-");
    expect(src).toContain("旧 PDF 会吃到后续 TXT");
    expect(src).toContain("if (t === \"file\" && !filename) return null");
    expect(src).not.toContain("findPreUploaded(undefined)");
    expect(src).not.toContain("同会话 30s 内仅一条出站文件则认领");
  });

  it("keeps one backend fingerprint across send-time, softMid and real mid", () => {
    expect(src).toContain("fileArchiveFingerprintByMessage");
    expect(src).toContain("不得再以 tg:{mid} POST 第二条");
    expect(src).toContain("bindOutboundFileUrlToBubble");
    expect(src).toContain("绝不先写「正在落盘」占位行");
  });

  it("requeues media when still missing bytes after reactions", () => {
    expect(src).toContain("媒体长时间无字节");
    expect(src).toContain("miss === 3 || miss === 8 || miss === 15");
    expect(src).toContain("丢掉封面字节");
  });
});
