import { getLocale } from "./localePreference.js";
import { EN_MESSAGES } from "./messages/en.js";

/** 以中文原文为 key；英文模式查对照表，缺省回退中文。支持 `{name}` 插值。 */
export function t(zh: string, vars?: Record<string, string | number>): string {
  const locale = getLocale();
  let out = locale === "en" ? EN_MESSAGES[zh] ?? zh : zh;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.split(`{${k}}`).join(String(v));
    }
  }
  return out;
}
