import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@hx/ui/ui.css";
import "./app.css";
import { App } from "./app/App";
import { applyAdminTheme, getAdminTheme } from "./theme/adminThemePreference";
import {
  applyDocumentLocale,
  getLocale,
  subscribeLocale,
  type UiLocale,
} from "./i18n/localePreference.js";
import { I18nLocaleContext } from "./i18n/I18nContext.js";

applyAdminTheme(getAdminTheme());
applyDocumentLocale(getLocale());

/** 切换语言只更新 context，触发重渲染；不要 remount App。 */
function LocaleRoot() {
  const [locale, setLocaleState] = useState<UiLocale>(() => getLocale());
  useEffect(
    () =>
      subscribeLocale((next) => {
        setLocaleState(next);
        applyDocumentLocale(next);
        applyAdminTheme(getAdminTheme());
      }),
    []
  );
  return (
    <I18nLocaleContext.Provider value={locale}>
      <App />
    </I18nLocaleContext.Provider>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <LocaleRoot />
  </StrictMode>
);
