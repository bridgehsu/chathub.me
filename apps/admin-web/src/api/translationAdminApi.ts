import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  ApiEnvelope,
  TranslationAdminSettings,
  TranslationQuotaAlert,
  TranslationSettingsPatch,
  TranslationStats,
  TranslationUsageRow,
} from "./types.js";

export function getTranslationSettings(
  client: ApiClient = apiClient
): Promise<TranslationAdminSettings> {
  return client.get<TranslationAdminSettings>("/translation/settings");
}

export function updateTranslationSettings(
  input: TranslationSettingsPatch,
  client: ApiClient = apiClient
): Promise<TranslationAdminSettings> {
  return client.patch<TranslationAdminSettings>("/translation/settings", input);
}

export async function getTranslationUsage(
  client: ApiClient = apiClient
): Promise<ApiEnvelope<TranslationUsageRow[]>> {
  return client.getEnvelope<TranslationUsageRow[]>("/translation/usage", {
    query: { page_size: 20 },
  });
}

export function getTranslationStats(client: ApiClient = apiClient): Promise<TranslationStats> {
  return client.get<TranslationStats>("/translation/stats");
}

export function getTranslationQuotaAlerts(
  client: ApiClient = apiClient
): Promise<TranslationQuotaAlert[]> {
  return client.get<TranslationQuotaAlert[]>("/translation/quota-alerts");
}

export function ackTranslationQuotaAlert(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; status: string; acknowledged_at: string | null }> {
  return client.post<{ id: string; status: string; acknowledged_at: string | null }>(
    `/translation/quota-alerts/${encodeURIComponent(id)}/ack`,
    {}
  );
}
