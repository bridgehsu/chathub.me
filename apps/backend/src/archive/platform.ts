/** 归档来源平台：WhatsApp / Telegram / 内部 IM 共用 archived_* 表，靠 platform 区分。 */
export const ARCHIVE_PLATFORM_WHATSAPP = "whatsapp";
export const ARCHIVE_PLATFORM_TELEGRAM = "telegram";
export const ARCHIVE_PLATFORM_IM = "im";

export type ExternalArchivePlatform = typeof ARCHIVE_PLATFORM_WHATSAPP | typeof ARCHIVE_PLATFORM_TELEGRAM;

/**
 * 指纹前缀是平台真源（桌面端约定）：
 * - WhatsApp: wa:
 * - Telegram: tg:
 * - IM: im:
 * platform 列可能被误标，浏览过滤必须以指纹为准。
 */
export function platformFromFingerprint(fingerprint: string): string | null {
  const fp = String(fingerprint || "");
  if (fp.startsWith("tg:")) return ARCHIVE_PLATFORM_TELEGRAM;
  if (fp.startsWith("im:")) return ARCHIVE_PLATFORM_IM;
  if (fp.startsWith("wa:")) return ARCHIVE_PLATFORM_WHATSAPP;
  return null;
}

/** 入库纠偏：优先指纹前缀，其次客户端声明，默认 whatsapp。 */
export function normalizeArchivePlatform(fingerprint: string, claimed?: string | null): string {
  return platformFromFingerprint(fingerprint) || claimed || ARCHIVE_PLATFORM_WHATSAPP;
}

/**
 * 桌面外联归档浏览：按指纹前缀精确区分 WA/TG（避免 platform 列误标导致串台）。
 */
export function externalBrowsePlatformWhere(platform?: string | null): Record<string, unknown> {
  if (platform === ARCHIVE_PLATFORM_TELEGRAM) {
    return { fingerprint: { startsWith: "tg:" } };
  }
  // WhatsApp：排除 TG/IM 指纹，并排除 platform=im
  return {
    AND: [
      { platform: { not: ARCHIVE_PLATFORM_IM } },
      { NOT: { fingerprint: { startsWith: "tg:" } } },
      { NOT: { fingerprint: { startsWith: "im:" } } }
    ]
  };
}

export function parseExternalArchivePlatform(raw: string | undefined): ExternalArchivePlatform | null {
  if (raw === ARCHIVE_PLATFORM_WHATSAPP || raw === ARCHIVE_PLATFORM_TELEGRAM) return raw;
  return null;
}
