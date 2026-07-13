import { apiClient, type ApiClient } from "./apiClient.js";
import type { UpdateCheckResult } from "./types.js";
import type { ReleasePlatform } from "./releasePlatforms.js";

export type { ReleasePlatform } from "./releasePlatforms.js";

export interface CheckForUpdatesParams {
  platform: ReleasePlatform;
  currentVersion: string;
  channel?: string;
}

/** 客户端检查更新（免鉴权）。 */
export async function checkForUpdates(
  params: CheckForUpdatesParams,
  client: ApiClient = apiClient
): Promise<UpdateCheckResult> {
  const env = await client.getEnvelope<UpdateCheckResult>("/updates/check", {
    auth: false,
    query: {
      platform: params.platform,
      current_version: params.currentVersion,
      channel: params.channel ?? "stable"
    }
  });
  return env.data ?? { update_available: false, must_update: false };
}
