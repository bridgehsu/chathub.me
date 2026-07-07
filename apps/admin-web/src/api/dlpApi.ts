/*
 * DLP API（M3.11 backend 已存在 /dlp/*）。
 * RBAC：Admin 全权；Manager 只读；Agent 不可见规则（后端 403）。
 * 红线：policy/alert/stats 均为 metadata-only（类型/数量/hash），无原文。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type { DlpAlert, DlpPolicy, DlpStats } from "./types.js";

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
export function createPolicy(input: CreatePolicyInput, client: ApiClient = apiClient): Promise<DlpPolicy> {
  return client.post<DlpPolicy>("/dlp/policies", input);
}

export function setPolicyEnabled(id: string, enabled: boolean, client: ApiClient = apiClient): Promise<{ id: string; enabled: boolean }> {
  return client.post<{ id: string; enabled: boolean }>(`/dlp/policies/${id}/${enabled ? "enable" : "disable"}`);
}

export function listAlerts(client: ApiClient = apiClient): Promise<DlpAlert[]> {
  return client.get<DlpAlert[]>("/dlp/alerts");
}

export function ackAlert(id: string, client: ApiClient = apiClient): Promise<{ id: string; status: string }> {
  return client.post<{ id: string; status: string }>(`/dlp/alerts/${id}/ack`);
}

export function getDlpStats(client: ApiClient = apiClient): Promise<DlpStats> {
  return client.get<DlpStats>("/dlp/stats");
}
