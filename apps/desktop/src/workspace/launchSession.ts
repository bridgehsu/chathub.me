import { t } from "../i18n/t";
import type { Group, SessionEnv } from "@hx/shared-types";
import type { AuthUser } from "../api/types";
import type {
  FingerprintConfig,
  ProtocolConfig,
  ProxyConfig,
  SessionEnvironmentDto
} from "../api/sessionEnvApi";
import { createSessionEnvironment } from "../api/sessionEnvApi";
import { ApiError, isBackendDown } from "../api/errors";

const ENV_KEY = "hx_desktop_session_envs";
const GROUP_KEY = "hx_desktop_session_groups";
const FP_KEY = "hx_desktop_fingerprints";
const PROXY_KEY = "hx_desktop_proxies";
const PROTOCOL_KEY = "hx_desktop_protocols";
const PARTITION_KEY = "hx_desktop_partition_persist_keys";
const NICK_MAX = 8;

const FALLBACK_GROUPS: Group[] = [{ id: "g-default", name: t("默认分组"), isDefault: true }];

export type LaunchInput = {
  user: AuthUser;
  sessionEnvs: SessionEnv[];
  defaultGroupId?: string;
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  protocol: ProtocolConfig;
  platform?: "whatsapp" | "telegram";
};

export type LaunchResult = {
  nextEnv: SessionEnv;
  nextEnvs: SessionEnv[];
  /** 本机 Chromium partition 名（不含 persist:），形如 hx-whatsapp-<32hex>。 */
  partitionPersistKey: string;
  partitionPersistKeys: Record<string, string>;
  fingerprintConfigs: Record<string, FingerprintConfig>;
  proxyConfigs: Record<string, ProxyConfig>;
  protocolConfigs: Record<string, ProtocolConfig>;
};

const envKey = ({ tenant_id, user_id }: AuthUser) => `${ENV_KEY}:${tenant_id}:${user_id}`;
const groupKey = ({ tenant_id, user_id }: AuthUser) => `${GROUP_KEY}:${tenant_id}:${user_id}`;
const fpKey = ({ tenant_id, user_id }: AuthUser) => `${FP_KEY}:${tenant_id}:${user_id}`;
const proxyKey = ({ tenant_id, user_id }: AuthUser) => `${PROXY_KEY}:${tenant_id}:${user_id}`;
const protocolKey = ({ tenant_id, user_id }: AuthUser) => `${PROTOCOL_KEY}:${tenant_id}:${user_id}`;
const partitionPersistKey = ({ tenant_id, user_id }: AuthUser) =>
  `${PARTITION_KEY}:${tenant_id}:${user_id}`;

const nick = ({ nickname, username }: Pick<AuthUser, "nickname" | "username">) => {
  const n = (nickname || "").trim();
  return (n || username || "").slice(0, NICK_MAX) || "—";
};

const parseGroup = (g: unknown): Group | null => {
  if (!g || typeof g !== "object") return null;
  const { id, name, isDefault } = g as Record<string, unknown>;
  if (typeof id !== "string" || !id || typeof name !== "string" || !name) return null;
  return { id, name, isDefault: isDefault === true };
};

const loadGroups = (user: AuthUser): Group[] => {
  if (typeof localStorage === "undefined") return FALLBACK_GROUPS;
  try {
    const raw = localStorage.getItem(groupKey(user));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed) || parsed.length === 0) return FALLBACK_GROUPS;
    return (parsed as unknown[]).map(parseGroup).filter((g): g is Group => g !== null);
  } catch {
    return [{ id: "g-default", name: t("默认分组"), isDefault: true }];
  }
};

