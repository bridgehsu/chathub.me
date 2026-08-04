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
  browser: string; os: string; user_agent: string; cpu_cores: CpuCores; memory: MemoryGb;
  webgl_metadata: string;
  /** 自定义 WebGL Vendor；空字符串表示启动时读系统真实值 */
  webgl_vendor?: string | null;
  /** 自定义 WebGL Renderer；空字符串表示启动时读系统真实值 */
  webgl_renderer?: string | null;
  webgpu: string; webgl_image: string; speech_voices: string; bluetooth: string;
  battery: string; do_not_track: string; client_rects: string; webrtc: string; port_scan_protection: string;
  allowed_port_range: string;
  snapshot: FingerprintSnapshot;
}

/** 环境启动后从页面只读采集的实际生效指纹，不包含设备唯一标识。 */
export interface FingerprintSnapshot {
  instance_id: string;
  generated_at: string;
  status: "pending" | "prepared" | "verified" | "mismatch" | "failed";
  captured_at?: string;
  error?: string;
  user_agent?: string;
  platform?: string;
  language?: string;
  languages?: string[];
  timezone?: string;
  hardware_concurrency?: number | null;
  device_memory?: number | null;
  webgl_vendor?: string | null;
  webgl_renderer?: string | null;
  webgpu?: "present" | "absent" | "unknown";
  do_not_track?: string | null;
  speech_voices_count?: number | null;
  battery?: { charging: boolean | null; level: number | null } | null;
  client_rect_sample?: { width: number; height: number } | null;
  screen?: { width: number; height: number; color_depth: number; device_pixel_ratio: number };
}

/** 仅允许选择经过审核的标准硬件档位。 */
export type CpuCores = "system_default" | 2 | 4 | 8 | 12;
export type MemoryGb = "system_default" | 4 | 8 | 16 | 32;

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
  protocol_account_id?: string;
  account_label: string;
  phone_e164: string;
  note: string;
}

export interface ProtocolAccountOption { id: string; name: string; phone_masked: string; status: string; }
export function fetchProtocolAccountOptions(client: ApiClient = apiClient): Promise<ProtocolAccountOption[]> {
  return client.get<ProtocolAccountOption[]>("/protocol-accounts");
}
export function connectProtocolAccount(id: string, client: ApiClient = apiClient): Promise<{ connecting: boolean }> {
  return client.post(`/protocol-accounts/${encodeURIComponent(id)}/connect`);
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

export function deleteSessionEnvironment(id: string, client: ApiClient = apiClient): Promise<{ deleted: boolean }> {
  // 优先 POST：部分网关对 DELETE /session-env/environments/:id 会直接 404
  return client.post<{ deleted: boolean }>(`/session-env/environments/${encodeURIComponent(id)}/delete`);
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
