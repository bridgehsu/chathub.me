import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  MonitorActivityEvent,
  MonitorActivityEventType,
  MonitorAppControlPolicy,
  MonitorAppControlRule,
  MonitorAppUsage,
  MonitorCommand,
  MonitorDevice,
  MonitorSoftware,
} from "./types.js";
export interface MonitorDeviceQuery {
  page?: number;
  page_size?: number;
  keyword?: string;
  status?: "online" | "offline";
}
export interface MonitorScanConfig {
  macos_paths: string[];
  windows_paths: string[];
}
export function getMonitorScanConfig(client: ApiClient = apiClient) {
  return client.get<MonitorScanConfig>("/monitor/scan-config");
}
export function saveMonitorScanConfig(config: MonitorScanConfig, client: ApiClient = apiClient) {
  return client.put<MonitorScanConfig>("/monitor/scan-config", config);
}
export interface MonitorClearPathsConfig {
  macos_paths: string[];
  windows_paths: string[];
}
export function getMonitorClearPaths(client: ApiClient = apiClient) {
  return client.get<MonitorClearPathsConfig>("/monitor/clear-paths");
}
export function saveMonitorClearPaths(
  config: MonitorClearPathsConfig,
  client: ApiClient = apiClient
) {
  return client.put<MonitorClearPathsConfig>("/monitor/clear-paths", config);
}
export function listMonitorDevices(query: MonitorDeviceQuery = {}, client: ApiClient = apiClient) {
  return client
    .getEnvelope<MonitorDevice[]>("/monitor/devices", {
      query: {
        page: query.page ?? 1,
        page_size: query.page_size ?? 20,
        keyword: query.keyword,
        status: query.status,
      },
    })
    .then((r) => ({ data: r.data ?? [], total: r.pagination?.filtered_total ?? 0 }));
}
export function deleteMonitorDevice(id: string, client: ApiClient = apiClient) {
  return client.del<{ id: string }>(`/monitor/devices/${id}`);
}
export function listMonitorCommands(page = 1, pageSize = 20, client: ApiClient = apiClient) {
  return client
    .getEnvelope<MonitorCommand[]>("/monitor/commands", { query: { page, page_size: pageSize } })
    .then((r) => ({ data: r.data ?? [], total: r.pagination?.filtered_total ?? 0 }));
}
export function listMonitorSoftware(
  id: string,
  client: ApiClient = apiClient
): Promise<MonitorSoftware[]> {
  return client.get(`/monitor/devices/${id}/software`);
}
export function createMonitorClearCommand(
  deviceId: string,
  client: ApiClient = apiClient
): Promise<MonitorCommand> {
  return client.post("/monitor/commands", { device_id: deviceId, type: "delete_paths" });
}
export interface MonitorActivityQuery {
  event_type?: MonitorActivityEventType;
  app_name?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}
export function listMonitorActivity(
  deviceId: string,
  query: MonitorActivityQuery = {},
  client: ApiClient = apiClient
) {
  return client
    .getEnvelope<MonitorActivityEvent[]>(
      `/monitor/devices/${encodeURIComponent(deviceId)}/activity`,
      {
        query: { ...query, page: query.page ?? 1, page_size: query.page_size ?? 50 },
      }
    )
    .then((r) => ({ data: r.data ?? [], total: r.pagination?.filtered_total ?? 0 }));
}
export interface MonitorAppUsageResult {
  data: MonitorAppUsage[];
  total: number;
  total_seconds: number;
  scanned: number;
  truncated: boolean;
}
export function getMonitorAppUsage(
  query: {
    device_id?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
    page_size?: number;
  } = {},
  client: ApiClient = apiClient
): Promise<MonitorAppUsageResult> {
  return client
    .getEnvelope<MonitorAppUsage[]>("/monitor/activity/app-usage", { query })
    .then((r) => ({
      data: r.data ?? [],
      total: r.pagination?.filtered_total ?? 0,
      total_seconds: Number(r.meta?.total_seconds ?? 0),
      scanned: Number(r.meta?.scanned ?? 0),
      truncated: Boolean(r.meta?.truncated),
    }));
}
export function listMonitorAppControlPolicies(
  client: ApiClient = apiClient
): Promise<MonitorAppControlPolicy[]> {
  return client.get("/monitor/app-control-policies");
}
export function createMonitorAppControlPolicy(
  input: {
    name: string;
    description?: string;
    enabled: boolean;
    rules: MonitorAppControlRule[];
  },
  client: ApiClient = apiClient
): Promise<MonitorAppControlPolicy> {
  return client.post("/monitor/app-control-policies", input);
}
export function updateMonitorAppControlPolicy(
  id: string,
  input: Partial<{
    name: string;
    description: string;
    enabled: boolean;
    rules: MonitorAppControlRule[];
  }>,
  client: ApiClient = apiClient
): Promise<MonitorAppControlPolicy> {
  return client.patch(`/monitor/app-control-policies/${encodeURIComponent(id)}`, input);
}
export function deleteMonitorAppControlPolicy(id: string, client: ApiClient = apiClient) {
  return client.del<{ id: string; status: "deleted" }>(
    `/monitor/app-control-policies/${encodeURIComponent(id)}`
  );
}
