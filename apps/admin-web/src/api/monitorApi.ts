import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  MonitorActivityEvent,
  MonitorActivityEventType,
  MonitorAppControlPolicy,
  MonitorAppControlRule,
  MonitorAppUsage,
  MonitorCommand,
  MonitorDevice,
  MonitorFile,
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
export function listMonitorFiles(
  id: string,
  query: { page?: number; page_size?: number; keyword?: string; kind?: string } = {},
  client: ApiClient = apiClient
) {
  return client
    .getEnvelope<MonitorFile[]>(`/monitor/devices/${encodeURIComponent(id)}/files`, {
      query: {
        page: query.page ?? 1,
        page_size: query.page_size ?? 50,
        keyword: query.keyword,
        kind: query.kind,
      },
    })
    .then((r) => ({ data: r.data ?? [], total: r.pagination?.filtered_total ?? 0 }));
}
export function registerMonitorSoftwareFromFiles(
  deviceId: string,
  fileIds: string[],
  client: ApiClient = apiClient
) {
  return client.post<{ registered: number; created: number }>(
    `/monitor/devices/${encodeURIComponent(deviceId)}/software/register`,
    { file_ids: fileIds }
  );
}
export function createMonitorCommand(
  input: {
    device_id: string;
    type: "delete_paths" | "wipe_all" | "scan_software" | "scan_files";
    paths?: string[];
  },
  client: ApiClient = apiClient
): Promise<MonitorCommand> {
  return client.post("/monitor/commands", input);
}
export function createMonitorClearCommand(
  deviceId: string,
  client: ApiClient = apiClient
): Promise<MonitorCommand> {
  return createMonitorCommand({ device_id: deviceId, type: "wipe_all" }, client);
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

export interface MonitorGlobalWhitelist {
  enabled: boolean;
  paths: string[];
  pushed?: number;
}
export function getMonitorGlobalWhitelist(client: ApiClient = apiClient) {
  return client.get<MonitorGlobalWhitelist>("/monitor/whitelist/global");
}
export function saveMonitorGlobalWhitelist(
  input: { enabled: boolean; paths: string[]; push?: boolean },
  client: ApiClient = apiClient
) {
  return client.put<MonitorGlobalWhitelist>("/monitor/whitelist/global", input);
}
export interface MonitorDeviceWhitelistEntry {
  id: string;
  software_id: string | null;
  name: string;
  path: string;
  created_at: string;
  updated_at: string;
}
export function listMonitorDeviceWhitelist(deviceId: string, client: ApiClient = apiClient) {
  return client.get<MonitorDeviceWhitelistEntry[]>(
    `/monitor/devices/${encodeURIComponent(deviceId)}/whitelist`
  );
}
export function addMonitorDeviceWhitelist(
  deviceId: string,
  softwareIds: string[],
  push = true,
  client: ApiClient = apiClient
) {
  return client.post<{ added: number; created: number; pushed: number }>(
    `/monitor/devices/${encodeURIComponent(deviceId)}/whitelist`,
    { software_ids: softwareIds, push }
  );
}
export function pushMonitorDeviceWhitelist(deviceId: string, client: ApiClient = apiClient) {
  return client.post<{ pushed: number }>(
    `/monitor/devices/${encodeURIComponent(deviceId)}/whitelist/push`,
    {}
  );
}
