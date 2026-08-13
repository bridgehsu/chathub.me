import {
  CHROME_THEMES,
  DEFAULT_CHROME_THEME_ID,
  getChromeThemeById,
  type ChromeThemeId,
  type ChromeThemeScheme
} from "./chromeThemes.js";

const STORAGE_KEY = "hx_chrome_theme";
const listeners = new Set<(scheme: ChromeThemeScheme) => void>();

function isChromeThemeId(value: unknown): value is ChromeThemeId {
  return typeof value === "string" && CHROME_THEMES.some((t) => t.id === value);
}

/** 仅改外壳（顶栏 / 侧栏 / 抽屉），不改聊天 WebView 主题。 */
export function applyChromeTheme(scheme: ChromeThemeScheme): void {
  const root = document.documentElement;
  root.dataset.chromeTheme = scheme.id;
  root.style.setProperty("--hx-chrome-topbar-bg", scheme.topBar);
  root.style.setProperty("--hx-chrome-sidebar-bg", scheme.sidebar);
  root.style.setProperty("--hx-topbar-bg", scheme.topBar);
  root.style.setProperty("--hx-rail-bg", scheme.sidebar);
  root.style.setProperty("--hx-toolbar-bg", scheme.sidebar);
  root.style.setProperty("--hx-env-bg", scheme.sidebar);
  root.style.setProperty("--hx-drawer-bg", scheme.sidebar);
}

export function getChromeTheme(): ChromeThemeScheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isChromeThemeId(raw)) return getChromeThemeById(raw);
  } catch {
    /* ignore */
  }
  return getChromeThemeById(DEFAULT_CHROME_THEME_ID);
}

export function setChromeTheme(id: ChromeThemeId): ChromeThemeScheme {
  const scheme = getChromeThemeById(id);
  applyChromeTheme(scheme);
  try {
    localStorage.setItem(STORAGE_KEY, scheme.id);
  } catch {
    /* ignore */
  }
  listeners.forEach((cb) => {
    try {
      cb(scheme);
    } catch {
      /* ignore */
    }
  });
  return scheme;
}

export function subscribeChromeTheme(cb: (scheme: ChromeThemeScheme) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
