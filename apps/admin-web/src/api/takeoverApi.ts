import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  DeviceRow,
  TakeoverSessionRow,
  MyTakeoverState,
  TakeoverWorkspace
} from "./types.js";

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

export function getTakeoverWorkspace(client: ApiClient = apiClient): Promise<TakeoverWorkspace> {
  return client.get<TakeoverWorkspace>("/takeover/workspace");
}

export function listTakeoverSessions(client: ApiClient = apiClient): Promise<TakeoverSessionRow[]> {
  return client.get<TakeoverSessionRow[]>("/takeover/sessions");
}

/** @deprecated 使用 listTakeoverSessions；仍返回含历史记录，调用方自行过滤 active */
export function listActiveTakeovers(client: ApiClient = apiClient): Promise<TakeoverSessionRow[]> {
  return listTakeoverSessions(client);
}

export function startTakeover(
  body: {
    target_user_id: string;
    reason_code: string;
    self_account?: string;
    wa_account_hash?: string;
    conversation_id?: string;
    conversation_ref?: string;
    chat_type?: "direct" | "group";
    peer_name?: string;
    peer_account?: string;
    env_id?: string;
  },
  client: ApiClient = apiClient
): Promise<TakeoverSessionRow> {
  return client.post<TakeoverSessionRow>("/takeover/start", body);
}

export function stopTakeover(
  session_id: string,
  client: ApiClient = apiClient
): Promise<{ session_id: string; status: string }> {
  return client.post<{ session_id: string; status: string }>("/takeover/stop", { session_id });
}
