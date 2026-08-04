/**
 * Telegram Web（web.telegram.org/k/ / tweb）气泡适配器。
 * 选择器对齐 tweb：`.bubble[data-mid]`、`.message` / `.text-content`、`.is-out`。
 */

export const TG_ADAPTER_VERSION = "tg-adapter-1.3.6";

/** 会话消息列表根 */
export const TG_CONV_ROOT_SELS = [
  "#column-center .bubbles .bubbles-inner",
  "#column-center .bubbles-inner",
  ".bubbles .bubbles-inner",
  ".bubbles-inner",
  "#column-center .bubbles",
  ".chat.tabs-tab.active .bubbles",
  ".chat.active .bubbles",
  ".chat .bubbles",
  ".bubbles",
  "#column-center"
];

/** 单条气泡（排除 service） */
export const TG_MSG_SELS = [
  "#column-center .bubbles-group .bubble[data-mid]",
  "#column-center .bubble[data-mid]",
  ".bubbles-group .bubble[data-mid]",
  ".bubble[data-mid]",
  ".bubbles .bubble[data-mid]",
  ".bubble:not(.service-msg):not(.service)",
  "[data-mid].bubble"
];

/** 正文容器（tweb 常见结构） */
export const TG_TEXT_SELS = [
  ".bubble-content .message .spoilers-container",
  ".bubble-content .message .text-content",
  ".bubble-content .message",
  ".message .text-content",
  ".message .spoilers-container",
  ".text-content",
  ".translatable-message",
  ".bubble-content .message .translatable-message"
];

/** 输入框（K 版） */
export const TG_COMPOSE_SELS = [
  "#column-center #editable-message-text",
  "#editable-message-text",
  ".input-message-input[contenteditable='true']",
  ".input-message-input",
  ".input-message-container [contenteditable='true']",
  ".chat-input [contenteditable='true']",
  "div[contenteditable='true'].input-message-input"
];

/** 发送按钮（勿含 mic/record） */
export const TG_SEND_SELS = [
  "button.btn-send.is-visible",
  "button.btn-circle.btn-send",
  ".btn-send-container button.btn-send",
  "button.btn-send",
  ".btn-send"
];

/** 附件按钮（勿点 mic） */
export const TG_ATTACH_SELS = [
  "button.attach-file",
  "button.btn-menu-toggle.attach-file",
  ".chat-input button.attach-file",
  ".chat-input .btn-menu-toggle.attach-file",
  "button[aria-label*='Attach' i]",
  "button[aria-label*='附件' i]",
  "button[title*='Attach' i]",
  "button[title*='附件' i]"
];

/** 注入到 TG 页面时需一并序列化（toString） */
export function firstHit(root: ParentNode, sels: string[]): Element | null {
  for (const s of sels) {
    try {
      const el = root.querySelector(s);
      if (el) return el;
    } catch {
      /* invalid sel */
    }
  }
  return null;
}

export function getTgConversationRoot(doc: Document = document): Element | null {
  return firstHit(doc, TG_CONV_ROOT_SELS);
}

export function findTgMessageBubbles(doc: Document = document): Element[] {
  const root = getTgConversationRoot(doc) || doc.body;
  if (!root) return [];
  const set = new Set<Element>();
  for (const sel of TG_MSG_SELS) {
    try {
      const found = root.querySelectorAll(sel);
      if (found.length) {
        found.forEach((e) => set.add(e));
        break;
      }
    } catch {
      /* */
    }
  }
  // 兜底：任意带 data-mid 的气泡
  if (set.size === 0) {
    root.querySelectorAll("[data-mid]").forEach((e) => {
      if (e.classList.contains("bubble") || e.closest(".bubble")) set.add(e.classList.contains("bubble") ? e : (e.closest(".bubble") as Element));
    });
  }
  return Array.from(set).filter((e) => {
    if (!e || !(e instanceof Element)) return false;
    if (e.classList.contains("service") || e.closest(".bubble.service")) return false;
    if (e.closest(".chatlist, .sidebar-header, .chat-input, #column-left")) return false;
    return true;
  });
}

export function getTgBubbleTextContainer(bubble: Element): Element | null {
  return firstHit(bubble, TG_TEXT_SELS);
}

