/**
 * 主题设置悬浮层：独立 WebContentsView，叠在 WA/TG 之上。
 * 仅覆盖菜单矩形（非整窗），避免首击落在 backdrop 上被立刻关掉；不周期性卸挂以免闪烁。
 */
import { WebContentsView, ipcMain, type BrowserWindow } from "electron";
import path from "node:path";
import { et, getUiLocale } from "./ui-locale.js";

export type ThemePopupTheme = "light" | "dark";

type OpenInput = {
  x: number;
  y: number;
  theme: ThemePopupTheme;
  width?: number;
  height?: number;
};

const MENU_W = 168;
const MENU_H = 148;
/** 打开后忽略 dismiss，避免打开瞬间同一次点击穿透关掉弹层 */
const DISMISS_GUARD_MS = 400;

let popupView: WebContentsView | null = null;
let getMainWindow: (() => BrowserWindow | null) | null = null;
let onPick: ((theme: ThemePopupTheme) => void) | null = null;
let onClosed: (() => void) | null = null;
let ipcWired = false;
let openedAtMs = 0;
let lastMenuPos = { x: 8, y: 8 };

function preloadPath(): string {
  return path.join(__dirname, "theme-popup-preload.js");
}

function notifyClosed(): void {
  try {
    onClosed?.();
  } catch {
    /* ignore */
  }
  try {
    getMainWindow?.()?.webContents.send("hx:ui:theme-popup-closed");
  } catch {
    /* ignore */
  }
}

function buildPopupHtml(input: { theme: ThemePopupTheme }): string {
  const theme = input.theme === "light" ? "light" : "dark";
  const isLight = theme === "light";
  const bg = isLight ? "#ffffff" : "#1a2332";
  const border = isLight ? "#ebeef1" : "#2d3a4f";
  const text = isLight ? "#1d2129" : "#e7ecf3";
  const muted = isLight ? "#86909c" : "#8b9bb4";
  const hover = isLight ? "#f2f3f5" : "#243044";
  const active = isLight ? "#e8f3ff" : "#243b5c";
  const shadow = isLight ? "0 8px 24px rgba(29,33,41,.12)" : "0 12px 32px rgba(0,0,0,.45)";

  return `<!DOCTYPE html>
<html lang="${getUiLocale() === "en" ? "en" : "zh-CN"}" data-theme="${theme}">
<head>
  <meta charset="UTF-8" />
  <style>
    html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    #menu {
      box-sizing: border-box; width: 100%; height: 100%;
      padding: 8px; border-radius: 10px; border: 1px solid ${border};
      background: ${bg}; color: ${text}; box-shadow: ${shadow};
      display: flex; flex-direction: column; gap: 4px;
    }
    .title { font-size: 12px; color: ${muted}; padding: 4px 6px 6px; }
    button {
      display: flex; align-items: center; gap: 8px; width: 100%;
      border: none; border-radius: 8px; background: transparent; color: inherit;
      font: inherit; padding: 8px 10px; cursor: pointer; text-align: left;
    }
    button:hover { background: ${hover}; }
    button.is-active { background: ${active}; }
    .swatch { width: 14px; height: 14px; border-radius: 4px; border: 1px solid ${border}; flex-shrink: 0; }
    .swatch-light { background: #f5f6f8; }
    .swatch-dark { background: #0f1419; }
  </style>
</head>
<body>
  <div id="menu" role="menu" aria-label="${et("主题设置")}">
    <div class="title">${et("外观主题")}</div>
    <button type="button" data-theme="light" class="${theme === "light" ? "is-active" : ""}" role="menuitemradio" aria-checked="${theme === "light"}">
      <span class="swatch swatch-light" aria-hidden="true"></span>${et("白色主题")}
    </button>
    <button type="button" data-theme="dark" class="${theme === "dark" ? "is-active" : ""}" role="menuitemradio" aria-checked="${theme === "dark"}">
      <span class="swatch swatch-dark" aria-hidden="true"></span>${et("黑色主题")}
    </button>
  </div>
  <script>
    document.querySelectorAll("button[data-theme]").forEach(function(btn) {
      btn.addEventListener("click", function(e) {
        e.stopPropagation();
        var t = btn.getAttribute("data-theme") === "light" ? "light" : "dark";
        window.hxThemePopup && window.hxThemePopup.pick(t);
      });
    });
    window.addEventListener("keydown", function(e) {
      if (e.key === "Escape") window.hxThemePopup && window.hxThemePopup.dismiss();
    });
  </script>
</body>
</html>`;
}

