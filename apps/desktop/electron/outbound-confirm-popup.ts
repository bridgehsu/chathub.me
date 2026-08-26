/**
 * 译发确认浮层：独立 WebContentsView，叠在 WA/TG 之上（不压缩原生聊天区）。
 * 无暗色遮罩；仅覆盖确认条矩形。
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
const DISMISS_GUARD_MS = 350;

function preloadPath(): string {
  return path.join(__dirname, "outbound-confirm-preload.js");
}

function destroyPopup(opts?: { silent?: boolean }): void {
  if (!popupView) return;
  const view = popupView;
  popupView = null;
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
  html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;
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
      <section class="box" data-role="send">
        <div class="label">发送语<span class="pill">${escapeHtml(send.lang_label)}</span></div>
        <textarea id="ta-send" ${send.loading || send.sending ? "disabled" : ""}>${escapeHtml(send.text)}</textarea>
        ${send.error ? `<div class="err">${escapeHtml(send.error)}</div>` : ""}
        <div class="actions">
          <button type="button" class="btn btn-secondary" data-act="to-verify" ${
            send.loading || send.sending || !String(send.text || "").trim() ? "disabled" : ""
          }>${send.loading ? "翻译中…" : "翻译为回译"}</button>
          <button type="button" class="btn btn-primary" data-act="send" ${sendDisabled ? "disabled" : ""}>${
            send.sending ? "发送中…" : "发送"
          }</button>
        </div>
      </section>
      <div class="link" aria-hidden>⇄</div>
      <section class="box" data-role="verify">
        <div class="label">回译校对<span class="pill">${escapeHtml(verify.lang_label)}</span></div>
        <textarea id="ta-verify" ${verify.loading || send.sending ? "disabled" : ""}>${escapeHtml(verify.text)}</textarea>
        ${verify.error ? `<div class="err">${escapeHtml(verify.error)}</div>` : ""}
        <div class="actions">
          <button type="button" class="btn btn-secondary" data-act="to-send" ${
            verify.loading || send.sending || !String(verify.text || "").trim() ? "disabled" : ""
          }>${verify.loading ? "翻译中…" : "翻译为发送语"}</button>
        </div>
      </section>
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
  const y = Math.max(8, Math.min(Math.round(bounds.y), ch - height - 8));
  return { x, y, width, height };
}

function scheduleRaise(win: BrowserWindow, view: WebContentsView): void {
  const bump = (): void => {
    if (popupView !== view || view.webContents.isDestroyed() || win.isDestroyed()) return;
    raiseToTop(win, view);
    try {
      view.setVisible(true);
    } catch {
      /* */
    }
  };
  queueMicrotask(bump);
  try {
    view.webContents.once("did-finish-load", () => {
      bump();
      // Windows：WA/TG 视图偶发同帧抢层级，延迟再顶一次
      setTimeout(bump, 80);
      setTimeout(bump, 240);
    });
  } catch {
    setTimeout(bump, 80);
  }
}

export function openOutboundConfirmPopup(input: {
  bounds: Bounds;
  snap: OutboundConfirmOverlaySnap;
}): { ok: boolean; error?: string } {
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return { ok: false, error: "no_window" };

  destroyPopup({ silent: true });
  lastBounds = clampBoundsToWindow(win, {
    x: Math.round(input.bounds.x),
    y: Math.round(input.bounds.y),
    width: Math.round(input.bounds.width),
    height: Math.round(input.bounds.height)
  });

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
    // Windows 上全透明 WebContentsView 常不绘制；用不透明底色对齐面板
    view.setBackgroundColor("#1a2332");
  } catch {
    /* */
  }
  view.setBounds(lastBounds);
  view.setVisible(true);
  try {
    win.contentView.addChildView(view);
  } catch {
    destroyPopup({ silent: true });
    return { ok: false, error: "add_child_failed" };
  }
  scheduleRaise(win, view);

  const html = buildHtml(input.snap);
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  void view.webContents.loadURL(url).catch(() => destroyPopup());
  return { ok: true };
}

export function updateOutboundConfirmPopup(input: {
  bounds?: Bounds;
  snap: OutboundConfirmOverlaySnap;
}): { ok: boolean; error?: string } {
  if (!popupView || popupView.webContents.isDestroyed()) {
    return openOutboundConfirmPopup({
      bounds: input.bounds || lastBounds,
      snap: input.snap
    });
  }
  const win = getMainWindow?.() ?? null;
  if (input.bounds) {
    lastBounds = win && !win.isDestroyed()
      ? clampBoundsToWindow(win, {
          x: Math.round(input.bounds.x),
          y: Math.round(input.bounds.y),
          width: Math.round(input.bounds.width),
          height: Math.round(input.bounds.height)
        })
      : {
          x: Math.max(0, Math.round(input.bounds.x)),
          y: Math.max(0, Math.round(input.bounds.y)),
          width: Math.max(280, Math.round(input.bounds.width)),
          height: Math.max(160, Math.round(input.bounds.height))
        };
    try {
      popupView.setBounds(lastBounds);
    } catch {
      /* */
    }
  }
  const html = buildHtml(input.snap);
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  void popupView.webContents.loadURL(url).catch(() => undefined);
  if (win && !win.isDestroyed()) raiseToTop(win, popupView);
  return { ok: true };
}

export function closeOutboundConfirmPopup(): void {
  destroyPopup();
}

export function relayoutOutboundConfirmPopup(): void {
  if (!popupView || popupView.webContents.isDestroyed()) return;
  try {
    popupView.setBounds(lastBounds);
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
    return openOutboundConfirmPopup({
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
