/**
 * Telegram Web（web.telegram.org/k/ / tweb）气泡适配器。
 * 选择器对齐 tweb：`.bubble[data-mid]`、`.message` / `.text-content`、`.is-out`。
 */

export const TG_ADAPTER_VERSION = "tg-adapter-1.3.8";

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
  const midAll = Array.from(doc.querySelectorAll("[data-mid]"));
  const set = new Set<Element>();
  // 全页扫描：tweb 虚拟列表下 conversation root / bubbles-inner 常为空，不能 scoped 到 root
  for (const sel of TG_MSG_SELS) {
    try {
      doc.querySelectorAll(sel).forEach((e) => set.add(e));
    } catch {
      /* */
    }
  }
  if (set.size === 0) {
    midAll.forEach((e) => {
      const b = e.classList.contains("bubble") ? e : e.closest(".bubble");
      if (b) set.add(b);
      else set.add(e);
    });
  }
  if (set.size === 0) {
    doc.querySelectorAll(".bubbles .bubble, #column-center .bubble, .bubble").forEach((e) => set.add(e));
  }
  return Array.from(set).filter((e) => {
    if (!e || !(e instanceof Element)) return false;
    if (
      e.classList.contains("service") ||
      e.classList.contains("service-msg") ||
      e.closest(".bubble.service, .bubble.service-msg, .service-msg")
    ) {
      return false;
    }
    if (e.closest(".chatlist, #column-left, .chat-input, .sidebar-left, .folders-tabs, .sidebar-header")) {
      return false;
    }
    if (
      !e.closest("#column-center, .bubbles, .chat") &&
      !e.getAttribute("data-mid") &&
      !e.querySelector("[data-mid]")
    ) {
      return false;
    }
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
 * 从当前聊天气泡采样底色 / 文字色（入站与出站不同）。
 * 注入到 TG 页时须自包含（只依赖已序列化的 isTgOutgoingBubble / getTgBubbleTextContainer）。
 */
export function sampleTgBubbleColors(bubble?: Element | null): { bg: string; color: string } {
  function opaque(color: string): boolean {
    const c = String(color || "").trim().toLowerCase();
    if (!c || c === "transparent" || c === "inherit" || c === "initial" || c === "none") return false;
    if (c.charAt(0) === "#" && c.length >= 4) return true;
    const m = c.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/);
    if (m) {
      if (m[4] == null || m[4] === "") return true;
      const raw = m[4];
      const a = raw.charAt(raw.length - 1) === "%" ? Number(raw.slice(0, -1)) / 100 : Number(raw);
      return !(a < 0.2);
    }
    if (c.indexOf("hsl") === 0) return true;
    if (c.indexOf("var(") === 0) return false;
    return c.length > 0;
  }
  function cssVar(el: Element | null, name: string): string {
    if (!el) return "";
    try {
      return (window.getComputedStyle(el).getPropertyValue(name) || "").trim();
    } catch {
      return "";
    }
  }
  const night =
    document.documentElement.classList.contains("night") ||
    document.documentElement.classList.contains("dark");
  const fallbackBg = night ? "#212121" : "#ffffff";
  const fallbackColor = night ? "#ffffff" : "#000000";
  const host = bubble && bubble.nodeType === 1 ? bubble : document.documentElement;
  const outgoing = !!(host.classList && isTgOutgoingBubble(host));
  const chat = (host.closest && host.closest(".chat")) || document.documentElement;
  const html = document.documentElement;
  const bgVar = outgoing ? "--message-out-background-color" : "--message-background-color";
  const textVar = outgoing ? "--message-out-primary-color" : "--primary-text-color";
  let bg = "";
  let color = "";
  const textEl = getTgBubbleTextContainer(host);
  if (textEl) {
    try {
      const tc = window.getComputedStyle(textEl).color;
      if (opaque(tc)) color = tc;
    } catch {
      /* */
    }
  }
  let n: Element | null = host.querySelector(".bubble-content") || host;
  while (n && n !== document.documentElement) {
    const skip =
      n.hasAttribute("data-hx-tg-translation") ||
      n.hasAttribute("data-hx-tg-media-result") ||
      n.hasAttribute("data-hx-tg-media-img-btn") ||
      n.hasAttribute("data-hx-tg-media-audio-btn") ||
      n.getAttribute("data-hx-ui") === "1";
    if (!skip) {
      try {
        const fill = window.getComputedStyle(n).backgroundColor;
        if (opaque(fill)) {
          bg = fill;
          break;
        }
      } catch {
        /* */
      }
    }
    n = n.parentElement;
  }
  if (!opaque(bg)) {
    bg = cssVar(host, "--message-background-color") || cssVar(host, bgVar) || cssVar(chat, bgVar) || cssVar(html, bgVar);
  }
  if (!opaque(color)) {
    color =
      cssVar(host, "--primary-text-color") || cssVar(host, textVar) || cssVar(chat, textVar) || cssVar(html, textVar);
  }
  if (!opaque(bg)) bg = fallbackBg;
  if (!opaque(color)) color = fallbackColor;
  return { bg, color };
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

/** 是否应对「已登录白壳」做急救（协议号恢复可用；真实扫码/登录文案出现则必须为 false） */
export function shouldApplyTgBlankShellFix(
  probe: {
    lsAuth?: unknown;
    hasPageChats?: unknown;
    hasChatlist?: unknown;
    sessionReady?: unknown;
    hasQrCanvas?: unknown;
    hasVisibleQr?: unknown;
    loginUiActive?: unknown;
    pageW?: unknown;
    pageDisplay?: unknown;
  },
  opts?: { loginUiLatched?: boolean }
): boolean {
  if (opts?.loginUiLatched) return false;
  if (probe.loginUiActive || probe.hasQrCanvas || probe.hasVisibleQr) return false;
  const pageW = typeof probe.pageW === "number" ? probe.pageW : -1;
  const pageDisp =
    typeof probe.pageDisplay === "string" ? probe.pageDisplay.toLowerCase() : "";
  return (
    Boolean(probe.lsAuth) &&
    Boolean(probe.hasPageChats) &&
    !probe.hasChatlist &&
    !probe.sessionReady &&
    (pageW <= 0 || pageDisp.includes("none"))
  );
}

/** 注入脚本内共用：识别 tweb 扫码控件（.qr-container+svg 常见；勿用 #auth-pages svg，图标会误伤白壳急救） */
export const TG_QR_MARK_SELECTOR =
  '.qr-canvas, canvas.qr-canvas, .auth-image, .qr-container, .qr-canvas-container, .qr-container canvas, .qr-container svg, canvas[class*="qr"], svg[class*="qr"]';

/** 新版 tweb 登录根（日志 body_children 可见 auth-flow-root） */
export const TG_AUTH_ROOT_SELECTOR =
  "#auth-pages, .auth-pages, .page-sign, #auth-flow-root, .auth-flow-root, [class*='auth-flow']";

/** 登录态探针（含 localStorage / 壳层信号，便于区分「未登录」与「白壳未挂载」） */
export const TG_UI_PROBE_JS = `(() => {
  const isVisibleEl = (el) => {
    if (!el) return false;
    try {
      const r = el.getBoundingClientRect();
      if (!(r.width > 8 && r.height > 8)) return false;
      const s = window.getComputedStyle(el);
      if (!s) return true;
      if (s.display === "none" || s.visibility === "hidden") return false;
      if (Number(s.opacity) === 0) return false;
      return true;
    } catch (e) {
      return false;
    }
  };
  const chatlist = document.querySelector(".chatlist, #column-left .chatlist-chat, .chatlist-chat, .ChatList");
  const bubbles = document.querySelector(".bubbles, .bubbles-inner, #column-center .bubbles");
  // 宽匹配：DOM 可能残留 .auth-pages；不能单凭存在判「正在扫码」
  const qr = document.querySelector(".qr-canvas, canvas.qr-canvas, .auth-image, .auth-pages, .qr-container, .auth-flow-root");
  // 真实扫码控件（tweb 常用 .qr-container+svg，不只 .qr-canvas）。协议号恢复白壳通常无此节点。
  const qrMarks = document.querySelectorAll(${JSON.stringify(TG_QR_MARK_SELECTOR)});
  let hasQrCanvas = qrMarks.length > 0;
  let hasVisibleQr = false;
  for (let qi = 0; qi < qrMarks.length; qi++) {
    if (isVisibleEl(qrMarks[qi])) { hasVisibleQr = true; break; }
  }
  if (!hasVisibleQr) {
    const qrWrap = document.querySelector(".qr-container, .qr-canvas-container");
    if (isVisibleEl(qrWrap)) { hasVisibleQr = true; hasQrCanvas = true; }
  }
  const input = document.querySelector(".chat-input, .input-message-container, #editable-message-text, .input-message-input");
  const pageChats = document.querySelector("#page-chats, .page-chats, #main-columns");
  const authRoot = document.querySelector(${JSON.stringify(TG_AUTH_ROOT_SELECTOR)});
  const authPages = document.querySelector("#auth-pages, .auth-pages, .page-sign");
  const bubbleCount = document.querySelectorAll(".bubble[data-mid], .bubbles .bubble").length;
  let lsLen = -1;
  let lsAuth = false;
  try {
    lsLen = localStorage.length;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || "";
      const v = localStorage.getItem(k) || "";
      // 仅认真正 auth_key；number_of_accounts / account1 空壳会误伤踢会话后的扫码页
      if (v.includes("auth_key") || k.includes("user_auth")) {
        lsAuth = true;
        break;
      }
    }
  } catch (e) {
    lsLen = -2;
  }
  const bodyText = (document.body && (document.body.innerText || "").trim()) || "";
  const bodyTextLen = bodyText.length;
  const bodyHasAuthClass = !!(document.body && document.body.classList.contains("has-auth-pages"));
  // 真实扫码登录：有登录文案 / 可见 auth 根。协议号白壳通常 body_text≈0 且 auth 未挂。
  const loginCopy = /qr\\s*code|log\\s*in by qr|scan with telegram|打开\\s*telegram|扫码登录|登录电报/i.test(bodyText);
  const loginUiActive =
    hasVisibleQr ||
    hasQrCanvas ||
    isVisibleEl(authRoot) ||
    (bodyHasAuthClass && loginCopy) ||
    (loginCopy && bodyTextLen > 40);
  let colLeftW = -1;
  let colLeftH = -1;
  let pageW = -1;
  let pageH = -1;
  let pageDisplay = "";
  let bodyH = -1;
  try {
    bodyH = document.body ? document.body.clientHeight : -1;
  } catch (e) {}
  try {
    const left = document.querySelector("#column-left");
    if (left) {
      const r = left.getBoundingClientRect();
      colLeftW = Math.round(r.width);
      colLeftH = Math.round(r.height);
    }
  } catch (e) {}
  try {
    const page = document.querySelector("#page-chats, #main-columns");
    if (page) {
      const r = page.getBoundingClientRect();
      pageW = Math.round(r.width);
      pageH = Math.round(r.height);
      try { pageDisplay = (window.getComputedStyle(page).display || "").slice(0, 24); } catch (e2) {}
    }
  } catch (e) {}
  const preloader = document.querySelector(".preloader, .progress, .Loading, .loading");
  // managers 已灌库但未挂 .chatlist 时：authHydrated=true，但 sessionReady 仍要求可见 UI
  const authHydrated = lsAuth && !!pageChats && !hasQrCanvas && !hasVisibleQr && !loginUiActive;
  // 扫码页时 DOM 可能仍残留 chatlist/input；登录 UI 激活则不算 sessionReady
  const sessionReady = !!(chatlist || bubbles || input) && !hasQrCanvas && !hasVisibleQr && !loginUiActive;
  return {
    loginLikely: loginUiActive || (!chatlist && (!!qr || hasVisibleQr || hasQrCanvas)),
    sessionReady: sessionReady,
    hasChatlist: !!chatlist,
    hasBubbles: !!bubbles,
    bubbleCount: bubbleCount,
    hasInput: !!input,
    hasQr: !!qr,
    hasQrCanvas: hasQrCanvas,
    hasVisibleQr: hasVisibleQr,
    loginUiActive: loginUiActive,
    hasPageChats: !!pageChats,
    hasAuthPages: !!(authPages || authRoot),
    bodyHasAuthClass: bodyHasAuthClass,
    lsLen: lsLen,
    lsAuth: lsAuth,
    authHydrated: authHydrated,
    bodyTextLen: bodyTextLen,
    colLeftW: colLeftW,
    colLeftH: colLeftH,
    pageW: pageW,
    pageH: pageH,
    pageDisplay: pageDisplay,
    bodyH: bodyH,
    winW: window.innerWidth || 0,
    winH: window.innerHeight || 0,
    hasPreloader: !!preloader,
    readyState: document.readyState || ""
  };
})()`;

/**
 * 黑屏/白壳全量诊断：尺寸链、computed style、class、CSS 变量、LS keys、子节点概览。
 * 返回值全部为 string/number/boolean，便于 diagLog 原样打出。
 */
export const TG_DOM_DUMP_JS = `(() => {
  function rect(el) {
    if (!el) return { w: -1, h: -1, x: -1, y: -1 };
    try {
      var r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) };
    } catch (e) {
      return { w: -2, h: -2, x: -2, y: -2 };
    }
  }
  function cs(el, props) {
    if (!el) return "";
    try {
      var s = window.getComputedStyle(el);
      return props.map(function(p) { return p + ":" + (s.getPropertyValue(p) || s[p] || ""); }).join(";");
    } catch (e) {
      return "err";
    }
  }
  function chain(el, max) {
    var out = [];
    var n = el;
    var i = 0;
    while (n && i < (max || 8)) {
      var tag = (n.tagName || "").toLowerCase();
      var id = n.id ? "#" + n.id : "";
      var cls = (n.className && typeof n.className === "string") ? ("." + n.className.trim().split(/\\s+/).slice(0, 4).join(".")) : "";
      var rr = rect(n);
      out.push(tag + id + cls + "[" + rr.w + "x" + rr.h + "]");
      n = n.parentElement;
      i++;
    }
    return out.join(" < ");
  }
  var html = document.documentElement;
  var body = document.body;
  var page = document.getElementById("page-chats") || document.querySelector(".page-chats");
  var main = document.getElementById("main-columns");
  var left = document.getElementById("column-left");
  var center = document.getElementById("column-center");
  var auth = document.getElementById("auth-pages")
    || document.getElementById("auth-flow-root")
    || document.querySelector(".auth-pages,.page-sign,.auth-flow-root,[class*='auth-flow']");
  var pageR = rect(page);
  var mainR = rect(main);
  var leftR = rect(left);
  var centerR = rect(center);
  var bodyR = rect(body);
  var htmlR = rect(html);
  var lsKeys = [];
  try {
    for (var i = 0; i < Math.min(localStorage.length, 30); i++) {
      lsKeys.push(String(localStorage.key(i) || ""));
    }
  } catch (e) {}
  var cssVars = "";
  try {
    var rs = window.getComputedStyle(html);
    cssVars = [
      "--vh", "--window-height", "--window-width", "--height", "--left-column-width",
      "--tabs-height", "--messages-container-height"
    ].map(function(v) { return v + "=" + (rs.getPropertyValue(v) || "").trim(); }).join("|");
  } catch (e2) {}
  var childIds = [];
  try {
    var kids = body ? body.children : [];
    for (var c = 0; c < Math.min(kids.length, 20); c++) {
      var k = kids[c];
      var kr = rect(k);
      childIds.push((k.id || k.className || k.tagName || "?").toString().slice(0, 40) + ":" + kr.w + "x" + kr.h);
    }
  } catch (e3) {}
  var activeTabs = [];
  try {
    document.querySelectorAll(".tabs-tab.active, .page.active, [class*='active']").forEach(function(el) {
      if (activeTabs.length < 12) activeTabs.push((el.id || el.className || "").toString().slice(0, 48));
    });
  } catch (e4) {}
  var bg = "";
  try {
    bg = "html:" + (window.getComputedStyle(html).backgroundColor || "") + ";body:" + (window.getComputedStyle(body).backgroundColor || "");
  } catch (e5) {}
  var hasIm = false;
  var hasRoot = false;
  try { hasIm = !!(window.appImManager); } catch (e6) {}
  try { hasRoot = !!(window.rootScope); } catch (e7) {}
  return {
    href: String(location.href || "").slice(0, 120),
    title: String(document.title || "").slice(0, 80),
    ready: String(document.readyState || ""),
    win_w: window.innerWidth || 0,
    win_h: window.innerHeight || 0,
    outer_w: window.outerWidth || 0,
    outer_h: window.outerHeight || 0,
    dpr: Number(window.devicePixelRatio || 0),
    html_w: htmlR.w,
    html_h: htmlR.h,
    body_w: bodyR.w,
    body_h: bodyR.h,
    body_client_h: body ? body.clientHeight : -1,
    body_scroll_h: body ? body.scrollHeight : -1,
    page_w: pageR.w,
    page_h: pageR.h,
    page_x: pageR.x,
    page_y: pageR.y,
    page_display: page ? cs(page, ["display", "visibility", "opacity", "position", "width", "height", "z-index", "transform"]) : "missing",
    page_class: page ? String(page.className || "").slice(0, 120) : "",
    page_chain: page ? chain(page, 8) : "",
    main_w: mainR.w,
    main_h: mainR.h,
    main_display: main ? cs(main, ["display", "visibility", "opacity", "width", "height"]) : "missing",
    left_w: leftR.w,
    left_h: leftR.h,
    left_display: left ? cs(left, ["display", "visibility", "opacity", "width", "height", "flex"]) : "missing",
    center_w: centerR.w,
    center_h: centerR.h,
    center_display: center ? cs(center, ["display", "visibility", "opacity", "width", "height"]) : "missing",
    auth_exists: !!auth,
    auth_display: auth ? cs(auth, ["display", "visibility", "opacity"]) : "missing",
    html_class: String(html.className || "").slice(0, 160),
    body_class: body ? String(body.className || "").slice(0, 160) : "",
    css_vars: cssVars.slice(0, 300),
    body_children: childIds.join(",").slice(0, 400),
    active_tabs: activeTabs.join("|").slice(0, 300),
    bg: bg.slice(0, 120),
    ls_len: (() => { try { return localStorage.length; } catch (e) { return -2; } })(),
    ls_keys: lsKeys.join(",").slice(0, 300),
    has_app_im: hasIm,
    has_root_scope: hasRoot,
    body_text_len: body && body.innerText ? body.innerText.trim().length : 0,
    body_text_head: body && body.innerText ? body.innerText.replace(/\\s+/g, " ").trim().slice(0, 80) : "",
    theme_ls: (() => { try { return String(localStorage.getItem("theme") || ""); } catch (e) { return ""; } })(),
    hx_theme: (() => { try { return String(localStorage.getItem("hx_ui_theme") || ""); } catch (e) { return ""; } })()
  };
})()`;
