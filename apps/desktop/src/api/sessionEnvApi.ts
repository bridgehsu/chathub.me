/*
 * 桌面端会话环境分组 / 环境 API（对接 /session-env/*）。
 */
import { t } from "../i18n/t";
import { apiClient } from "./apiClient.js";
import type { ApiClient } from "./apiClient.js";
import { ApiError } from "./errors.js";

const enc = (id: string) => encodeURIComponent(id);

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
  /** Electron partition 明文 32 位随机码（协议号） */
  partition_random_key?: string | null;
  created_at: string;
  updated_at: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
}

/** 仅允许选择经过审核的标准硬件档位。 */
export type CpuCores = "system_default" | 2 | 4 | 8 | 12;
export type MemoryGb = "system_default" | 4 | 8 | 16 | 32;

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

export interface FingerprintConfig {
  enabled: boolean;
  browser: string;
  os: string;
  user_agent: string;
  cpu_cores: CpuCores;
  memory: MemoryGb;
  webgl_metadata: string;
  /** 自定义 WebGL Vendor；空字符串表示启动时读系统真实值 */
  webgl_vendor?: string | null;
  /** 自定义 WebGL Renderer；空字符串表示启动时读系统真实值 */
  webgl_renderer?: string | null;
  webgpu: string;
  webgl_image: string;
  speech_voices: string;
  bluetooth: string;
  battery: string;
  do_not_track: string;
  client_rects: string;
  webrtc: string;
  port_scan_protection: string;
  allowed_port_range: string;
  snapshot: FingerprintSnapshot;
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
  /** 32 位会话环境复制码，不是协议账号凭据。 */
  protocol_code?: string;
  source_env_id?: string;
}

export interface ProtocolAccountOption {
  id: string;
  name: string;
  phone_masked: string;
  status: string;
}

export interface SessionEnvBootstrap {
  groups: SessionEnvGroupDto[];
  environments: SessionEnvironmentDto[];
}

export type CreateSessionEnvironmentInput = {
  id?: string;
  name: string;
  group_id?: string;
  platform?: "whatsapp" | "telegram";
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
  partition_random_key?: string | null;
};

export type PatchSessionEnvironmentInput = {
  name?: string;
  group_id?: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
  partition_random_key?: string | null;
};

export const fetchProtocolAccountOptions = (client: ApiClient = apiClient) =>
  client.get<ProtocolAccountOption[]>("/protocol-accounts");

export const connectProtocolAccount = (id: string, client: ApiClient = apiClient) =>
  client.post<{ connecting: boolean }>(`/protocol-accounts/${enc(id)}/connect`);

export const fetchSessionEnvBootstrap = (client: ApiClient = apiClient) =>
  client.get<SessionEnvBootstrap>("/session-env/bootstrap");

export const createSessionEnvGroup = (name: string, client: ApiClient = apiClient) =>
  client.post<SessionEnvGroupDto>("/session-env/groups", { name });

export const renameSessionEnvGroup = (id: string, name: string, client: ApiClient = apiClient) =>
  client.patch<SessionEnvGroupDto>(`/session-env/groups/${enc(id)}`, { name });

export const deleteSessionEnvGroup = (id: string, client: ApiClient = apiClient) =>
  client.del<{ deleted: boolean }>(`/session-env/groups/${enc(id)}`);

export const deleteSessionEnvironment = (id: string, client: ApiClient = apiClient) =>
  client.post<{ deleted: boolean }>(`/session-env/environments/${enc(id)}/delete`);

/** 去掉空 protocol_code，避免后端 Zod 把 "" 判为非法 32 hex。 */
export function sanitizeProtocolForApi(protocol?: ProtocolConfig | null): ProtocolConfig | undefined {
  if (!protocol) return undefined;
  const code = (protocol.protocol_code || "").trim().toLowerCase();
  if (!code) return { enabled: protocol.enabled === true };
  return {
    enabled: protocol.enabled === true,
    protocol_code: code,
    ...(protocol.source_env_id ? { source_env_id: protocol.source_env_id } : {})
  };
}

export const createSessionEnvironment = (
  input: CreateSessionEnvironmentInput,
  client: ApiClient = apiClient
) =>
  client.post<SessionEnvironmentDto>("/session-env/environments", {
    ...input,
    ...(input.protocol !== undefined ? { protocol: sanitizeProtocolForApi(input.protocol) } : {})
  });

export const patchSessionEnvironment = (
  id: string,
  input: PatchSessionEnvironmentInput,
  client: ApiClient = apiClient
) =>
  client.patch<SessionEnvironmentDto>(`/session-env/environments/${enc(id)}`, {
    ...input,
    ...(input.protocol !== undefined ? { protocol: sanitizeProtocolForApi(input.protocol) } : {})
  });

/**
 * 解析后端 account_envs.partition_random_key（协议号真源）。
 * 若后端尚未写入，则用本机 partition 名中的 32 hex 回填后再返回。
 * 若环境仅存在于本机（创建时曾静默失败），则补建后再回填。
 */
export async function resolveBackendPartitionRandomKey(
  accountEnvId: string,
  localPersistKey?: string,
  client: ApiClient = apiClient
): Promise<string> {
  const envId = accountEnvId.trim();
  if (!envId) throw new Error("missing_account_env_id");

  const bootstrap = await fetchSessionEnvBootstrap(client);
  const fromServer = (bootstrap.environments.find((e) => e.id === envId)?.partition_random_key || "")
    .trim()
    .toLowerCase();
  if (/^[a-f0-9]{32}$/.test(fromServer)) return fromServer;

  const persistRaw = (localPersistKey || "").replace(/^persist:/, "").trim().toLowerCase();
  const fromLocal = persistRaw.replace(/^hx-(?:whatsapp|telegram)-/, "");
  if (!/^[a-f0-9]{32}$/.test(fromLocal)) throw new Error("missing_partition_random_key");

  try {
    const patched = await patchSessionEnvironment(envId, { partition_random_key: fromLocal }, client);
    const ensured = (patched.partition_random_key || fromLocal).trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(ensured)) throw new Error("invalid_partition_random_key");
    return ensured;
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "not_found") throw error;
    const platform = persistRaw.includes("hx-telegram-") ? "telegram" : "whatsapp";
    const created = await createSessionEnvironment(
      {
        id: envId,
        name: platform === "telegram" ? t("环境 · TG") : t("环境 · WA"),
        platform,
        partition_random_key: fromLocal
      },
      client
    );
    const ensured = (created.partition_random_key || fromLocal).trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(ensured)) throw new Error("invalid_partition_random_key");
    return ensured;
  }
}
