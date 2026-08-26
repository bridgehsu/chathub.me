import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { listMaterialImages, resolveMaterialPath } from "../materials-store";
import { buildSendMaterialImageInjection, buildSendMediaInjection } from "../wa-material-send";
import { buildSendVoiceNoteInjection } from "../wa-voice-send";
import { buildTgSendMediaInjection } from "../tg-material-send";
import { buildTgSendTextInjection } from "../tg-text-send";
import { buildTgSendVoiceNoteInjection } from "../tg-voice-send";
import { buildSendDocumentInjection, buildSendVideoInjection, ensureMaterialFileName, resolveMaterialMimeType } from "../wa-file-send";
import { buildSendTextInjection } from "../wa-text-send";

describe("materials-store", () => {
  it("lists image files and blocks path traversal", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hx-materials-"));
    fs.writeFileSync(path.join(dir, "a.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(dir, "note.txt"), "skip");
    const items = listMaterialImages(dir);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("a.png");
    expect(resolveMaterialPath(dir, "../secret.png")).toBeNull();
    expect(resolveMaterialPath(dir, "a.png")).toBe(path.join(dir, "a.png"));
  });
});

describe("wa-material-send", () => {
  it("builds injection with escaped payload", () => {
    const code = buildSendMaterialImageInjection({
      base64: "aGVsbG8=",
      mimeType: "image/png",
      fileName: 'test "1".png'
    });
    expect(code).toContain("aGVsbG8=");
    expect(code).toContain("image/png");
    expect(code).toContain('test \\"1\\".png');
    expect(code).toContain("no_chat_text_logged");
  });

  it("builds audio injection with IS_AUDIO flag", () => {
    const code = buildSendMediaInjection({
      base64: "aGVsbG8=",
      mimeType: "audio/mpeg",
      fileName: "tts-output.mp3"
    });
    expect(code).toContain("IS_AUDIO=true");
    expect(code).toContain("audio/mpeg");
    expect(code).toContain("tts-output.mp3");
    expect(code).toContain("media-preview");
    expect(code).toContain("trySendLoop");
  });

  it("builds voice note injection with PTT store API", () => {
    const code = buildSendVoiceNoteInjection({
      base64: "aGVsbG8=",
      fileName: "voice.ogg"
    });
    expect(code).toContain("isPtt:true");
    expect(code).toContain("audio/ogg; codecs=opus");
    expect(code).toContain("WAWebSendMsgChatAction");
    expect(code).toContain("no_chat_text_logged");
  });

  it("builds TG media injection with managers sendFile first", () => {
    const code = buildTgSendMediaInjection({
      base64: "aGVsbG8=",
      mimeType: "image/png",
      fileName: "pic.png",
      mediaKind: "image"
    });
    expect(code).toContain("sendFile");
    expect(code).toContain("managers_sendfile");
    expect(code).toContain("aGVsbG8=");
    expect(code).toContain("pic.png");
    expect(code).toContain("hx-tg-outbound-confirm-dismiss");
    expect(code).toContain("popup-new-media");
  });

  it("builds TG text injection with managers sendText first", () => {
    const code = buildTgSendTextInjection("你好素材");
    expect(code).toContain("sendText");
    expect(code).toContain("managers_sendtext");
    expect(code).toContain("materialPassthroughUntil");
    expect(code).toContain("你好素材");
  });

  it("builds TG voice note injection with isVoiceMessage sendFile", () => {
    const code = buildTgSendVoiceNoteInjection({
      base64: "aGVsbG8=",
      fileName: "voice.ogg",
      durationSec: 3
    });
    expect(code).toContain("isVoiceMessage: true");
    expect(code).toContain("sendFile");
    expect(code).toContain("aGVsbG8=");
    expect(code).toContain("voice.ogg");
    expect(code).toContain("no_chat_text_logged");
  });

  it("builds document injection with store API", () => {
    const code = buildSendDocumentInjection({
      base64: "aGVsbG8=",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fileName: "report.docx"
    });
    expect(code).toContain("asDocument:true");
    expect(code).toContain("type:'document'");
    expect(code).toContain("waitForMessageAck");
    expect(code).toContain("detectSendFailureToast");
    expect(code).toContain("report.docx");
    expect(code).toContain("no_chat_text_logged");
  });

  it("builds video injection with store API", () => {
    const code = buildSendVideoInjection({
      base64: "aGVsbG8=",
      mimeType: "video/mp4",
      fileName: "clip.mp4"
    });
    expect(code).toContain("type:'video'");
    expect(code).toContain("video_store_api");
    expect(code).toContain("clip.mp4");
  });

  it("builds text injection with store API and compose fallback", () => {
    const code = buildSendTextInjection("hello world");
    expect(code).toContain("type:'chat'");
    expect(code).toContain("WAWebSendMsgChatAction");
    expect(code).toContain("text_store_api");
    expect(code).toContain("compose_insert_failed");
    expect(code).toContain("hello world");
    expect(code).toContain("no_chat_text_logged");
  });
});

describe("wa-file-send helpers", () => {
  it("resolves docx mime from extension", () => {
    expect(resolveMaterialMimeType("a.docx", "application/octet-stream")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(ensureMaterialFileName("report", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("report.docx");
  });
});
