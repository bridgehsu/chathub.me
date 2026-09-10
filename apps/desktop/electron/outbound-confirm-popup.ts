/**
 * 译发确认浮层：独立 WebContentsView，叠在 WA/TG 之上（不压缩原生聊天区）。
 * 无暗色遮罩；仅覆盖确认条矩形。
 *
 * Windows 注意：
 * - 勿在 open 时 destroy 再建（与 update 竞态会导致首次白屏/不可见，二次 update 才画出）。
 * - 创建后先以不透明底色可见挂层；HTML load 用短 debounce 合并，避免首帧 reveal 被连点 sync 取消。
 * - did-finish-load 后 raise + bounds nudge，促 Windows 重绘。
 */
import { WebContentsView, ipcMain, type BrowserWindow } from "electron";
import path from "node:path";
import { OUTBOUND_CONFIRM_ICONS } from "./outbound-confirm-icons.js";
import type { OutboundConfirmOverlaySnap } from "./wa-send-guard.js";
import {
  getPreferredWebTheme,
  resolveConfirmChromePalette,
  type ConfirmChromePalette,
  type HxWebTheme
} from "./web-theme.js";
import { et, getUiLocale } from "./ui-locale.js";

type Bounds = { x: number; y: number; width: number; height: number };
type ConfirmPlatform = "whatsapp" | "telegram";

let popupView: WebContentsView | null = null;
let getMainWindow: (() => BrowserWindow | null) | null = null;
let resolveHostChrome: (() => Promise<ConfirmChromePalette | null>) | null = null;
let ipcWired = false;
let lastBounds: Bounds = { x: 40, y: 200, width: 640, height: 220 };
let lastSnap: OutboundConfirmOverlaySnap | null = null;
let lastPlatform: ConfirmPlatform = "whatsapp";

/** 与宿主输入区底色对齐（Figma pad 确认发送框） */
function confirmPopupChromeBg(palette?: ConfirmChromePalette | null): string {
  if (palette?.bg) return palette.bg;
  return getPreferredWebTheme() === "light" ? "#fefefe" : "#1b1f21";
}

function normalizePlatform(p: unknown): ConfirmPlatform {
  return p === "telegram" || p === "tg" ? "telegram" : "whatsapp";
}
let openedAtMs = 0;
let loadSeq = 0;
let pendingLoadTimer: ReturnType<typeof setTimeout> | null = null;
let pendingLoadSnap: OutboundConfirmOverlaySnap | null = null;
const DISMISS_GUARD_MS = 350;
const LOAD_DEBOUNCE_MS = 48;

function preloadPath(): string {
  return path.join(__dirname, "outbound-confirm-preload.js");
}

function destroyPopup(opts?: { silent?: boolean }): void {
  if (pendingLoadTimer) {
    clearTimeout(pendingLoadTimer);
    pendingLoadTimer = null;
  }
  pendingLoadSnap = null;
  lastSnap = null;
  if (!popupView) return;
  const view = popupView;
  popupView = null;
  loadSeq += 1;
  try {
    const win = getMainWindow?.() ?? null;
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(view);
      } catch {
        /* */
      }
    }
  } catch {
    /* */
  }
  try {
    if (!view.webContents.isDestroyed()) view.webContents.close();
  } catch {
    /* */
  }
  if (!opts?.silent) {
    try {
      getMainWindow?.()?.webContents.send("hx:outbound-confirm:closed");
    } catch {
      /* */
    }
  }
}

function escapeHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildHtml(snap: OutboundConfirmOverlaySnap, palette: ConfirmChromePalette): string {
  const theme: HxWebTheme = palette.mode === "light" ? "light" : "dark";
  const icons = OUTBOUND_CONFIRM_ICONS[theme];
  const send = snap.send || { text: "", lang_label: "—", loading: false, error: null };
  const verify = snap.verify || { text: "", lang_label: "—", loading: false, error: null };
  const sendDisabled =
    send.loading || send.sending || send.can_send === false || !String(send.text || "").trim();
  const banner = snap.banner_error
    ? `<div class="banner" role="alert"><img class="ico-warn" src="${icons.warn}" alt=""/><span>${escapeHtml(snap.banner_error)}</span></div>`
    : "";
  const {
    bg,
    border,
    boxBorder,
    text,
    muted,
    secondary,
    pillBg,
    pillBorder,
    pairBorder,
    chipBg,
    chipBorder,
    chipText,
    sendBg,
    warn,
    cancelColor
  } = palette;
  const tgAttr = palette.tgTheme ? ` data-tg-theme="${palette.tgTheme}"` : "";
  return `<!DOCTYPE html>
<html lang="${getUiLocale() === "en" ? "en" : "zh-CN"}" data-theme="${theme}" data-platform="${palette.platform}"${tgAttr}><head><meta charset="UTF-8"/>
<style>
  html,body{margin:0;width:100%;height:100%;background:${bg};overflow:hidden;
    font:13px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;
    color:${text};-webkit-font-smoothing:antialiased;}
  *{box-sizing:border-box;}
  .panel{height:100%;display:flex;flex-direction:column;background:${bg};color:${text};
    border:1px solid ${border};border-radius:12px;overflow:hidden;padding:12px 16px 10px;}
  .head{display:flex;align-items:center;gap:10px;flex-shrink:0;min-height:28px;}
  .brand{display:flex;align-items:center;gap:6px;flex-shrink:0;}
  .brand img{width:17px;height:19px;display:block;transform:scaleX(-1);}
  .title{font-size:15px;font-weight:510;letter-spacing:-0.6px;white-space:nowrap;}
  .pair{display:flex;align-items:center;gap:10px;flex-shrink:0;border:1px solid ${pairBorder};
    border-radius:60px;padding:3px 10px;color:${secondary};font-size:12px;letter-spacing:-0.6px;
    text-transform:capitalize;white-space:nowrap;}
  .pair img{width:11px;height:6px;display:block;}
  .banner{display:flex;align-items:flex-start;gap:8px;flex:1;min-width:0;color:${warn};
    font-size:12px;letter-spacing:-0.6px;line-height:1.35;}
  .banner span{min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}
  .ico-warn{width:16px;height:16px;flex-shrink:0;margin-top:1px;display:block;}
  .head-spacer{flex:1;min-width:8px;}
  .btn-icon{border:0;background:transparent;padding:0;cursor:pointer;width:20px;height:20px;flex-shrink:0;
    display:inline-flex;align-items:center;justify-content:center;}
  .btn-icon img{width:20px;height:20px;display:block;}
  .body{flex:1;min-height:0;display:flex;flex-direction:column;margin-top:10px;}
  .row{display:flex;align-items:stretch;gap:10px;flex:1;min-height:0;}
  .box{flex:1;min-width:0;border:1px solid ${boxBorder};border-radius:8px;display:flex;flex-direction:column;
    background:transparent;overflow:hidden;}
  .box-head{display:flex;align-items:center;gap:10px;padding:8px 12px 6px;flex-shrink:0;}
  .box-label{color:${muted};font-size:13px;letter-spacing:-0.6px;white-space:nowrap;}
  .lang-pill{border:1px solid ${pillBorder};background:${pillBg};border-radius:60px;padding:3px 10px;
    color:${secondary};font-size:12px;letter-spacing:-0.6px;text-transform:capitalize;white-space:nowrap;}
  .chip{margin-left:auto;border:1px solid ${chipBorder};background:${chipBg};color:${chipText};
    border-radius:60px;padding:3px 10px;font-size:11px;letter-spacing:-0.6px;cursor:pointer;
    white-space:nowrap;font:inherit;}
  .chip:disabled{opacity:.45;cursor:not-allowed;}
  .box-rule{height:0;border:0;border-top:1px solid ${boxBorder};margin:0;flex-shrink:0;}
  textarea{flex:1;min-height:36px;width:100%;resize:none;border:0;outline:none;background:transparent;
    color:${text};padding:8px 12px 10px;font:510 15px/20px inherit;letter-spacing:-0.6px;}
  textarea:disabled{opacity:.7;}
  .err{color:${warn};font-size:11px;padding:0 12px 6px;}
  .swap{align-self:center;flex:0 0 auto;width:28px;height:28px;display:flex;align-items:center;justify-content:center;}
  .swap img{width:28px;height:28px;display:block;}
  .foot{display:flex;align-items:center;justify-content:flex-end;gap:14px;flex-shrink:0;padding-top:8px;}
  .btn-cancel{border:0;background:transparent;color:${cancelColor};font:510 14px/20px inherit;
    letter-spacing:-0.6px;cursor:pointer;padding:4px 2px;}
  .btn-send{border:0;background:${sendBg};color:#fff;font:510 14px/20px inherit;letter-spacing:-0.6px;
    cursor:pointer;padding:4px 20px;border-radius:8px;min-height:28px;}
  .btn-send:disabled{opacity:.45;cursor:not-allowed;}
</style></head><body>
<div class="panel" role="dialog" aria-label="${et("翻译发送")}">
  <div class="head">
    <div class="brand"><img src="${icons.sparkle}" alt=""/><span class="title">${et("翻译发送")}</span></div>
    <div class="pair"><span>${escapeHtml(send.lang_label || "—")}</span><img src="${icons.langArrow}" alt=""/><span>${escapeHtml(verify.lang_label || "—")}</span></div>
    ${banner || '<div class="head-spacer"></div>'}
    <button type="button" class="btn-icon" data-act="dismiss" aria-label="${et("关闭")}"><img src="${icons.close}" alt=""/></button>
  </div>
  <div class="body">
    <div class="row">
      <div class="box">
        <div class="box-head">
          <span class="box-label">${et("发送内容")}</span>
          <span class="lang-pill">${escapeHtml(send.lang_label || "—")}</span>
          <button type="button" class="chip" data-act="to-verify" ${send.loading || send.sending ? "disabled" : ""}>${et("翻译为回译")}</button>
        </div>
        <hr class="box-rule"/>
        <textarea id="ta-send"${send.loading || send.sending ? " disabled" : ""}>${escapeHtml(send.text || "")}</textarea>
        ${send.error ? `<div class="err">${escapeHtml(send.error)}</div>` : ""}
      </div>
      <div class="swap" aria-hidden="true"><img src="${icons.swap}" alt=""/></div>
      <div class="box">
        <div class="box-head">
          <span class="box-label">${et("回译参考")}</span>
          <span class="lang-pill">${escapeHtml(verify.lang_label || "—")}</span>
          <button type="button" class="chip" data-act="to-send" ${verify.loading ? "disabled" : ""}>${et("翻译为发送语")}</button>
        </div>
        <hr class="box-rule"/>
        <textarea id="ta-verify"${verify.loading ? " disabled" : ""}>${escapeHtml(verify.text || "")}</textarea>
        ${verify.error ? `<div class="err">${escapeHtml(verify.error)}</div>` : ""}
      </div>
    </div>
  </div>
  <div class="foot">
    <button type="button" class="btn-cancel" data-act="cancel">${et("取消")}</button>
    <button type="button" class="btn-send" data-act="send" ${sendDisabled ? "disabled" : ""}>${send.sending ? et("发送中…") : et("发送")}</button>
  </div>
</div>
<script>
  function emit(type, text) {
    window.hxOutboundConfirm && window.hxOutboundConfirm.action({ type: type, text: text || "" });
  }
  document.addEventListener("click", function(e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
    if (!t) return;
    e.preventDefault();
    var act = t.getAttribute("data-act");
    if (act === "cancel" || act === "dismiss") {
      window.hxOutboundConfirm && window.hxOutboundConfirm.dismiss();
      return;
    }
    if (act === "send") emit("send", (document.getElementById("ta-send") || {}).value);
    if (act === "to-verify") emit("to-verify", (document.getElementById("ta-send") || {}).value);
    if (act === "to-send") emit("to-send", (document.getElementById("ta-verify") || {}).value);
  });
  document.addEventListener("input", function(e) {
    var t = e.target;
    if (!t || t.tagName !== "TEXTAREA") return;
    if (t.id === "ta-send") emit("edit-send", t.value);
    if (t.id === "ta-verify") emit("edit-verify", t.value);
  });
  window.addEventListener("keydown", function(e) {
    if (e.key === "Escape") window.hxOutboundConfirm && window.hxOutboundConfirm.dismiss();
  });
</script>
</body></html>`;
}

