import type { Group, SessionEnv } from "@hx/shared-types";
import type { AuthUser } from "../api/types";
import type {
  FingerprintConfig,
  ProtocolConfig,
  ProxyConfig,
  SessionEnvironmentDto
} from "../api/sessionEnvApi";
import { createSessionEnvironment } from "../api/sessionEnvApi";

const ENV_KEY = "hx_desktop_session_envs";
const GROUP_KEY = "hx_desktop_session_groups";
const FP_KEY = "hx_desktop_fingerprints";
const PROXY_KEY = "hx_desktop_proxies";
const PROTOCOL_KEY = "hx_desktop_protocols";
const PARTITION_KEY = "hx_desktop_partition_persist_keys";
const NICK_MAX = 8;

const FALLBACK_GROUPS: Group[] = [
  { id: "g-default", name: "默认分组", isDefault: true },
  { id: "g-vip", name: "VIP 客户" }
];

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
    return [{ id: "g-default", name: "默认分组", isDefault: true }];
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

export const createEnv = async (
  user: AuthUser,
  sessionEnvs: SessionEnv[],
  defaultGroupId: string | undefined,
  fingerprint: FingerprintConfig,
  proxy: ProxyConfig,
  protocol: ProtocolConfig,
  platform: "whatsapp" | "telegram" = "whatsapp"
): Promise<{ env: SessionEnv; fingerprint: FingerprintConfig; proxy: ProxyConfig; protocol: ProtocolConfig }> => {
  const draft = createLocalEnv(user, sessionEnvs, defaultGroupId, platform);
  try {
    const dto = await createSessionEnvironment({
      id: draft.id,
      name: draft.name,
      group_id: draft.groupId,
      platform,
      fingerprint,
      proxy,
      protocol
    });
    return {
      env: fromDto(dto, user, draft, dto.proxy ?? proxy),
      fingerprint: dto.fingerprint ?? fingerprint,
      proxy: dto.proxy ?? proxy,
      protocol: dto.protocol ?? protocol
    };
  } catch {
    return { env: { ...draft, proxyOn: proxy.enabled === true }, fingerprint, proxy, protocol };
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

/** 创建指纹会话环境（不碰 UI）。 */
export const launchSession = async ({
  user,
  sessionEnvs,
  defaultGroupId,
  fingerprint,
  proxy,
  protocol,
  platform = "whatsapp"
}: LaunchInput): Promise<LaunchResult> => {
  const created = await createEnv(
    user,
    sessionEnvs,
    defaultGroupId,
    fingerprint,
    proxy,
    protocol,
    platform
  );
  const nextEnv = withFp(created.env, created.fingerprint, created.proxy);
  const nextEnvs = appendEnv(sessionEnvs, nextEnv);
  return {
    nextEnv,
    nextEnvs,
    ...persist(user, nextEnvs, nextEnv.id, created.fingerprint, created.proxy, created.protocol)
  };
};