function destroyPopupView(opts?: { silent?: boolean }): void {
  if (!popupView) return;
  const view = popupView;
  popupView = null;
  try {
    const win = getMainWindow?.() ?? null;
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(view);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  try {
    if (!view.webContents.isDestroyed()) view.webContents.close();
  } catch {
    /* ignore */
  }
  if (!opts?.silent) notifyClosed();
}

export function closeThemeSettingsPopup(): void {
  destroyPopupView();
}

function clampMenuPos(x: number, y: number, winW: number, winH: number): { x: number; y: number } {
  return {
    x: Math.min(Math.max(8, Math.round(x)), Math.max(8, winW - MENU_W - 8)),
    y: Math.min(Math.max(8, Math.round(y)), Math.max(8, winH - MENU_H - 8))
  };
}

function raisePopupToTop(win: BrowserWindow, view: WebContentsView): void {
  try {
    const children = win.contentView.children ?? [];
    if (children.length && children[children.length - 1] === view) return;
    win.contentView.removeChildView(view);
    win.contentView.addChildView(view);
  } catch {
    try {
      win.contentView.addChildView(view);
    } catch {
      /* ignore */
    }
  }
}

export function openThemeSettingsPopup(input: OpenInput): { ok: boolean; error?: string } {
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return { ok: false, error: "no_window" };

  destroyPopupView({ silent: true });

  const content = win.getContentSize();
  const winW = Math.max(1, Math.round(content[0] || 1));
  const winH = Math.max(1, Math.round(content[1] || 1));
  const pos = clampMenuPos(input.x, input.y, winW, winH);
  lastMenuPos = pos;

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
    view.setBackgroundColor("#00000000");
  } catch {
    /* ignore */
  }
  view.setBounds({ x: pos.x, y: pos.y, width: MENU_W, height: MENU_H });
  view.setVisible(true);

  try {
    win.contentView.addChildView(view);
  } catch {
    destroyPopupView({ silent: true });
    return { ok: false, error: "add_child_failed" };
  }

  // 打开后再置顶一次（避免与 WA/TG 同帧抢层级），不做周期性卸挂
  queueMicrotask(() => {
    if (popupView === view && !view.webContents.isDestroyed()) raisePopupToTop(win, view);
  });

  const html = buildPopupHtml({ theme: input.theme === "light" ? "light" : "dark" });
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  void view.webContents.loadURL(url).catch(() => {
    destroyPopupView();
  });

  return { ok: true };
}

/** 窗口尺寸变化时只改 bounds，不卸挂（避免闪烁）。 */
export function relayoutThemeSettingsPopup(): void {
  if (!popupView || popupView.webContents.isDestroyed()) return;
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return;
  const content = win.getContentSize();
  const winW = Math.max(1, content[0] || 1);
  const winH = Math.max(1, content[1] || 1);
  const pos = clampMenuPos(lastMenuPos.x, lastMenuPos.y, winW, winH);
  lastMenuPos = pos;
  try {
    popupView.setBounds({ x: pos.x, y: pos.y, width: MENU_W, height: MENU_H });
  } catch {
    /* ignore */
  }
}

/** 仅在需要时置顶一次（不重建、不闪）。 */
export function raiseThemeSettingsPopup(): void {
  if (!popupView || popupView.webContents.isDestroyed()) return;
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return;
  raisePopupToTop(win, popupView);
}

export function initThemeSettingsPopup(opts: {
  getMainWindow: () => BrowserWindow | null;
  onPick: (theme: ThemePopupTheme) => void;
  onClosed?: () => void;
}): void {
  getMainWindow = opts.getMainWindow;
  onPick = opts.onPick;
  onClosed = opts.onClosed ?? null;
  if (ipcWired) return;
  ipcWired = true;

  ipcMain.handle("hx:ui:theme-popup-open", (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const x = typeof p.x === "number" ? p.x : 0;
    const y = typeof p.y === "number" ? p.y : 0;
    const theme: ThemePopupTheme = p.theme === "light" ? "light" : "dark";
    const width = typeof p.width === "number" ? p.width : undefined;
    const height = typeof p.height === "number" ? p.height : undefined;
    return openThemeSettingsPopup({ x, y, theme, width, height });
  });

  ipcMain.handle("hx:ui:theme-popup-close", () => {
    closeThemeSettingsPopup();
    return { ok: true };
  });

  ipcMain.handle("hx:ui:theme-popup-raise", () => {
    raiseThemeSettingsPopup();
    return { ok: true };
  });

  ipcMain.on("hx:ui:theme-popup-pick", (_e, payload: unknown) => {
    const themeRaw =
      payload && typeof payload === "object" && typeof (payload as { theme?: unknown }).theme === "string"
        ? String((payload as { theme: string }).theme)
        : "";
    const theme: ThemePopupTheme = themeRaw === "light" ? "light" : "dark";
    destroyPopupView({ silent: true });
    try {
      onPick?.(theme);
    } catch {
      /* ignore */
    }
  });

  ipcMain.on("hx:ui:theme-popup-dismiss", () => {
    if (Date.now() - openedAtMs < DISMISS_GUARD_MS) return;
    closeThemeSettingsPopup();
  });
}
