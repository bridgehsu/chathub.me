/**
 * 主题设置悬浮层：独立 WebContentsView，叠在 WA/TG 之上，不移动聊天 bounds。
 */
import { WebContentsView, ipcMain, type BrowserWindow } from "electron";
import path from "node:path";

export type ThemePopupTheme = "light" | "dark";

type OpenInput = {
  x: number;
  y: number;
  theme: ThemePopupTheme;
  width?: number;
  height?: number;
};

let popupView: WebContentsView | null = null;
let getMainWindow: (() => BrowserWindow | null) | null = null;
let onPick: ((theme: ThemePopupTheme) => void) | null = null;
let ipcWired = false;

function preloadPath(): string {
  return path.join(__dirname, "theme-popup-preload.js");
}

function buildPopupHtml(input: OpenInput): string {
  const theme = input.theme === "light" ? "light" : "dark";
  const left = Math.max(8, Math.round(input.x));
  const top = Math.max(8, Math.round(input.y));
  const isLight = theme === "light";
  const bg = isLight ? "#ffffff" : "#1a2332";
  const border = isLight ? "#ebeef1" : "#2d3a4f";
  const text = isLight ? "#1d2129" : "#e7ecf3";
  const muted = isLight ? "#86909c" : "#8b9bb4";
  const hover = isLight ? "#f2f3f5" : "#243044";
  const active = isLight ? "#e8f3ff" : "#243b5c";
  const shadow = isLight ? "0 8px 24px rgba(29,33,41,.12)" : "0 12px 32px rgba(0,0,0,.45)";

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${theme}">
<head>
  <meta charset="UTF-8" />
  <style>
    html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    #backdrop { position: fixed; inset: 0; background: transparent; }
    #menu {
      position: fixed; left: ${left}px; top: ${top}px; width: 168px;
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
  <div id="backdrop"></div>
  <div id="menu" role="menu" aria-label="主题设置">
    <div class="title">外观主题</div>
    <button type="button" data-theme="light" class="${theme === "light" ? "is-active" : ""}" role="menuitemradio" aria-checked="${theme === "light"}">
      <span class="swatch swatch-light" aria-hidden="true"></span>白色主题
    </button>
    <button type="button" data-theme="dark" class="${theme === "dark" ? "is-active" : ""}" role="menuitemradio" aria-checked="${theme === "dark"}">
      <span class="swatch swatch-dark" aria-hidden="true"></span>黑色主题
    </button>
  </div>
  <script>
    document.getElementById("backdrop").addEventListener("mousedown", function(e) {
      e.preventDefault();
      window.hxThemePopup && window.hxThemePopup.dismiss();
    });
    document.querySelectorAll("button[data-theme]").forEach(function(btn) {
      btn.addEventListener("click", function() {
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

function destroyPopupView(): void {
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
}

export function closeThemeSettingsPopup(): void {
  destroyPopupView();
}

export function openThemeSettingsPopup(input: OpenInput): { ok: boolean; error?: string } {
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return { ok: false, error: "no_window" };

  destroyPopupView();

  const content = win.getContentSize();
  const width = Math.max(1, Math.round(input.width || content[0] || 1));
  const height = Math.max(1, Math.round(input.height || content[1] || 1));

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
  try {
    view.setBackgroundColor("#00000000");
  } catch {
    /* ignore */
  }
  view.setBounds({ x: 0, y: 0, width, height });
  view.setVisible(true);

  try {
    win.contentView.addChildView(view);
  } catch {
    destroyPopupView();
    return { ok: false, error: "add_child_failed" };
  }

  const html = buildPopupHtml({
    ...input,
    x: Math.min(Math.max(8, input.x), Math.max(8, width - 176)),
    y: Math.min(Math.max(8, input.y), Math.max(8, height - 140))
  });
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  void view.webContents.loadURL(url).catch(() => {
    destroyPopupView();
  });

  return { ok: true };
}

/** 主窗口尺寸变化时铺满，并重新置顶以免被 WA/TG 盖住。 */
export function relayoutThemeSettingsPopup(): void {
  if (!popupView || popupView.webContents.isDestroyed()) return;
  const win = getMainWindow?.() ?? null;
  if (!win || win.isDestroyed()) return;
  const content = win.getContentSize();
  try {
    popupView.setBounds({
      x: 0,
      y: 0,
      width: Math.max(1, content[0] || 1),
      height: Math.max(1, content[1] || 1)
    });
    try {
      win.contentView.removeChildView(popupView);
      win.contentView.addChildView(popupView);
    } catch {
      /* ignore */
    }
  } catch {
    /* ignore */
  }
}

export function initThemeSettingsPopup(opts: {
  getMainWindow: () => BrowserWindow | null;
  onPick: (theme: ThemePopupTheme) => void;
}): void {
  getMainWindow = opts.getMainWindow;
  onPick = opts.onPick;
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
    relayoutThemeSettingsPopup();
    return { ok: true };
  });

  ipcMain.on("hx:ui:theme-popup-pick", (_e, payload: unknown) => {
    const themeRaw =
      payload && typeof payload === "object" && typeof (payload as { theme?: unknown }).theme === "string"
        ? String((payload as { theme: string }).theme)
        : "";
    const theme: ThemePopupTheme = themeRaw === "light" ? "light" : "dark";
    closeThemeSettingsPopup();
    try {
      onPick?.(theme);
    } catch {
      /* ignore */
    }
  });

  ipcMain.on("hx:ui:theme-popup-dismiss", () => {
    closeThemeSettingsPopup();
  });
}
