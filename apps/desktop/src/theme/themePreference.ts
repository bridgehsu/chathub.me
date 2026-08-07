export type HxUiTheme = "light" | "dark";

const STORAGE_KEY = "hx_ui_theme";
const listeners = new Set<(theme: HxUiTheme) => void>();

function isTheme(value: unknown): value is HxUiTheme {
  return value === "light" || value === "dark";
}

/** 读取本地主题偏好；默认深色星空。 */
export function getUiTheme(): HxUiTheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isTheme(raw)) return raw;
  } catch {
    /* ignore */
  }
  return "dark";
}

/** 应用到 document（须在首屏渲染前调用一次）。 */
export function applyUiTheme(theme: HxUiTheme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export function setUiTheme(theme: HxUiTheme): void {
  applyUiTheme(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* ignore */
  }
  listeners.forEach((cb) => {
    try {
      cb(theme);
    } catch {
      /* ignore */
    }
  });
}

export function subscribeUiTheme(cb: (theme: HxUiTheme) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
