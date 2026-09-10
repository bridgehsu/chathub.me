import { createContext, useContext } from "react";
import type { UiLocale } from "./localePreference.js";
import { getLocale } from "./localePreference.js";

/** App / Shell 订阅后切换语言会重渲染；勿 remount 整树。 */
export const I18nLocaleContext = createContext<UiLocale>(getLocale());

export function useLocale(): UiLocale {
  return useContext(I18nLocaleContext);
}
