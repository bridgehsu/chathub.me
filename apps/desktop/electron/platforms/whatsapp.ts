import type { PlatformPlugin } from "./types.js";

export const whatsappPlugin: PlatformPlugin = {
  id: "whatsapp",
  label: "WhatsApp",
  enabledEnvKey: "HX_WA_ENABLED",
  url: "https://web.whatsapp.com",
  partitionPrefix: "persist:hx-whatsapp-",
  preloadFileName: "wa-preload.js"
};
