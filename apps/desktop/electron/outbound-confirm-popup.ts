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
import type { OutboundConfirmOverlaySnap } from "./wa-send-guard.js";

type Bounds = { x: number; y: number; width: number; height: number };

let popupView: WebContentsView | null = null;
let getMainWindow: (() => BrowserWindow | null) | null = null;
let ipcWired = false;
let lastBounds: Bounds = { x: 40, y: 200, width: 640, height: 220 };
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

function buildHtml(snap: OutboundConfirmOverlaySnap): string {
  const send = snap.send || { text: "", lang_label: "—", loading: false, error: null };
  const verify = snap.verify || { text: "", lang_label: "—", loading: false, error: null };
  const banner = snap.banner_error
    ? `<div class="banner">${escapeHtml(snap.banner_error)}</div>`
    : "";
  const sendDisabled =
    send.loading || send.sending || send.can_send === false || !String(send.text || "").trim();
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"/>
<style>
  html,body{margin:0;width:100%;height:100%;background:#1a2332;overflow:hidden;
    font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;}
  .panel{box-sizing:border-box;height:100%;display:flex;flex-direction:column;
    background:#1a2332;color:#e7ecf3;border:1px solid #2d3a4f;border-radius:12px;
    box-shadow:0 12px 32px rgba(0,0,0,.45);overflow:hidden;}
  .head{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #2d3a4f;flex-shrink:0;}
  .title{flex:1;font-weight:600;font-size:13px;}
  .btn{border:0;border-radius:8px;padding:6px 10px;cursor:pointer;font:inherit;}
  .btn-ghost{background:transparent;color:#8b9bb4;}
  .btn-primary{background:#1fd18e;color:#062016;font-weight:600;}
  .btn-secondary{background:#243044;color:#e7ecf3;}
  .btn:disabled{opacity:.5;cursor:not-allowed;}
  .body{padding:10px;display:flex;flex-direction:column;gap:8px;min-height:0;flex:1;overflow:auto;}
  .banner{color:#fca5a5;font-size:12px;}
  .row{display:flex;align-items:stretch;gap:8px;}
  .box{flex:1;min-width:0;border:1px solid #2d3a4f;border-radius:10px;background:#121a26;padding:8px;display:flex;flex-direction:column;gap:6px;}
  .label{display:flex;align-items:center;gap:6px;color:#8b9bb4;font-size:12px;}
  .pill{border:1px solid #2d3a4f;border-radius:999px;padding:1px 7px;font-size:11px;}
  textarea{width:100%;min-height:64px;resize:vertical;box-sizing:border-box;border-radius:8px;
    border:1px solid #2d3a4f;background:#0f1419;color:#e7ecf3;padding:8px;font:inherit;}
  .err{color:#fca5a5;font-size:12px;}
  .actions{display:flex;gap:6px;flex-wrap:wrap;}
  .link{align-self:center;color:#8b9bb4;font-size:16px;flex:0 0 auto;padding:0 2px;}
</style></head><body>
<div class="panel" role="dialog" aria-label="确认发送翻译内容">
  <div class="head">
    <div class="title">确认发送翻译内容</div>
    <button type="button" class="btn btn-ghost" data-act="cancel">取消</button>
    <button type="button" class="btn btn-ghost" data-act="dismiss" aria-label="关闭">✕</button>
  </div>
  <div class="body">
    ${banner}
    <div class="row">
      <div class="box">
        <div class="label"><span>发送语</span><span class="pill">${escapeHtml(send.lang_label || "—")}</span></div>
        <textarea id="ta-send"${send.loading || send.sending ? " disabled" : ""}>${escapeHtml(send.text || "")}</textarea>
        ${send.error ? `<div class="err">${escapeHtml(send.error)}</div>` : ""}
        <div class="actions">
          <button type="button" class="btn btn-secondary" data-act="to-verify" ${send.loading || send.sending ? "disabled" : ""}>→ 回译</button>
          <button type="button" class="btn btn-primary" data-act="send" ${sendDisabled ? "disabled" : ""}>${send.sending ? "发送中…" : "发送"}</button>
        </div>
      </div>
      <div class="link">↔</div>
      <div class="box">
        <div class="label"><span>回译校验</span><span class="pill">${escapeHtml(verify.lang_label || "—")}</span></div>
        <textarea id="ta-verify"${verify.loading ? " disabled" : ""}>${escapeHtml(verify.text || "")}</textarea>
        ${verify.error ? `<div class="err">${escapeHtml(verify.error)}</div>` : ""}
        <div class="actions">
          <button type="button" class="btn btn-secondary" data-act="to-send" ${verify.loading ? "disabled" : ""}>← 写回发送语</button>
        </div>
      </div>
    </div>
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

function loadPopupHtmlNow(view: WebContentsView, snap: OutboundConfirmOverlaySnap, win: BrowserWindow): void {
  const seq = ++loadSeq;
  const html = buildHtml(snap);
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
}

/** 合并短时间内多次 sync（译发链 placeholder→译文→回译），避免首帧 reveal 被后续 load 取消。 */
function scheduleLoadPopupHtml(
  view: WebContentsView,
  snap: OutboundConfirmOverlaySnap,
  win: BrowserWindow
): void {
  pendingLoadSnap = snap;
  if (pendingLoadTimer) clearTimeout(pendingLoadTimer);
  pendingLoadTimer = setTimeout(() => {
    pendingLoadTimer = null;
    const latest = pendingLoadSnap;
    pendingLoadSnap = null;
    if (!latest || popupView !== view || view.webContents.isDestroyed() || win.isDestroyed()) return;
    loadPopupHtmlNow(view, latest, win);
  }, LOAD_DEBOUNCE_MS);
}

export function openOutboundConfirmPopup(input: {
  bounds: Bounds;
  snap: OutboundConfirmOverlaySnap;
}): { ok: boolean; error?: string; reused?: boolean; bounds?: Bounds } {
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return { ok: false, error: "no_window" };

  lastBounds = clampBoundsToWindow(win, {
    x: Math.round(input.bounds.x),
    y: Math.round(input.bounds.y),
    width: Math.round(input.bounds.width),
    height: Math.round(input.bounds.height)
  });

  // 已有浮层：只更新，禁止 destroy 重建（Windows 首次绘制竞态根因）
  if (popupView && !popupView.webContents.isDestroyed()) {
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
    view.setBackgroundColor("#1a2332");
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
}): { ok: boolean; error?: string; reused?: boolean; bounds?: Bounds } {
  if (!popupView || popupView.webContents.isDestroyed()) {
    return openOutboundConfirmPopup({
      bounds: input.bounds || lastBounds,
      snap: input.snap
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

export function initOutboundConfirmPopup(opts: {
  getMainWindow: () => BrowserWindow | null;
}): void {
  getMainWindow = opts.getMainWindow;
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
      }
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
      snap: p.snap as OutboundConfirmOverlaySnap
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
