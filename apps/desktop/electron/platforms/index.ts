import type { DesktopImPlatform, PlatformPlugin } from "./types.js";
import { isPlatformEnabled } from "./types.js";
import { telegramPlugin } from "./telegram.js";
import { whatsappPlugin } from "./whatsapp.js";

export type { DesktopImPlatform, PlatformPlugin } from "./types.js";
export { isPlatformEnabled, partitionFor } from "./types.js";
export { telegramPlugin } from "./telegram.js";
export { whatsappPlugin } from "./whatsapp.js";

const REGISTRY: Record<DesktopImPlatform, PlatformPlugin> = {
  whatsapp: whatsappPlugin,
  telegram: telegramPlugin
};

export function getPlatformPlugin(platform: string | undefined | null): PlatformPlugin {
  if (platform === "telegram") return REGISTRY.telegram;
  return REGISTRY.whatsapp;
}

export function listEnabledPlatformPlugins(): PlatformPlugin[] {
  return Object.values(REGISTRY).filter(isPlatformEnabled);
}
