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
 * 多客服同群：WA message id 全局相同。裸 `wa:{id}` 会在租户唯一约束下被先入库客服独占，
 * 其它客服会话永远看不见。有 env_id 时统一规范为 `wa:{envId}:{id}`。
 * 已带本 env 前缀、或已是其它 env 作用域 / soft 指纹时保持原样。
 */
export function scopeWhatsAppFingerprint(fingerprint: string, envId?: string | null): string {
  const fp = String(fingerprint || "").trim();
  const env = String(envId || "").trim();
  if (!fp.startsWith("wa:") || !env) return fp;
  const body = fp.slice(3);
  if (!body || body.startsWith("soft:")) return fp;
  if (body.startsWith(`${env}:`)) return fp;
  // 已是其它环境作用域（env-…:msgid）
  if (/^env-[^:]+:.+/.test(body)) return fp;
  return `wa:${env}:${body}`;
}

/**
 * 桌面外联归档浏览：按指纹前缀精确区分 WA/TG（避免 platform 列误标导致串台）。
 */
export function externalBrowsePlatformWhere(platform?: string | null): Record<string, unknown> {
  if (platform === ARCHIVE_PLATFORM_TELEGRAM) {
    // 指纹优先；同时兼容早期仅写 platform=telegram、指纹未带 tg: 的行
    return {
      OR: [
        { fingerprint: { startsWith: "tg:" } },
        {
          AND: [
            { platform: ARCHIVE_PLATFORM_TELEGRAM },
            { NOT: { fingerprint: { startsWith: "wa:" } } },
            { NOT: { fingerprint: { startsWith: "im:" } } }
          ]
        }
      ]
    };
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

/**
 * 群聊留痕浏览：按 platform 列精确区分（群表无 fingerprint）。
 * TG 入库应使用 tg: 前缀的 group_id，避免与 WA 的 groupRef 碰撞。
 */
export function externalGroupPlatformWhere(platform?: string | null): { platform: ExternalArchivePlatform } {
  if (platform === ARCHIVE_PLATFORM_TELEGRAM) return { platform: ARCHIVE_PLATFORM_TELEGRAM };
  return { platform: ARCHIVE_PLATFORM_WHATSAPP };
}

/** 规范化外联群 id：Telegram 统一 tg: 前缀。 */
export function normalizeExternalGroupId(platform: string, groupId: string): string {
  const id = String(groupId || "").trim();
  if (!id) return id;
  if (platform === ARCHIVE_PLATFORM_TELEGRAM) {
    return id.startsWith("tg:") ? id : `tg:${id}`;
  }
  return id;
}

/**
 * Telegram peer：正数 = 用户（单聊）；负数 = 群/超级群/频道。
 * 无法识别时返回 null。
 */
export function isTelegramGroupPeerId(peerOrGroupId: string): boolean | null {
  const peer = String(peerOrGroupId || "").replace(/^tg:/i, "").trim();
  if (!/^-?\d+$/.test(peer)) return null;
  return peer.startsWith("-");
}

/** 入库纠偏：TG 会话类型以 peerId 符号为准，覆盖客户端误标。 */
export function normalizeTelegramChatType(
  conversationId: string,
  claimed: "direct" | "group"
): "direct" | "group" {
  const isGroup = isTelegramGroupPeerId(conversationId);
  if (isGroup === true) return "group";
  if (isGroup === false) return "direct";
  return claimed;
}
