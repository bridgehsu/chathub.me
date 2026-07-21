import { apiClient, type ApiClient } from "./apiClient.js";
import type { MonitorCommand, MonitorDevice, MonitorSoftware } from "./types.js";
export function listMonitorDevices(page = 1, pageSize = 20, client: ApiClient = apiClient) { return client.getEnvelope<MonitorDevice[]>("/monitor/devices", { query: { page, page_size: pageSize } }).then((r) => ({ data: r.data ?? [], total: r.pagination?.filtered_total ?? 0 })); }
export function deleteMonitorDevice(id: string, client: ApiClient = apiClient) { return client.del<{ id: string }>(`/monitor/devices/${id}`); }
export function listMonitorCommands(page = 1, pageSize = 20, client: ApiClient = apiClient) { return client.getEnvelope<MonitorCommand[]>("/monitor/commands", { query: { page, page_size: pageSize } }).then((r) => ({ data: r.data ?? [], total: r.pagination?.filtered_total ?? 0 })); }
export function listMonitorSoftware(id: string, client: ApiClient = apiClient): Promise<MonitorSoftware[]> { return client.get(`/monitor/devices/${id}/software`); }
export function createMonitorCommand(deviceId: string, command: string, client: ApiClient = apiClient): Promise<MonitorCommand> { return client.post("/monitor/commands", { device_id: deviceId, command }); }
