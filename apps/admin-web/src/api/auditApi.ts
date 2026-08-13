/*
 * Audit API。只读。响应只含 metadata_summary（脱敏摘要），无 metadata_encrypted / 原文。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type { AuditLogRow, Pagination } from "./types.js";

export interface AuditFilters {
  action_type?: string;
  role?: string;
  user_id?: string;
  reason_code?: string;
  platform?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export interface AuditLogsResult {
  rows: AuditLogRow[];
  pagination?: Pagination;
}

export async function listAuditLogs(
  filters: AuditFilters = {},
  client: ApiClient = apiClient
): Promise<AuditLogsResult> {
  // pagination 在信封顶层，需 getEnvelope 才能取到。
  const env = await client.getEnvelope<AuditLogRow[]>("/audit/logs", { query: { ...filters } });
  return { rows: env.data ?? [], pagination: env.pagination };
}
