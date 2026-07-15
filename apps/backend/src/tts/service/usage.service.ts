import type { PrismaClient } from "@prisma/client";
import { TTSError } from "../provider/index.js";
import { resolveDecryptedApiKey } from "./api-key.service.js";
import { outboundFetch } from "../../http/proxy.js";

/** 计入本系统用量的成功状态（已实际调用 Provider 合成）。 */
export const TTS_BILLABLE_STATUSES = ["success", "pending_desktop_send", "sent", "attach_only"] as const;

export interface TtsLocalUsageStats {
  daily_chars: number;
  monthly_chars: number;
  total_chars: number;
  daily_requests: number;
  monthly_requests: number;
  total_requests: number;
}

export interface TtsPlatformUsage {
  tier: string | null;
  status: string | null;
  character_count: number;
  character_limit: number;
  characters_remaining: number;
  usage_percent: number;
  next_reset_at: string | null;
  fetched_at: string;
}

export interface TtsApiKeyUsageDto {
  api_key_id: string;
  local: TtsLocalUsageStats;
  platform: TtsPlatformUsage | null;
  platform_error: string | null;
}

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function startOfUtcMonth(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function emptyLocalUsage(): TtsLocalUsageStats {
  return {
    daily_chars: 0,
    monthly_chars: 0,
    total_chars: 0,
    daily_requests: 0,
    monthly_requests: 0,
    total_requests: 0
  };
}

function localUsageDto(input: {
  dailyChars: number;
  monthlyChars: number;
  totalChars: number;
  dailyRequests: number;
  monthlyRequests: number;
  totalRequests: number;
}): TtsLocalUsageStats {
  return {
    daily_chars: input.dailyChars,
    monthly_chars: input.monthlyChars,
    total_chars: input.totalChars,
    daily_requests: input.dailyRequests,
    monthly_requests: input.monthlyRequests,
    total_requests: input.totalRequests
  };
}

async function aggregateLocalUsage(
  prisma: PrismaClient,
  tenantId: string,
  apiKeyId: string,
  now = new Date()
): Promise<TtsLocalUsageStats> {
  const dayStart = startOfUtcDay(now);
  const monthStart = startOfUtcMonth(now);
  const baseWhere = {
    tenantId,
    apiKeyId,
    status: { in: [...TTS_BILLABLE_STATUSES] }
  };

  const [daily, monthly, total] = await Promise.all([
    prisma.ttsGenerateLog.aggregate({
      where: { ...baseWhere, createdAt: { gte: dayStart } },
      _sum: { charCount: true },
      _count: true
    }),
    prisma.ttsGenerateLog.aggregate({
      where: { ...baseWhere, createdAt: { gte: monthStart } },
      _sum: { charCount: true },
      _count: true
    }),
    prisma.ttsGenerateLog.aggregate({
      where: baseWhere,
      _sum: { charCount: true },
      _count: true
    })
  ]);

  return localUsageDto({
    dailyChars: daily._sum.charCount ?? 0,
    monthlyChars: monthly._sum.charCount ?? 0,
    totalChars: total._sum.charCount ?? 0,
    dailyRequests: daily._count,
    monthlyRequests: monthly._count,
    totalRequests: total._count
  });
}

interface ElevenLabsSubscriptionResponse {
  tier?: string;
  status?: string;
  character_count?: number;
  character_limit?: number;
  next_character_count_reset_unix?: number | null;
  can_use_instant_voice_cloning?: boolean;
}

/** 从 ElevenLabs 拉取 Key 级字符配额（密钥仅服务端使用）。 */
export async function fetchElevenLabsPlatformUsage(apiKey: string): Promise<TtsPlatformUsage> {
  const res = await outboundFetch("https://api.elevenlabs.io/v1/user/subscription", {
    headers: {
      "xi-api-key": apiKey,
      Accept: "application/json"
    }
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const lower = body.toLowerCase();
    if (res.status === 401 || lower.includes("invalid api key")) {
      throw new TTSError("ElevenLabs API Key 无效", "invalid_api_key", 401);
    }
    throw new TTSError("拉取 ElevenLabs 配额失败", "platform_usage_failed", res.status >= 400 && res.status < 600 ? res.status : 502);
  }
  const data = (await res.json()) as ElevenLabsSubscriptionResponse;
  const used = Math.max(0, Number(data.character_count ?? 0));
  const limit = Math.max(0, Number(data.character_limit ?? 0));
  const remaining = Math.max(0, limit - used);
  const usagePercent = limit > 0 ? Math.round((used / limit) * 100) : 0;
  const resetUnix = data.next_character_count_reset_unix;
  return {
    tier: data.tier ?? null,
    status: data.status ?? null,
    character_count: used,
    character_limit: limit,
    characters_remaining: remaining,
    usage_percent: usagePercent,
    next_reset_at: typeof resetUnix === "number" && resetUnix > 0
      ? new Date(resetUnix * 1000).toISOString()
      : null,
    fetched_at: new Date().toISOString()
  };
}

export async function getApiKeyUsage(
  prisma: PrismaClient,
  tenantId: string,
  apiKeyId: string,
  opts?: { includePlatform?: boolean }
): Promise<TtsApiKeyUsageDto | null> {
  const key = await prisma.ttsApiKey.findFirst({ where: { id: apiKeyId, tenantId } });
  if (!key) return null;

  const local = await aggregateLocalUsage(prisma, tenantId, apiKeyId);
  if (!opts?.includePlatform) {
    return { api_key_id: apiKeyId, local, platform: null, platform_error: null };
  }

  const decrypted = await resolveDecryptedApiKey(prisma, tenantId, apiKeyId);
  if (!decrypted) {
    return { api_key_id: apiKeyId, local, platform: null, platform_error: "api_key_unavailable" };
  }
  if (key.provider !== "elevenlabs") {
    return { api_key_id: apiKeyId, local, platform: null, platform_error: "unsupported_provider" };
  }

  try {
    const platform = await fetchElevenLabsPlatformUsage(decrypted);
    return { api_key_id: apiKeyId, local, platform, platform_error: null };
  } catch (err) {
    const code = err instanceof TTSError ? err.code : "platform_usage_failed";
    return { api_key_id: apiKeyId, local, platform: null, platform_error: code };
  }
}

export async function listApiKeysUsageSummary(
  prisma: PrismaClient,
  tenantId: string,
  opts?: { includePlatform?: boolean }
): Promise<TtsApiKeyUsageDto[]> {
  const keys = await prisma.ttsApiKey.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: { id: true }
  });
  const items = await Promise.all(
    keys.map((k) => getApiKeyUsage(prisma, tenantId, k.id, opts))
  );
  return items.filter((x): x is TtsApiKeyUsageDto => x !== null);
}

export function usageMapByApiKeyId(items: TtsApiKeyUsageDto[]): Map<string, TtsApiKeyUsageDto> {
  return new Map(items.map((item) => [item.api_key_id, item]));
}

export { emptyLocalUsage };