const fromDto = (
  e: SessionEnvironmentDto,
  user: AuthUser,
  prev?: SessionEnv | null,
  proxy?: ProxyConfig
): SessionEnv => ({
  id: e.id,
  groupId: e.group_id || "g-default",
  name: e.name,
  platform: e.platform === "telegram" ? "telegram" : "whatsapp",
  owner: user.username,
  nickname: nick(user),
  loginStatus: prev?.loginStatus ?? "offline",
  proxyOn: proxy?.enabled === true || e.proxy?.enabled === true,
  fingerprintOn:
    e.fingerprint != null ? e.fingerprint.enabled !== false : prev?.fingerprintOn ?? true,
  lastSyncAt: prev?.lastSyncAt ?? "—"
});

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** 32 位十六进制随机串（与协议号长度一致）。 */
export const randomHex32 = (): string => {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${uid().replace(/-/g, "")}${uid().replace(/-/g, "")}`.slice(0, 32);
};

/**
 * 为本机会话分配固定 partition 名：`hx-whatsapp|telegram-<32hex>`。
 * 有合法 32 hex（协议号 = partition_random_key）则直接用该码，便于同号共享登录态。
 */
export const newPartitionPersistName = (
  platform: "whatsapp" | "telegram" = "whatsapp",
  protocol?: ProtocolConfig
): string => {
  const prefix = platform === "telegram" ? "hx-telegram-" : "hx-whatsapp-";
  const code = (protocol?.protocol_code || "").trim().toLowerCase();
  if (/^[a-f0-9]{32}$/.test(code)) return `${prefix}${code}`;
  return `${prefix}${randomHex32()}`;
};

/** 从 persist 名取出明文 32 位随机码（协议号）。 */
export const partitionRandomKeyFromPersistName = (persistName: string): string | null => {
  const raw = persistName.replace(/^persist:/, "").trim().toLowerCase();
  const stripped = raw.replace(/^hx-(?:whatsapp|telegram)-/, "");
  return /^[a-f0-9]{32}$/.test(stripped) ? stripped : null;
};

/** 由 32 位码拼本机 partition 名。 */
export const persistNameFromPartitionRandomKey = (
  key: string,
  platform: "whatsapp" | "telegram" = "whatsapp"
): string => {
  const normalized = key.trim().toLowerCase();
  const prefix = platform === "telegram" ? "hx-telegram-" : "hx-whatsapp-";
  return `${prefix}${normalized}`;
};

export const createLocalEnv = (
  user: AuthUser,
  existing: SessionEnv[],
  groupId?: string,
  platform: "whatsapp" | "telegram" = "whatsapp"
): SessionEnv => {
  const groups = loadGroups(user);
  const gid = groupId || groups.find((g) => g.isDefault)?.id || groups[0]?.id || "g-default";
  const tag = platform === "telegram" ? "TG-NEW" : "WA-NEW";
  return {
    id: `env-local-${uid()}`,
    groupId: gid,
    name: `环境${existing.length + 1} · ${tag}`,
    platform,
    owner: user.username,
    nickname: nick(user),
    loginStatus: "offline",
    proxyOn: false,
    fingerprintOn: true,
    lastSyncAt: "—"
  };
};

export type CreateEnvResult = {
  env: SessionEnv;
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  protocol: ProtocolConfig;
};

/** 创建会话环境记录（API 优先，失败则本地草稿）；不打开 WebUI / 不建 partition。 */
export const createEnv = async ({
  user,
  sessionEnvs,
  defaultGroupId,
  fingerprint,
  proxy,
  protocol,
  platform = "whatsapp",
  partitionRandomKey
}: LaunchInput & { partitionRandomKey?: string | null }): Promise<CreateEnvResult> => {
  const draft = createLocalEnv(user, sessionEnvs, defaultGroupId, platform);
  const offline: CreateEnvResult = {
    env: { ...draft, proxyOn: proxy.enabled === true },
    fingerprint,
    proxy,
    protocol
  };
  try {
    const dto = await createSessionEnvironment({
      id: draft.id,
      name: draft.name,
      group_id: draft.groupId,
      platform,
      fingerprint,
      proxy,
      protocol,
      ...(partitionRandomKey ? { partition_random_key: partitionRandomKey } : {})
    });
    return {
      env: fromDto(dto, user, draft, dto.proxy ?? proxy),
      fingerprint: dto.fingerprint ?? fingerprint,
      proxy: dto.proxy ?? proxy,
      protocol: dto.protocol ?? protocol
    };
  } catch (error) {
    // 仅网络/后端不可达时降级本地草稿；参数错误等应抛出，避免「看起来创建成功但云端无环境」。
    if (isBackendDown(error) || (error instanceof ApiError && error.code === "server_error")) {
      return offline;
    }
    throw error;
  }
};

const loadMap = <T,>(key: string): Record<string, T> => {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") as Record<string, T>;
  } catch {
    return {};
  }
};

export const loadFp = (user: AuthUser): Record<string, FingerprintConfig> => loadMap(fpKey(user));
export const loadProxyConfigs = (user: AuthUser): Record<string, ProxyConfig> => loadMap(proxyKey(user));
export const loadProtocolConfigs = (user: AuthUser): Record<string, ProtocolConfig> =>
  loadMap(protocolKey(user));

/** 本机 partition 绑定（对齐 example 的固定 persist: 名；用于环境包恢复）。 */
export const loadPartitionPersistKeys = (user: AuthUser): Record<string, string> =>
  loadMap(partitionPersistKey(user));

export const savePartitionPersistKey = (user: AuthUser, envId: string, key: string): void => {
  if (typeof localStorage === "undefined") return;
  const normalized = key.replace(/^persist:/, "").trim();
  if (!normalized) return;
  localStorage.setItem(
    partitionPersistKey(user),
    JSON.stringify({ ...loadPartitionPersistKeys(user), [envId]: normalized })
  );
};

/** 已有绑定则复用；否则新分配 32 位随机 partition 名并落盘。 */
export const ensurePartitionPersistKey = (
  user: AuthUser,
  envId: string,
  platform: "whatsapp" | "telegram" = "whatsapp",
  protocol?: ProtocolConfig
): string => {
  const existing = (loadPartitionPersistKeys(user)[envId] || "").replace(/^persist:/, "").trim();
  if (existing) return existing;
  const next = newPartitionPersistName(platform, protocol);
  savePartitionPersistKey(user, envId, next);
  return next;
};

/** 旧版：partition = hx-whatsapp- + sha256(tenant|user|envId).slice(0,24)。缺绑定时一次性迁到 localStorage，避免已登录会话失效。 */
export const migrateLegacyPartitionPersistKey = async (
  user: AuthUser,
  envId: string,
  platform: "whatsapp" | "telegram" = "whatsapp"
): Promise<string> => {
  const existing = (loadPartitionPersistKeys(user)[envId] || "").replace(/^persist:/, "").trim();
  if (existing) return existing;
  const prefix = platform === "telegram" ? "hx-telegram-" : "hx-whatsapp-";
  const parts = [user.tenant_id, user.user_id, envId || "default"].join("|");
  let suffix = randomHex32().slice(0, 24);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts));
    suffix = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 24);
  }
  const name = `${prefix}${suffix}`;
  savePartitionPersistKey(user, envId, name);
  return name;
};

export const saveFp = (user: AuthUser, envId: string, fingerprint: FingerprintConfig): void => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(fpKey(user), JSON.stringify({ ...loadFp(user), [envId]: fingerprint }));
};

export const saveProxyConfig = (user: AuthUser, envId: string, proxy: ProxyConfig): void => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(proxyKey(user), JSON.stringify({ ...loadProxyConfigs(user), [envId]: proxy }));
};

export const saveProtocolConfig = (user: AuthUser, envId: string, protocol: ProtocolConfig): void => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    protocolKey(user),
    JSON.stringify({ ...loadProtocolConfigs(user), [envId]: protocol })
  );
};

export const saveEnvs = (user: AuthUser, envs: SessionEnv[]): void => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(envKey(user), JSON.stringify(envs));
};

export const withFp = (
  env: SessionEnv,
  fingerprint: FingerprintConfig,
  proxy: ProxyConfig
): SessionEnv => ({
  ...env,
  fingerprintOn: fingerprint.enabled !== false,
  proxyOn: proxy.enabled === true
});

export const appendEnv = (envs: SessionEnv[], env: SessionEnv): SessionEnv[] => [...envs, env];

export const persist = (
  user: AuthUser,
  nextEnvs: SessionEnv[],
  envId: string,
  fingerprint: FingerprintConfig,
  proxy: ProxyConfig,
  protocol: ProtocolConfig
): Pick<LaunchResult, "fingerprintConfigs" | "proxyConfigs" | "protocolConfigs"> => {
  saveEnvs(user, nextEnvs);
  saveFp(user, envId, fingerprint);
  saveProxyConfig(user, envId, proxy);
  saveProtocolConfig(user, envId, protocol);
  return {
    fingerprintConfigs: loadFp(user),
    proxyConfigs: loadProxyConfigs(user),
    protocolConfigs: loadProtocolConfigs(user)
  };
};

/** 创建指纹会话环境并写入本机缓存（分配 partition id；不打开 WebUI）。 */
export const launchSession = async (input: LaunchInput): Promise<LaunchResult> => {
  const { user, sessionEnvs, protocol, platform = "whatsapp" } = input;
  const partitionPersistKey = newPartitionPersistName(platform, protocol);
  const partitionRandomKey = partitionRandomKeyFromPersistName(partitionPersistKey);
  const created = await createEnv({ ...input, partitionRandomKey });
  const nextEnv = withFp(created.env, created.fingerprint, created.proxy);
  const nextEnvs = appendEnv(sessionEnvs, nextEnv);
  savePartitionPersistKey(user, nextEnv.id, partitionPersistKey);
  return {
    nextEnv,
    nextEnvs,
    partitionPersistKey,
    partitionPersistKeys: loadPartitionPersistKeys(user),
    ...persist(user, nextEnvs, nextEnv.id, created.fingerprint, created.proxy, created.protocol)
  };
};