/** 去掉时间戳 / undefined 等非正文尾巴（TG 气泡常把 .time 拼进 textContent） */
export function sanitizeTgMessagePlainText(raw: string): string {
  let s = String(raw || "").replace(/\u200b/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // 反复剥离：09:31 / 09:31 undefined / 09:31 未定义
  for (let i = 0; i < 4; i++) {
    const next = s
      .replace(/(?:\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:undefined|未定义)?)+$/gi, "")
      .replace(/(?:\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:undefined|未定义)?)+/gi, " ")
      .replace(/\b(?:undefined|未定义)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/** 读取气泡正文（去掉时间戳 / undefined） */
export function readTgBubbleText(bubble: Element): string {
  const stripNoise = (root: Element): string => {
    const clone = root.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(
        ".time, .time-inner, .message-status, .message-time, .reactions, .i18n, .audio, .audio-time, .voice-message, .media-voice-message, .document-message.audio, audio, [data-hx-tg-translation], [data-hx-tg-media-result], [data-hx-tg-media-img-btn], [data-hx-tg-media-audio-btn], [data-hx-tg-retranslate-button]"
      )
      .forEach((n) => n.remove());
    return (clone.textContent || "").replace(/\u200b/g, "").trim();
  };

  const textEl = getTgBubbleTextContainer(bubble);
  let raw = textEl ? stripNoise(textEl) : "";
  if (!raw) {
    const content = bubble.querySelector(".bubble-content");
    if (content) raw = stripNoise(content);
  }
  return sanitizeTgMessagePlainText(raw);
}

export function isTgOutgoingBubble(bubble: Element): boolean {
  return (
    bubble.classList.contains("is-out") ||
    bubble.classList.contains("is-outgoing") ||
    bubble.classList.contains("out") ||
    !!bubble.closest(".is-out, .bubble.is-out")
  );
}

/**
 * 文件 / 视频气泡：不做文本译文条，也不挂「点击翻译图片」。
 * 语音（audio/voice）与静态图仍可翻译。
 */
export function isTgFileOrVideoBubble(bubble: Element): boolean {
  // 视频（含带封面缩略图的 video）
  if (
    bubble.querySelector(
      "video, .media-video, .video-time, .video-play, .media.is-video, .attachment.video, .bubble-content.is-video, .media-photo.is-video, .media.round.video"
    )
  ) {
    return true;
  }
  if (bubble.classList.contains("video") || bubble.classList.contains("is-video")) return true;

  // 文档/文件（排除语音消息）
  const voice = bubble.querySelector("audio, .audio, .audio-time, .voice-message, .media-voice-message, .document-message.audio");
  if (voice) return false;

  if (
    bubble.querySelector(
      ".document-message:not(.audio), .document-container, .document-name, .document-size, .document-ico, .file-name, .attachment.document, .media-document, .document .document-message"
    )
  ) {
    return true;
  }
  // 扩展名图标常见于文件气泡
  if (bubble.querySelector(".document") && !bubble.querySelector(".media-photo, img.media-photo, .photo")) {
    return true;
  }
  return false;
}

/** 语音气泡：不做文本绿条（识别/译文由媒体结果面板展示） */
export function isTgVoiceOrAudioBubble(bubble: Element): boolean {
  return !!bubble.querySelector(
    "audio, .audio, .audio-time, .voice-message, .media-voice-message, .document-message.audio, .audio-download"
  );
}

/** 仅清文本译文条（不影响语音/图片媒体按钮与识别结果面板） */
export function stripTgTextTranslationUi(bubble: Element): void {
  bubble
    .querySelectorAll("[data-hx-tg-translation], [data-hx-tg-retranslate-button]")
    .forEach((n) => n.remove());
}

/** 清掉文件/视频上误挂的全部译文 UI（含误挂的媒体按钮） */
export function stripTgTranslationUi(bubble: Element): void {
  bubble
    .querySelectorAll(
      "[data-hx-tg-translation], [data-hx-tg-media-img-btn], [data-hx-tg-media-audio-btn], [data-hx-tg-media-result], [data-hx-tg-retranslate-button]"
    )
    .forEach((n) => n.remove());
}

export function resolveTgMessageId(bubble: Element): string {
  const mid =
    bubble.getAttribute("data-mid") ||
    bubble.getAttribute("data-message-id") ||
    bubble.querySelector("[data-mid]")?.getAttribute("data-mid") ||
    "";
  if (mid) return `tg_${mid}`;
  const peer =
    bubble.getAttribute("data-peer-id") ||
    document.querySelector(".chat.active, #column-center .chat")?.getAttribute("data-peer-id") ||
    "unknown";
  const text = readTgBubbleText(bubble).slice(0, 48);
  let h = 5381;
  const raw = `${peer}|${text}|${bubble.className}`;
  for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
  return `tg_fp_${("00000000" + h.toString(16)).slice(-8)}`;
}

/** 登录态探针 */
export const TG_UI_PROBE_JS = `(() => {
  const chatlist = document.querySelector(".chatlist, #column-left .chatlist-chat, .chatlist-chat, .ChatList");
  const bubbles = document.querySelector(".bubbles, .bubbles-inner, #column-center .bubbles");
  const qr = document.querySelector(".qr-canvas, canvas.qr-canvas, .auth-image, .auth-pages");
  const input = document.querySelector(".chat-input, .input-message-container, #editable-message-text, .input-message-input");
  const bubbleCount = document.querySelectorAll(".bubble[data-mid], .bubbles .bubble").length;
  return {
    loginLikely: !chatlist && !!qr,
    sessionReady: !!(chatlist || bubbles || input),
    hasChatlist: !!chatlist,
    hasBubbles: !!bubbles,
    bubbleCount: bubbleCount,
    hasInput: !!input,
    hasQr: !!qr
  };
})()`;
