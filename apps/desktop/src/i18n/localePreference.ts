export type UiLocale = "zh" | "en";

const STORAGE_KEY = "hx_ui_locale";
const listeners = new Set<(locale: UiLocale) => void>();

function isUiLocale(value: unknown): value is UiLocale {
  return value === "zh" || value === "en";
}

export function getLocale(): UiLocale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isUiLocale(raw)) return raw;
  } catch {
    /* ignore */
  }
  return "zh";
}

export function setLocale(locale: UiLocale): UiLocale {
  const next: UiLocale = isUiLocale(locale) ? locale : "zh";
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  try {
    document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
  } catch {
    /* ignore */
  }
  listeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      /* ignore */
    }
  });
  void window.hx?.ui?.setLocale?.(next);
  return next;
}

export function subscribeLocale(cb: (locale: UiLocale) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function applyDocumentLocale(locale: UiLocale = getLocale()): void {
  try {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  } catch {
    /* ignore */
  }
}
