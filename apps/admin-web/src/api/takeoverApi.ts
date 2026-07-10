import { apiClient, type ApiClient } from "./apiClient.js";
import type { DeviceRow, TakeoverSessionRow, MyTakeoverState } from "./types.js";

export function listDevices(
  userId?: string,
  client: ApiClient = apiClient
): Promise<DeviceRow[]> {
  return client.get<DeviceRow[]>("/devices", { query: userId ? { user_id: userId } : undefined });
}

export function revokeDevice(id: string, client: ApiClient = apiClient): Promise<DeviceRow> {
  return client.post<DeviceRow>(`/devices/${id}/revoke`);
}

export function getTakeoverState(
  targetUserId: string,
  client: ApiClient = apiClient
): Promise<MyTakeoverState> {
  return client.get<MyTakeoverState>("/takeover/state", { query: { target_user_id: targetUserId } });
}

export function listActiveTakeovers(client: ApiClient = apiClient): Promise<TakeoverSessionRow[]> {
  return client.get<TakeoverSessionRow[]>("/takeover/sessions");
}

export function startTakeover(
  body: { target_user_id: string; env_id?: string; reason_code: string },
  client: ApiClient = apiClient
): Promise<TakeoverSessionRow> {
  return client.post<TakeoverSessionRow>("/takeover/start", body);
}

export function stopTakeover(
  target_user_id: string,
  client: ApiClient = apiClient
): Promise<TakeoverSessionRow> {
  return client.post<TakeoverSessionRow>("/takeover/stop", { target_user_id });
}
