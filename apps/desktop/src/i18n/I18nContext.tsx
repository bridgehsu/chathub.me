import { createContext, useContext } from "react";
import type { UiLocale } from "./localePreference.js";
import { getLocale } from "./localePreference.js";

/** App 消费此 context 后，切换语言会重渲染子树，而不会 remount（避免样式/会话状态被重置）。 */
export const I18nLocaleContext = createContext<UiLocale>(getLocale());

export function useLocale(): UiLocale {
  return useContext(I18nLocaleContext);
}
