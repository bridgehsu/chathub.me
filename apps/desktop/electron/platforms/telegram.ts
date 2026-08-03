import type { PlatformPlugin } from "./types.js";

/** Telegram Web K 版：相对 /a/ 更稳定，选择器以 .bubble / data-mid 为主。 */
export const telegramPlugin: PlatformPlugin = {
  id: "telegram",
  label: "Telegram",
  enabledEnvKey: "HX_TG_ENABLED",
  url: "https://web.telegram.org/k/",
  partitionPrefix: "persist:hx-telegram-",
  preloadFileName: "tg-preload.js"
};
