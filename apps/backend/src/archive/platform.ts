/** 归档来源平台：WhatsApp / Telegram / 内部 IM 共用 archived_* 表，靠 platform 区分。 */
export const ARCHIVE_PLATFORM_WHATSAPP = "whatsapp";
export const ARCHIVE_PLATFORM_TELEGRAM = "telegram";
export const ARCHIVE_PLATFORM_IM = "im";

export type ExternalArchivePlatform = typeof ARCHIVE_PLATFORM_WHATSAPP | typeof ARCHIVE_PLATFORM_TELEGRAM;

/** 桌面外联归档浏览：按平台精确过滤（不含 IM）。 */
export function externalBrowsePlatformWhere(
  platform?: string | null
): { platform: ExternalArchivePlatform } {
  if (platform === ARCHIVE_PLATFORM_TELEGRAM) return { platform: ARCHIVE_PLATFORM_TELEGRAM };
  return { platform: ARCHIVE_PLATFORM_WHATSAPP };
}

export function parseExternalArchivePlatform(raw: string | undefined): ExternalArchivePlatform | null {
  if (raw === ARCHIVE_PLATFORM_WHATSAPP || raw === ARCHIVE_PLATFORM_TELEGRAM) return raw;
  return null;
}