function raiseToTop(win: BrowserWindow, view: WebContentsView): void {
  try {
    const children = win.contentView.children ?? [];
    if (children.length && children[children.length - 1] === view) return;
    win.contentView.removeChildView(view);
    win.contentView.addChildView(view);
  } catch {
    try {
      win.contentView.addChildView(view);
    } catch {
      /* */
    }
  }
}

/** Windows 高 DPI / 错位时把浮层钳在主窗口内容区内，避免弹了却看不见。 */
function clampBoundsToWindow(win: BrowserWindow, bounds: Bounds): Bounds {
  let cw = 1280;
  let ch = 800;
  try {
    const size = win.getContentSize();
    cw = Math.max(320, Math.round(size[0] || cw));
    ch = Math.max(240, Math.round(size[1] || ch));
  } catch {
    /* */
  }
  const width = Math.min(Math.max(280, Math.round(bounds.width)), Math.max(280, cw - 16));
  const height = Math.min(Math.max(160, Math.round(bounds.height)), Math.max(160, ch - 16));
  const x = Math.max(8, Math.min(Math.round(bounds.x), cw - width - 8));
  // 优先保证整块浮层在窗内；输入栏很靠下时也至少露出完整高度
  const y = Math.max(8, Math.min(Math.round(bounds.y), ch - height - 8));
  return { x, y, width, height };
}

