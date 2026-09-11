/*
 * DLP API（M3.11 backend 已存在 /dlp/*）。
 * RBAC：Admin 全权；Manager 只读；Agent 不可见规则（后端 403）。
 * 红线：policy/alert/stats 均为 metadata-only（类型/数量/hash），无原文。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  DlpAlert,
  DlpModelReviewSettings,
  DlpModelReviewSettingsPatch,
  DlpNotifySettings,
  DlpNotifySettingsPatch,
  DlpPolicy,
  DlpSessionLock,
  DlpStats,
  Paginated
} from "./types.js";

export function listPolicies(client: ApiClient = apiClient): Promise<DlpPolicy[]> {
  return client.get<DlpPolicy[]>("/dlp/policies");
}

export interface CreatePolicyInput {
  name: string;
  description?: string;
  level: string;
  rule_type: string;
  conditions?: Record<string, unknown>;
  actions?: string[];
  placeholder?: string;
  scan_direction?: string;
  recent_window_size?: number;
  enabled?: boolean;
  priority?: number;
}
export function createPolicy(
  input: CreatePolicyInput,
  client: ApiClient = apiClient
): Promise<DlpPolicy> {
  return client.post<DlpPolicy>("/dlp/policies", input);
}

export type UpdatePolicyInput = Partial<CreatePolicyInput>;

export function updatePolicy(
  id: string,
  input: UpdatePolicyInput,
  client: ApiClient = apiClient
): Promise<DlpPolicy> {
  return client.patch<DlpPolicy>(`/dlp/policies/${encodeURIComponent(id)}`, input);
}

export function deletePolicy(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; deleted: boolean }> {
  return client.del<{ id: string; deleted: boolean }>(`/dlp/policies/${encodeURIComponent(id)}`);
}

export function setPolicyEnabled(
  id: string,
  enabled: boolean,
  client: ApiClient = apiClient
): Promise<{ id: string; enabled: boolean }> {
  return client.post<{ id: string; enabled: boolean }>(
    `/dlp/policies/${id}/${enabled ? "enable" : "disable"}`
  );
}

export async function listAlerts(
  query: { page?: number; page_size?: number; status?: "open" | "acknowledged" | "all" } = {},
  client: ApiClient = apiClient
): Promise<Paginated<DlpAlert>> {
  const env = await client.getEnvelope<DlpAlert[]>("/dlp/alerts", { query });
  return {
    data: env.data ?? [],
    pagination: env.pagination ?? { page: 1, page_size: 20, returned: 0, filtered_total: 0 }
  };
}

export function getAlert(id: string, client: ApiClient = apiClient): Promise<DlpAlert> {
  return client.get<DlpAlert>(`/dlp/alerts/${encodeURIComponent(id)}`);
}

export function ackAlert(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; status: string }> {
  return client.post<{ id: string; status: string }>(`/dlp/alerts/${id}/ack`);
}

export async function listSessionLocks(
  query: { page?: number; page_size?: number; status?: "locked" | "unlocked" | "all" } = {},
  client: ApiClient = apiClient
): Promise<Paginated<DlpSessionLock>> {
  const env = await client.getEnvelope<DlpSessionLock[]>("/dlp/locks", { query });
  return {
    data: env.data ?? [],
    pagination: env.pagination ?? { page: 1, page_size: 20, returned: 0, filtered_total: 0 }
  };
}

export function getSessionLock(id: string, client: ApiClient = apiClient): Promise<DlpSessionLock> {
  return client.get<DlpSessionLock>(`/dlp/locks/${encodeURIComponent(id)}`);
}

export function unlockSessionLock(
  id: string,
  input: { reason?: string } = {},
  client: ApiClient = apiClient
): Promise<DlpSessionLock> {
  return client.post<DlpSessionLock>(`/dlp/locks/${encodeURIComponent(id)}/unlock`, input);
}

export function getDlpStats(client: ApiClient = apiClient): Promise<DlpStats> {
  return client.get<DlpStats>("/dlp/stats");
}

export function getDlpNotifySettings(client: ApiClient = apiClient): Promise<DlpNotifySettings> {
  return client.get<DlpNotifySettings>("/dlp/notify-settings");
}

export function updateDlpNotifySettings(
  input: DlpNotifySettingsPatch,
  client: ApiClient = apiClient
): Promise<DlpNotifySettings> {
  return client.patch<DlpNotifySettings>("/dlp/notify-settings", input);
}

export function testDlpNotifySettings(
  client: ApiClient = apiClient
): Promise<{ sent: boolean }> {
  return client.post<{ sent: boolean }>("/dlp/notify-settings/test");
}

export function getDlpModelReviewSettings(
  client: ApiClient = apiClient
): Promise<DlpModelReviewSettings> {
  return client.get<DlpModelReviewSettings>("/dlp/model-review/settings");
}

export function updateDlpModelReviewSettings(
  input: DlpModelReviewSettingsPatch,
  client: ApiClient = apiClient
): Promise<DlpModelReviewSettings> {
  return client.patch<DlpModelReviewSettings>("/dlp/model-review/settings", input);
}

export type DlpModelReviewTestResult = {
  risk_level: string;
  message: string | null;
  reasons: string[];
  model_status: string | null;
  degraded: boolean;
};

export function testDlpModelReviewSettings(
  client: ApiClient = apiClient
): Promise<DlpModelReviewTestResult> {
  return client.post<DlpModelReviewTestResult>("/dlp/model-review/settings/test");
}
