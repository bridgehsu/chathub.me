/*
 * 桌面端会话环境分组 / 环境 API（对接 /session-env/*）。
 */
import { apiClient } from "./apiClient.js";
import type { ApiClient } from "./apiClient.js";

export interface SessionEnvGroupDto {
  id: string;
  name: string;
  is_default: boolean;
  sort_order: number;
}

export interface SessionEnvironmentDto {
  id: string;
  group_id: string | null;
  name: string;
  platform: string;
  status: string;
  owner_user_id: string | null;
  created_at: string;
  updated_at: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
}

export interface FingerprintConfig {
  enabled: boolean;
  browser: string; os: string; user_agent: string; cpu_cores: string; memory: string;
  webgl_metadata: string; webgpu: string; webgl_image: string; speech_voices: string; bluetooth: string;
  battery: string; do_not_track: string; client_rects: string; webrtc: string; port_scan_protection: string;
  allowed_port_range: string;
}

export interface ProxyConfig {
  enabled: boolean;
  type: "http" | "https" | "socks5";
  host: string;
  port: string;
  username: string;
  password: string;
}

export interface ProtocolConfig {
  enabled: boolean;
  account_label: string;
  phone_e164: string;
  note: string;
}

export interface SessionEnvBootstrap {
  groups: SessionEnvGroupDto[];
  environments: SessionEnvironmentDto[];
}

export function fetchSessionEnvBootstrap(client: ApiClient = apiClient): Promise<SessionEnvBootstrap> {
  return client.get<SessionEnvBootstrap>("/session-env/bootstrap");
}

export function createSessionEnvGroup(name: string, client: ApiClient = apiClient): Promise<SessionEnvGroupDto> {
  return client.post<SessionEnvGroupDto>("/session-env/groups", { name });
}

export function renameSessionEnvGroup(
  id: string,
  name: string,
  client: ApiClient = apiClient
): Promise<SessionEnvGroupDto> {
  return client.patch<SessionEnvGroupDto>(`/session-env/groups/${encodeURIComponent(id)}`, { name });
}

export function deleteSessionEnvGroup(id: string, client: ApiClient = apiClient): Promise<{ deleted: boolean }> {
  return client.del<{ deleted: boolean }>(`/session-env/groups/${encodeURIComponent(id)}`);
}

export function createSessionEnvironment(
  input: {
    id?: string;
    name: string;
    group_id?: string;
    platform?: "whatsapp" | "telegram";
    fingerprint?: FingerprintConfig;
    proxy?: ProxyConfig;
    protocol?: ProtocolConfig;
  },
  client: ApiClient = apiClient
): Promise<SessionEnvironmentDto> {
  return client.post<SessionEnvironmentDto>("/session-env/environments", input);
}

export function patchSessionEnvironment(
  id: string,
  input: {
    name?: string;
    group_id?: string;
    fingerprint?: FingerprintConfig;
    proxy?: ProxyConfig;
    protocol?: ProtocolConfig;
  },
  client: ApiClient = apiClient
): Promise<SessionEnvironmentDto> {
  return client.patch<SessionEnvironmentDto>(`/session-env/environments/${encodeURIComponent(id)}`, input);
}