function forceWindowsPaint(view: WebContentsView): void {
  try {
    const b = view.getBounds();
    view.setBounds({
      x: b.x,
      y: b.y,
      width: Math.max(280, b.width + 1),
      height: Math.max(160, b.height)
    });
    view.setBounds(b);
    view.setVisible(true);
  } catch {
    try {
      view.setVisible(true);
    } catch {
      /* */
    }
  }
}

function revealAfterLoad(win: BrowserWindow, view: WebContentsView, seq: number): void {
  if (popupView !== view || view.webContents.isDestroyed() || win.isDestroyed()) return;
  if (seq !== loadSeq) return;
  try {
    view.setBounds(lastBounds);
  } catch {
    /* */
  }
  raiseToTop(win, view);
  forceWindowsPaint(view);
  setTimeout(() => {
    if (popupView !== view || seq !== loadSeq) return;
    raiseToTop(win, view);
    forceWindowsPaint(view);
  }, 50);
  setTimeout(() => {
    if (popupView !== view || seq !== loadSeq) return;
    raiseToTop(win, view);
    forceWindowsPaint(view);
  }, 200);
}

async function resolveChromeForPopup(): Promise<ConfirmChromePalette> {
  try {
    if (resolveHostChrome) {
      const chrome = await resolveHostChrome();
      if (chrome && typeof chrome === "object" && chrome.bg && chrome.sendBg) return chrome;
    }
  } catch {
    /* */
  }
  return resolveConfirmChromePalette({
    platform: lastPlatform,
    mode: getPreferredWebTheme()
  });
}

function loadPopupHtmlNow(
  view: WebContentsView,
  snap: OutboundConfirmOverlaySnap,
  win: BrowserWindow,
  forcedChrome?: ConfirmChromePalette
): void {
  const seq = ++loadSeq;
  lastSnap = snap;
  void (async () => {
    if (popupView !== view || seq !== loadSeq || view.webContents.isDestroyed() || win.isDestroyed()) return;
    const chrome = forcedChrome || (await resolveChromeForPopup());
    if (popupView !== view || seq !== loadSeq || view.webContents.isDestroyed() || win.isDestroyed()) return;
    try {
      view.setBackgroundColor(confirmPopupChromeBg(chrome));
    } catch {
      /* */
    }
    const html = buildHtml(snap, chrome);
    const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    const onDone = (): void => revealAfterLoad(win, view, seq);
    try {
      view.webContents.once("did-finish-load", onDone);
    } catch {
      /* */
    }
    void view.webContents.loadURL(url).then(onDone).catch(() => {
      if (seq === loadSeq) destroyPopup();
    });
  })();
}

