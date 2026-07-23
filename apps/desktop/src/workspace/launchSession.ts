import type { Group, SessionEnv } from "@hx/shared-types";
import type { AuthUser } from "../api/types";
import type { FingerprintConfig, SessionEnvironmentDto } from "../api/sessionEnvApi";
import { createSessionEnvironment } from "../api/sessionEnvApi";

const ENV_KEY_PREFIX = "hx_desktop_session_envs";
const GROUPS_KEY_PREFIX = "hx_desktop_session_groups";
const FINGERPRINT_KEY_PREFIX = "hx_desktop_fingerprints";
const NICKNAME_MAX = 8;

export type LaunchSessionInput = {
  user: AuthUser;
  sessionEnvs: SessionEnv[];
  defaultGroupId?: string;
  fingerprint: FingerprintConfig;
};

export type LaunchSessionResult = {
  nextEnv: SessionEnv;
  nextEnvs: SessionEnv[];
  fingerprintConfigs: Record<string, FingerprintConfig>;
};

function envStorageKey(user: AuthUser): string {
  return `${ENV_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}

function groupsStorageKey(user: AuthUser): string {
  return `${GROUPS_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}

function fingerprintStorageKey(user: AuthUser): string {
  return `${FINGERPRINT_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}

function resolveAccountNickname(user: Pick<AuthUser, "nickname" | "username">): string {
  const n = (user.nickname || "").trim();
  if (n) return n.slice(0, NICKNAME_MAX);
  return (user.username || "").slice(0, NICKNAME_MAX) || "—";
}

function loadCachedGroups(user: AuthUser): Group[] {
  const fallback: Group[] = [
    { id: "g-default", name: "默认分组", isDefault: true },
    { id: "g-vip", name: "VIP 客户" }
  ];
  if (typeof localStorage === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(groupsStorageKey(user));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed) || parsed.length === 0) return fallback;
    return (parsed as unknown[])
      .map((g: unknown): Group | null => {
        if (!g || typeof g !== "object") return null;
        const v = g as Record<string, unknown>;
        const id = typeof v.id === "string" ? v.id : "";
        const name = typeof v.name === "string" ? v.name : "";
        if (!id || !name) return null;
        return { id, name, isDefault: v.isDefault === true };
      })
      .filter((g): g is Group => g !== null);
  } catch {
    return [{ id: "g-default", name: "默认分组", isDefault: true }];
  }
}

function envFromDto(e: SessionEnvironmentDto, user: AuthUser, prev?: SessionEnv | null): SessionEnv {
  const nickname = resolveAccountNickname(user);
  const fingerprintOn =
    e.fingerprint != null ? e.fingerprint.enabled !== false : prev?.fingerprintOn ?? true;
  return {
    id: e.id,
    groupId: e.group_id || "g-default",
    name: e.name,
    platform: e.platform === "telegram" ? "telegram" : "whatsapp",
    owner: user.username,
    nickname,
    loginStatus: prev?.loginStatus ?? "offline",
    proxyOn: false,
    fingerprintOn,
    lastSyncAt: prev?.lastSyncAt ?? "—"
  };
}

/** 生成本地环境草稿（含 id / 默认分组）。 */
export function createLocalSessionEnv(
  user: AuthUser,
  existing: SessionEnv[],
  groupId?: string
): SessionEnv {
  const randomId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const defaultGroupId =
    groupId ||
    loadCachedGroups(user).find((g) => g.isDefault)?.id ||
    loadCachedGroups(user)[0]?.id ||
    "g-default";
  return {
    id: `env-local-${randomId}`,
    groupId: defaultGroupId,
    name: `环境${existing.length + 1} · WA-NEW`,
    platform: "whatsapp",
    owner: user.username,
    nickname: resolveAccountNickname(user),
    loginStatus: "offline",
    proxyOn: false,
    fingerprintOn: true,
    lastSyncAt: "—"
  };
}

/** 远端创建环境（失败则回落本地草稿）。 */
export async function createSessionEnv(
  user: AuthUser,
  sessionEnvs: SessionEnv[],
  defaultGroupId: string | undefined,
  fingerprint: FingerprintConfig
): Promise<SessionEnv> {
  const draft = createLocalSessionEnv(user, sessionEnvs, defaultGroupId);
  try {
    const dto = await createSessionEnvironment({
      id: draft.id,
      name: draft.name,
      group_id: draft.groupId,
      platform: "whatsapp",
      fingerprint
    });
    return envFromDto(dto, user, draft);
  } catch {
    return draft;
  }
}

export function loadFingerprintConfigs(user: AuthUser): Record<string, FingerprintConfig> {
  try {
    return JSON.parse(localStorage.getItem(fingerprintStorageKey(user)) || "{}") as Record<
      string,
      FingerprintConfig
    >;
  } catch {
    return {};
  }
}

export function saveFingerprintConfig(
  user: AuthUser,
  envId: string,
  fingerprint: FingerprintConfig
): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    fingerprintStorageKey(user),
    JSON.stringify({ ...loadFingerprintConfigs(user), [envId]: fingerprint })
  );
}

export function saveLocalSessionEnvs(user: AuthUser, envs: SessionEnv[]): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(envStorageKey(user), JSON.stringify(envs));
}

/** 按指纹开关同步环境侧栏的 fingerprintOn。 */
export function withFingerprintFlag(env: SessionEnv, fingerprint: FingerprintConfig): SessionEnv {
  return { ...env, fingerprintOn: fingerprint.enabled !== false };
}

/** 将新环境追加到列表。 */
export function appendSessionEnv(envs: SessionEnv[], env: SessionEnv): SessionEnv[] {
  return [...envs, env];
}

/** 持久化环境列表与指纹配置，并返回最新指纹缓存。 */
export function persistLaunchSession(
  user: AuthUser,
  nextEnvs: SessionEnv[],
  envId: string,
  fingerprint: FingerprintConfig
): Record<string, FingerprintConfig> {
  saveLocalSessionEnvs(user, nextEnvs);
  saveFingerprintConfig(user, envId, fingerprint);
  return loadFingerprintConfigs(user);
}

/**
 * 创建指纹会话环境：远端创建（失败则本地草稿）+ 本地缓存指纹配置。
 * 不触碰 UI 状态；由调用方写入 React state / 关弹窗。
 * 本文件自包含启动所需逻辑，避免改动 sessionEnvironments.ts。
 */
export async function launchSession(input: LaunchSessionInput): Promise<LaunchSessionResult> {
  const { user, sessionEnvs, defaultGroupId, fingerprint } = input;
  const created = await createSessionEnv(user, sessionEnvs, defaultGroupId, fingerprint);
  const nextEnv = withFingerprintFlag(created, fingerprint);
  const nextEnvs = appendSessionEnv(sessionEnvs, nextEnv);
  const fingerprintConfigs = persistLaunchSession(user, nextEnvs, nextEnv.id, fingerprint);
  return { nextEnv, nextEnvs, fingerprintConfigs };
}
