import { apiClient, type ApiClient } from "./apiClient.js";
import type { ClientCrashReport } from "./types.js";

export interface CrashReportQuery {
  page?: number;
  page_size?: number;
  type?: string;
  platform?: string;
  process?: string;
  app_version?: string;
  user_id?: string;
}
export async function listCrashReports(
  query: CrashReportQuery = {},
  client: ApiClient = apiClient
) {
  const result = await client.getEnvelope<ClientCrashReport[]>("/client-crash-reports", {
    query: { page: query.page ?? 1, page_size: query.page_size ?? 20, ...query },
  });
  return { data: result.data ?? [], total: result.pagination?.filtered_total ?? 0 };
}