/** 合并短时间内多次 sync（译发链 placeholder→译文→回译），避免首帧 reveal 被后续 load 取消。 */
function scheduleLoadPopupHtml(
  view: WebContentsView,
  snap: OutboundConfirmOverlaySnap,
  win: BrowserWindow,
  forcedChrome?: ConfirmChromePalette
): void {
  pendingLoadSnap = snap;
  lastSnap = snap;
  if (pendingLoadTimer) clearTimeout(pendingLoadTimer);
  pendingLoadTimer = setTimeout(() => {
    pendingLoadTimer = null;
    const latest = pendingLoadSnap;
    pendingLoadSnap = null;
    if (!latest || popupView !== view || view.webContents.isDestroyed() || win.isDestroyed()) return;
    loadPopupHtmlNow(view, latest, win, forcedChrome);
  }, LOAD_DEBOUNCE_MS);
}

/** 主题切换后若确认框仍开着，按宿主 IM 实测主题重绘（不强制用外壳 light/dark）。 */
export function refreshOutboundConfirmForTheme(_theme?: HxWebTheme): void {
  if (!popupView || popupView.webContents.isDestroyed() || !lastSnap) return;
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return;
  scheduleLoadPopupHtml(popupView, lastSnap, win);
}

export function openOutboundConfirmPopup(input: {
  bounds: Bounds;
  snap: OutboundConfirmOverlaySnap;
  platform?: ConfirmPlatform;
}): { ok: boolean; error?: string; reused?: boolean; bounds?: Bounds } {
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return { ok: false, error: "no_window" };

  if (input.platform) lastPlatform = normalizePlatform(input.platform);

  lastBounds = clampBoundsToWindow(win, {
    x: Math.round(input.bounds.x),
    y: Math.round(input.bounds.y),
    width: Math.round(input.bounds.width),
    height: Math.round(input.bounds.height)
  });

  // 已有浮层：只更新，禁止 destroy 重建（Windows 首次绘制竞态根因）
  if (popupView && !popupView.webContents.isDestroyed()) {
    try {
      popupView.setBackgroundColor(confirmPopupChromeBg());
    } catch {
      /* */
    }
    try {
      popupView.setBounds(lastBounds);
    } catch {
      /* */
    }
    try {
      popupView.setVisible(true);
    } catch {
      /* */
    }
    raiseToTop(win, popupView);
    scheduleLoadPopupHtml(popupView, input.snap, win);
    openedAtMs = Date.now();
    return { ok: true, reused: true, bounds: { ...lastBounds } };
  }

  const view = new WebContentsView({
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  popupView = view;
  openedAtMs = Date.now();
  try {
    view.setBackgroundColor(confirmPopupChromeBg());
  } catch {
    /* */
  }
  // 先以不透明底色挂上并可见，再 debounce 加载 HTML（Windows：hidden→show 常导致首帧不绘）
  view.setBounds(lastBounds);
  try {
    view.setVisible(true);
  } catch {
    /* */
  }
  try {
    win.contentView.addChildView(view);
  } catch {
    destroyPopup({ silent: true });
    return { ok: false, error: "add_child_failed" };
  }
  raiseToTop(win, view);
  forceWindowsPaint(view);
  scheduleLoadPopupHtml(view, input.snap, win);
  return { ok: true, reused: false, bounds: { ...lastBounds } };
}

export function updateOutboundConfirmPopup(input: {
  bounds?: Bounds;
  snap: OutboundConfirmOverlaySnap;
  platform?: ConfirmPlatform;
}): { ok: boolean; error?: string; reused?: boolean; bounds?: Bounds } {
  if (input.platform) lastPlatform = normalizePlatform(input.platform);
  if (!popupView || popupView.webContents.isDestroyed()) {
    return openOutboundConfirmPopup({
      bounds: input.bounds || lastBounds,
      snap: input.snap,
      platform: lastPlatform
    });
  }
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return { ok: false, error: "no_window" };
  if (input.bounds) {
    lastBounds = clampBoundsToWindow(win, {
      x: Math.round(input.bounds.x),
      y: Math.round(input.bounds.y),
      width: Math.round(input.bounds.width),
      height: Math.round(input.bounds.height)
    });
    try {
      popupView.setBounds(lastBounds);
    } catch {
      /* */
    }
  }
  try {
    popupView.setVisible(true);
  } catch {
    /* */
  }
  raiseToTop(win, popupView);
  scheduleLoadPopupHtml(popupView, input.snap, win);
  return { ok: true, reused: true, bounds: { ...lastBounds } };
}

export function closeOutboundConfirmPopup(): void {
  destroyPopup();
}

export function relayoutOutboundConfirmPopup(): void {
  if (!popupView || popupView.webContents.isDestroyed()) return;
  try {
    popupView.setBounds(lastBounds);
    forceWindowsPaint(popupView);
  } catch {
    /* */
  }
}

export function getOutboundConfirmPlatform(): ConfirmPlatform {
  return lastPlatform;
}

export function initOutboundConfirmPopup(opts: {
  getMainWindow: () => BrowserWindow | null;
  resolveHostChrome?: () => Promise<ConfirmChromePalette | null>;
  /** @deprecated use resolveHostChrome */
  resolveHostTheme?: () => Promise<HxWebTheme>;
}): void {
  getMainWindow = opts.getMainWindow;
  if (opts.resolveHostChrome) {
    resolveHostChrome = opts.resolveHostChrome;
  } else if (opts.resolveHostTheme) {
    const legacy = opts.resolveHostTheme;
    resolveHostChrome = async () => {
      const mode = await legacy();
      return resolveConfirmChromePalette({ platform: lastPlatform, mode });
    };
  } else {
    resolveHostChrome = null;
  }
  if (ipcWired) return;
  ipcWired = true;

  ipcMain.handle("hx:outbound-confirm:open", (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const b = p.bounds && typeof p.bounds === "object" ? (p.bounds as Record<string, unknown>) : {};
    const snap = p.snap as OutboundConfirmOverlaySnap;
    const result = openOutboundConfirmPopup({
      bounds: {
        x: typeof b.x === "number" ? b.x : lastBounds.x,
        y: typeof b.y === "number" ? b.y : lastBounds.y,
        width: typeof b.width === "number" ? b.width : lastBounds.width,
        height: typeof b.height === "number" ? b.height : lastBounds.height
      },
      snap: snap || {
        send: { text: "", lang_label: "—", loading: true, error: null },
        verify: { text: "", lang_label: "—", loading: true, error: null }
      },
      platform: normalizePlatform(p.platform)
    });
    return result;
  });

  ipcMain.handle("hx:outbound-confirm:update", (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const b = p.bounds && typeof p.bounds === "object" ? (p.bounds as Record<string, unknown>) : null;
    return updateOutboundConfirmPopup({
      bounds: b
        ? {
            x: typeof b.x === "number" ? b.x : lastBounds.x,
            y: typeof b.y === "number" ? b.y : lastBounds.y,
            width: typeof b.width === "number" ? b.width : lastBounds.width,
            height: typeof b.height === "number" ? b.height : lastBounds.height
          }
        : undefined,
      snap: p.snap as OutboundConfirmOverlaySnap,
      platform: p.platform != null ? normalizePlatform(p.platform) : undefined
    });
  });

  ipcMain.handle("hx:outbound-confirm:close", () => {
    closeOutboundConfirmPopup();
    return { ok: true };
  });

  ipcMain.on("hx:outbound-confirm:dismiss", () => {
    if (Date.now() - openedAtMs < DISMISS_GUARD_MS) return;
    destroyPopup();
    try {
      getMainWindow?.()?.webContents.send("hx:wa:outbound-translate-preview-dismiss");
      getMainWindow?.()?.webContents.send("hx:tg:outbound-translate-preview-dismiss");
    } catch {
      /* */
    }
  });

  ipcMain.on("hx:outbound-confirm:action", (_e, payload: unknown) => {
    try {
      getMainWindow?.()?.webContents.send("hx:outbound-confirm:action", payload);
    } catch {
      /* */
    }
  });
}
