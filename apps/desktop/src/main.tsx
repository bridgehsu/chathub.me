import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@hx/ui/ui.css";
import "./app.css";
import { App } from "./app/App";
import { applyChromeTheme, getChromeTheme } from "./theme/chromeThemePreference";
import { applyUiTheme, getUiTheme, setUiTheme } from "./theme/themePreference";
import {
  applyDocumentLocale,
  getLocale,
  setLocale,
  subscribeLocale,
  type UiLocale
} from "./i18n/localePreference";
import { I18nLocaleContext } from "./i18n/I18nContext";

// 首屏前应用主题：内容区仍用深色 token；外壳配色单独应用。
applyUiTheme(getUiTheme());
applyChromeTheme(getChromeTheme());
applyDocumentLocale(getLocale());
// 同步主进程注入层文案语言（主进程仅内存态，每次启动由渲染进程推送）。
setLocale(getLocale());

// 主题弹层选择后：写本地偏好并通知壳层（主进程已在 pick 时 applyPreferredTheme）
window.hx?.ui?.onThemePicked?.((theme) => {
  setUiTheme(theme);
  window.dispatchEvent(new CustomEvent("hx-ui-theme-changed", { detail: { theme } }));
});

function reportRendererFailure(type: "renderer_exception" | "renderer_rejection", value: unknown): void {
  const error = value instanceof Error ? value : undefined;
  // Do not send Error.message: application/user content may be embedded in it.
  void window.hx?.crash?.record({ type, error_name: error?.name || "RendererError", stack: error?.stack });
}

window.addEventListener("error", (event) => reportRendererFailure("renderer_exception", event.error));
window.addEventListener("unhandledrejection", (event) => reportRendererFailure("renderer_rejection", event.reason));

/** 切换语言只更新 context，触发重渲染；不要 remount App（会重置主题视觉与会话态）。 */
function LocaleRoot() {
  const [locale, setLocaleState] = useState<UiLocale>(() => getLocale());
  useEffect(
    () =>
      subscribeLocale((next) => {
        setLocaleState(next);
        applyDocumentLocale(next);
        // 保险：语言切换后再次写回外壳配色，防止个别路径清掉 CSS 变量
        applyChromeTheme(getChromeTheme());
        applyUiTheme(getUiTheme());
      }),
    []
  );
  return (
    <I18nLocaleContext.Provider value={locale}>
      <App />
    </I18nLocaleContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LocaleRoot />
  </StrictMode>
);
