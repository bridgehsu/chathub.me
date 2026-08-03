/** 桌面 IM 平台插件契约（Phase 0）。WA/TG 各自实现 url/分区/preload。 */

export type DesktopImPlatform = "whatsapp" | "telegram";

export interface PlatformPlugin {
  id: DesktopImPlatform;
  label: string;
  /** 特性开关环境变量名，缺省或非 "0" 为启用 */
  enabledEnvKey: string;
  url: string;
  partitionPrefix: string;
  /** dist-electron 下 preload 文件名（含 .js） */
  preloadFileName: string;
}

export function isPlatformEnabled(plugin: PlatformPlugin): boolean {
  return process.env[plugin.enabledEnvKey] !== "0";
}

export function partitionFor(plugin: PlatformPlugin, environmentHash: string): string {
  return `${plugin.partitionPrefix}${environmentHash}`;
}
