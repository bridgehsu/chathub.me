import { t } from "../i18n/t";
import { sessionEnvs as defaultSessionEnvs } from "@hx/mock-data";
import type { Group, SessionEnv } from "@hx/shared-types";
import type { AuthUser } from "../api/types";
import type { FingerprintConfig, SessionEnvBootstrap, SessionEnvGroupDto, SessionEnvironmentDto } from "../api/sessionEnvApi";
import {
  createSessionEnvironment,
  createSessionEnvGroup,
  deleteSessionEnvironment,
  deleteSessionEnvGroup,
  fetchSessionEnvBootstrap,
  patchSessionEnvironment,
  renameSessionEnvGroup
} from "../api/sessionEnvApi";
import { ApiError } from "../api/errors";
import { loadPartitionPersistKeys, loadProtocolConfigs, saveProxyConfig, saveProtocolConfig, savePartitionPersistKey, persistNameFromPartitionRandomKey, partitionRandomKeyFromPersistName } from "./launchSession";

const KEY_PREFIX = "hx_desktop_session_envs";
const GROUPS_KEY_PREFIX = "hx_desktop_session_groups";
const COLLAPSED_KEY_PREFIX = "hx_desktop_group_collapsed";
const FINGERPRINT_KEY_PREFIX = "hx_desktop_fingerprints";
const FINGERPRINT_DIRTY_KEY_PREFIX = "hx_desktop_fingerprints_dirty";
const NICKNAME_MAX = 8;

function storageKey(user: AuthUser): string {
  return `${KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}
function groupsStorageKey(user: AuthUser): string {
  return `${GROUPS_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}
function collapsedStorageKey(user: AuthUser): string {
  return `${COLLAPSED_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}
function fingerprintStorageKey(user: AuthUser): string { return `${FINGERPRINT_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`; }
function fingerprintDirtyStorageKey(user: AuthUser): string {
  return `${FINGERPRINT_DIRTY_KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}
function isCurrentFingerprintConfig(value: unknown): value is FingerprintConfig {
  if (!value || typeof value !== "object") return false;
  const config = value as { cpu_cores?: unknown; memory?: unknown };
  return (config.cpu_cores === "system_default" || [2, 4, 8, 12].includes(config.cpu_cores as number)) && (config.memory === "system_default" || [4, 8, 16, 32].includes(config.memory as number));
}
/** 旧本地缓存可能缺少 WebGL 字段；补空字符串以匹配当前 FingerprintConfig。 */
function normalizeFingerprintConfig(value: FingerprintConfig): FingerprintConfig {
  return {
    ...value,
    webgl_vendor: typeof value.webgl_vendor === "string" ? value.webgl_vendor : "",
    webgl_renderer: typeof value.webgl_renderer === "string" ? value.webgl_renderer : ""
  };
}
export function loadFingerprintConfigs(user: AuthUser): Record<string, FingerprintConfig> {
  try {
    const raw = JSON.parse(localStorage.getItem(fingerprintStorageKey(user)) || "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(raw)
        .filter(([, config]) => isCurrentFingerprintConfig(config))
        .map(([id, config]) => [id, normalizeFingerprintConfig(config as FingerprintConfig)])
    );
  } catch { return {}; }
}
export function saveFingerprintConfig(user: AuthUser, envId: string, fingerprint: FingerprintConfig): void {
  if (typeof localStorage === "undefined") return;
  if (!isCurrentFingerprintConfig(fingerprint)) return;
  localStorage.setItem(fingerprintStorageKey(user), JSON.stringify({ ...loadFingerprintConfigs(user), [envId]: fingerprint }));
}

function loadFingerprintDirtyIds(user: AuthUser): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(fingerprintDirtyStorageKey(user)) || "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function markFingerprintDirty(user: AuthUser, envId: string): void {
  if (typeof localStorage === "undefined") return;
  const next = Array.from(new Set([...loadFingerprintDirtyIds(user), envId]));
  localStorage.setItem(fingerprintDirtyStorageKey(user), JSON.stringify(next));
}

export function clearFingerprintDirty(user: AuthUser, envId: string): void {
  if (typeof localStorage === "undefined") return;
  const next = loadFingerprintDirtyIds(user).filter((id) => id !== envId);
  localStorage.setItem(fingerprintDirtyStorageKey(user), JSON.stringify(next));
}

/** 侧栏 @ 展示：优先账号昵称，否则用户名前 8 字。 */
export function resolveAccountNickname(user: Pick<AuthUser, "nickname" | "username">): string {
  const n = (user.nickname || "").trim();
  if (n) return n.slice(0, NICKNAME_MAX);
  return (user.username || "").slice(0, NICKNAME_MAX) || "—";
}

/** 与心跳同步展示一致的本地时间格式。 */
export function formatEnvSyncAt(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function safeSessionEnv(value: unknown, fallbackNickname: string): SessionEnv | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const id = typeof v.id === "string" ? v.id : "";
  const name = typeof v.name === "string" ? v.name : "";
  const groupId = typeof v.groupId === "string" ? v.groupId : "g-default";
  if (!id || !name) return null;
  const owner = typeof v.owner === "string" ? v.owner : "local";
  const nicknameRaw = typeof v.nickname === "string" ? v.nickname.trim() : "";
  return {
    id,
    groupId,
    name,
    platform: v.platform === "telegram" ? "telegram" : "whatsapp",
    owner,
    nickname: (nicknameRaw || fallbackNickname).slice(0, NICKNAME_MAX),
    loginStatus: v.loginStatus === "online" || v.loginStatus === "logged_out" ? v.loginStatus : "offline",
    proxyOn: false,
    fingerprintOn: v.fingerprintOn !== false,
    lastSyncAt: typeof v.lastSyncAt === "string" ? v.lastSyncAt : "—"
  };
}

function withAccountNickname(envs: SessionEnv[], nickname: string): SessionEnv[] {
  return envs.map((e) => ({
    ...e,
    nickname,
    proxyOn: false
  }));
}

function groupFromDto(g: SessionEnvGroupDto): Group {
  return { id: g.id, name: g.name, isDefault: g.is_default };
}

function envFromDto(e: SessionEnvironmentDto, user: AuthUser, prev?: SessionEnv | null): SessionEnv {
  const nickname = resolveAccountNickname(user);
  const fingerprintOn =
    e.fingerprint != null
      ? e.fingerprint.enabled !== false
      : prev?.fingerprintOn ?? true;
  return {
    id: e.id,
    groupId: e.group_id || "g-default",
    name: e.name,
    platform: e.platform === "telegram" ? "telegram" : "whatsapp",
    owner: user.username,
    nickname,
    loginStatus: prev?.loginStatus ?? "offline",
    proxyOn: e.proxy?.enabled === true || prev?.proxyOn === true,
    fingerprintOn,
    lastSyncAt: prev?.lastSyncAt ?? "—"
  };
}

/** 仅默认分组；勿再塞本地假 id（如 g-vip），否则同步时会按名反复在后端新建「VIP 客户」。 */
function defaultLocalGroups(): Group[] {
  return [{ id: "g-default", name: t("默认分组"), isDefault: true }];
}

/** 侧栏/缓存按「同名只留一条」折叠；默认分组优先保留 isDefault。 */
export function dedupeGroupsByName(groups: Group[]): Group[] {
  const out: Group[] = [];
  const seen = new Map<string, number>();
  for (const g of groups) {
    const key = g.name.trim().toLowerCase();
    if (!key) continue;
    const idx = seen.get(key);
    if (idx == null) {
      seen.set(key, out.length);
      out.push(g);
      continue;
    }
    // 后来的若是默认分组，替换先前的同名非默认
    if (g.isDefault && !out[idx].isDefault) out[idx] = g;
  }
  return out;
}

/** 把会话环境的 groupId 映射到去重后仍存在的分组（同名落到保留 id）。 */
export function remapEnvsToDedupedGroups(envs: SessionEnv[], groups: Group[], previousGroups: Group[]): SessionEnv[] {
  const keepByName = new Map<string, string>();
  for (const g of groups) {
    const key = g.name.trim().toLowerCase();
    if (key && !keepByName.has(key)) keepByName.set(key, g.id);
  }
  const idToKeep = new Map<string, string>();
  for (const g of previousGroups) {
    const key = g.name.trim().toLowerCase();
    const keepId = keepByName.get(key);
    if (keepId) idToKeep.set(g.id, keepId);
  }
  for (const g of groups) idToKeep.set(g.id, g.id);
  const fallback = groups.find((g) => g.isDefault)?.id || groups[0]?.id;
  return envs.map((e) => {
    const mapped = idToKeep.get(e.groupId) || keepByName.get(e.groupId) || fallback || e.groupId;
    return mapped === e.groupId ? e : { ...e, groupId: mapped };
  });
}

export function loadCachedGroups(user: AuthUser): Group[] {
  if (typeof localStorage === "undefined") {
    return defaultLocalGroups();
  }
  try {
    const raw = localStorage.getItem(groupsStorageKey(user));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return defaultLocalGroups();
    }
    const groups = (parsed as unknown[])
      .map((g: unknown): Group | null => {
        if (!g || typeof g !== "object") return null;
        const v = g as Record<string, unknown>;
        const id = typeof v.id === "string" ? v.id : "";
        const name = typeof v.name === "string" ? v.name : "";
        if (!id || !name) return null;
        return { id, name, isDefault: v.isDefault === true };
      })
      .filter((g): g is Group => g !== null);
    return dedupeGroupsByName(groups);
  } catch {
    return defaultLocalGroups();
  }
}

export function saveCachedGroups(user: AuthUser, groups: Group[]): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(groupsStorageKey(user), JSON.stringify(dedupeGroupsByName(groups)));
}

export function loadCollapsedGroupIds(user: AuthUser): Set<string> {
  if (typeof localStorage === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(collapsedStorageKey(user));
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveCollapsedGroupIds(user: AuthUser, ids: Set<string>): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(collapsedStorageKey(user), JSON.stringify([...ids]));
}

export function loadSessionEnvironments(user: AuthUser): SessionEnv[] {
  const nickname = resolveAccountNickname(user);
  if (typeof localStorage === "undefined") return withAccountNickname(defaultSessionEnvs, nickname);
  try {
    const raw = localStorage.getItem(storageKey(user));
    const parsed = raw ? JSON.parse(raw) : [];
    const local = Array.isArray(parsed)
      ? parsed.map((x) => safeSessionEnv(x, nickname)).filter((x): x is SessionEnv => !!x)
      : [];
    if (local.length > 0) return withAccountNickname(local, nickname);
    // 无缓存时不再强制塞 mock 环境（避免与后端真实环境混杂）；保留 mock 仅作浏览器 ?mock 兜底
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    if (params?.has("mock")) return withAccountNickname(defaultSessionEnvs, nickname);
    return [];
  } catch {
    return [];
  }
}

export function createLocalSessionEnvironment(
  user: AuthUser,
  existing: SessionEnv[],
  groupId?: string,
  platform: "whatsapp" | "telegram" = "whatsapp"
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
  const tag = platform === "telegram" ? "TG-NEW" : "WA-NEW";
  return {
    id: `env-local-${randomId}`,
    groupId: defaultGroupId,
    name: `环境${existing.length + 1} · ${tag}`,
    platform,
    owner: user.username,
    nickname: resolveAccountNickname(user),
    loginStatus: "offline",
    proxyOn: false,
    fingerprintOn: true,
    lastSyncAt: "—"
  };
}

export function saveLocalSessionEnvironments(user: AuthUser, envs: SessionEnv[]): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(storageKey(user), JSON.stringify(envs));
}

/** 按环境更新最近同步时间（presence 心跳成功后）。 */
export function applyEnvSyncTimes(
  envs: SessionEnv[],
  syncs: Array<{ env_id: string; synced_at: string }>
): SessionEnv[] {
  if (syncs.length === 0) return envs;
  const map = new Map(syncs.map((s) => [s.env_id, s.synced_at]));
  let changed = false;
  const next = envs.map((e) => {
    const at = map.get(e.id);
    if (!at || at === e.lastSyncAt) return e;
    changed = true;
    return { ...e, lastSyncAt: at };
  });
  return changed ? next : envs;
}

function mergeLoginState(serverEnvs: SessionEnv[], previous: SessionEnv[]): SessionEnv[] {
  const prevMap = new Map(previous.map((e) => [e.id, e]));
  return serverEnvs.map((e) => {
    const p = prevMap.get(e.id);
    if (!p) return e;
    return {
      ...e,
      loginStatus: p.loginStatus,
      fingerprintOn: p.fingerprintOn,
      lastSyncAt: p.lastSyncAt !== "—" ? p.lastSyncAt : e.lastSyncAt
    };
  });
}

function fromBootstrap(data: SessionEnvBootstrap, user: AuthUser, previous: SessionEnv[]): {
  groups: Group[];
  envs: SessionEnv[];
} {
  const prevMap = new Map(previous.map((e) => [e.id, e]));
  const rawGroups = data.groups.map(groupFromDto);
  const groups = dedupeGroupsByName(rawGroups);
  const envs = data.environments.map((e) => {
    if (e.fingerprint) saveFingerprintConfig(user, e.id, e.fingerprint);
    if (e.proxy) saveProxyConfig(user, e.id, e.proxy);
    if (e.protocol) saveProtocolConfig(user, e.id, e.protocol);
    const key = (e.partition_random_key || "").trim().toLowerCase();
    if (/^[a-f0-9]{32}$/.test(key)) {
      const platform = e.platform === "telegram" ? "telegram" : "whatsapp";
      savePartitionPersistKey(user, e.id, persistNameFromPartitionRandomKey(key, platform));
    }
    return envFromDto(e, user, prevMap.get(e.id) ?? null);
  });
  const remapped = remapEnvsToDedupedGroups(envs, groups, rawGroups);
  return { groups, envs: mergeLoginState(remapped, previous) };
}

/**
 * HX 系统登录后：按 account_envs.partition_random_key 拉取远端环境包恢复本机 partition。
 * skip_if_local_ready：WA 看 IndexedDB；TG 看 Local Storage auth_key。按 platform 选 importer。
 */
export async function restoreRemotePartitionsAfterLogin(
  user: AuthUser,
  envs: SessionEnv[]
): Promise<void> {
  const wa = window.hx?.wa;
  const tg = window.hx?.tg;
  if (!wa?.importPartitionSnapshot && !tg?.importPartitionSnapshot) return;
  const token = (await import("../api/apiClient.js")).apiClient.tokens.getAccess() || "";
  const { resolveElectronApiBaseUrl } = await import("../api/resolveApiBaseUrl.js");
  const apiBaseUrl = resolveElectronApiBaseUrl();
  const keys = loadPartitionPersistKeys(user);
  for (const env of envs) {
    const persist = (keys[env.id] || "").replace(/^persist:/, "").trim();
    const randomKey = partitionRandomKeyFromPersistName(persist);
    if (!randomKey) continue;
    const isTelegram = env.platform === "telegram";
    const importer = isTelegram ? tg?.importPartitionSnapshot : wa?.importPartitionSnapshot;
    if (!importer) continue;
    try {
      await importer({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        account_env_id: env.id,
        partition_persist_key: persist,
        remote_partition_random_key: randomKey,
        skip_if_local_ready: true,
        access_token: token || undefined,
        api_base_url: apiBaseUrl,
        platform: isTelegram ? "tg" : "wa"
      });
    } catch {
      /* 单条失败不阻断其余会话 */
    }
  }
}

/**
 * 从后端拉取分组+环境；把仅存在于本地的分组/环境补传到后端（环境保留原 id，避免 WA partition 丢失）。
 */
export async function syncSessionEnvironmentsFromServer(
  user: AuthUser,
  previous: SessionEnv[]
): Promise<{ groups: Group[]; envs: SessionEnv[] } | null> {
  try {
    let data = await fetchSessionEnvBootstrap();
    const localGroups = loadCachedGroups(user);
    const serverGroupIds = new Set(data.groups.map((g) => g.id));
    const groupIdRemap = new Map<string, string>();

    // 本地离线新建的分组：优先按 id / 同名复用后端分组，避免「VIP 客户」一类假本地 id 被反复创建
    const serverByName = new Map<string, string>();
    for (const g of data.groups) {
      const key = g.name.trim().toLowerCase();
      if (key && !serverByName.has(key)) serverByName.set(key, g.id);
    }
    for (const lg of localGroups) {
      if (serverGroupIds.has(lg.id)) {
        groupIdRemap.set(lg.id, lg.id);
        continue;
      }
      if (lg.isDefault) {
        const def = data.groups.find((g) => g.is_default);
        if (def) groupIdRemap.set(lg.id, def.id);
        continue;
      }
      const nameKey = lg.name.trim().toLowerCase();
      const existingId = nameKey ? serverByName.get(nameKey) : undefined;
      if (existingId) {
        groupIdRemap.set(lg.id, existingId);
        continue;
      }
      try {
        const created = await createSessionEnvGroup(lg.name);
        groupIdRemap.set(lg.id, created.id);
        serverGroupIds.add(created.id);
        if (nameKey) serverByName.set(nameKey, created.id);
        data.groups.push(created);
      } catch {
        /* skip */
      }
    }

    const serverIds = new Set(data.environments.map((e) => e.id));
    const defaultGroupId =
      data.groups.find((g) => g.is_default)?.id || data.groups[0]?.id || null;

    for (const local of previous) {
      if (serverIds.has(local.id)) continue;
      if (!defaultGroupId) continue;
      const mappedGroup =
        groupIdRemap.get(local.groupId) ||
        (data.groups.some((g) => g.id === local.groupId) ? local.groupId : defaultGroupId);
      try {
        await createSessionEnvironment({
          id: local.id,
          name: local.name,
          group_id: mappedGroup,
          platform: local.platform === "telegram" ? "telegram" : "whatsapp"
        });
      } catch (err) {
        if (!(err instanceof ApiError && err.code === "conflict")) {
          /* skip this local env */
        }
      }
    }

    // 已在服务端的环境：若本地改过分组且映射后不同，尝试 PATCH
    for (const local of previous) {
      if (!serverIds.has(local.id)) continue;
      const mapped = groupIdRemap.get(local.groupId) || local.groupId;
      const serverEnv = data.environments.find((e) => e.id === local.id);
      if (!serverEnv || !mapped || serverEnv.group_id === mapped) continue;
      if (!data.groups.some((g) => g.id === mapped)) continue;
      try {
        await patchSessionEnvironment(local.id, { group_id: mapped });
      } catch {
        /* ignore */
      }
    }

    // 离线编辑过的指纹：补传 PATCH，避免回到在线后丢配置
    const fps = loadFingerprintConfigs(user);
    for (const envId of loadFingerprintDirtyIds(user)) {
      const fp = fps[envId];
      if (!fp || !serverIds.has(envId)) continue;
      try {
        await patchSessionEnvironment(envId, { fingerprint: fp });
        clearFingerprintDirty(user, envId);
      } catch {
        /* keep dirty for next sync */
      }
    }

    data = await fetchSessionEnvBootstrap();
    const merged = fromBootstrap(data, user, previous);
    saveCachedGroups(user, merged.groups);
    saveLocalSessionEnvironments(user, merged.envs);
    return merged;
  } catch {
    return null;
  }
}

export async function createGroupRemote(user: AuthUser, name: string): Promise<Group> {
  const dto = await createSessionEnvGroup(name.trim());
  const group = groupFromDto(dto);
  const groups = [...loadCachedGroups(user).filter((g) => g.id !== group.id), group];
  saveCachedGroups(user, groups);
  return group;
}

export async function renameGroupRemote(user: AuthUser, groupId: string, name: string): Promise<Group> {
  const dto = await renameSessionEnvGroup(groupId, name.trim());
  const group = groupFromDto(dto);
  const groups = loadCachedGroups(user).map((g) => (g.id === group.id ? group : g));
  saveCachedGroups(user, groups);
  return group;
}

export async function deleteGroupRemote(
  user: AuthUser,
  groupId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await deleteSessionEnvGroup(groupId);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 400 || e.reasonCode === "default_group_forbidden")) {
      return { ok: false, error: e.message || t("默认分组不可删除") };
    }
    // 离线/本地分组：继续清本地缓存
  }
  const all = loadSessionEnvironments(user);
  const remaining = all.filter((e) => e.groupId !== groupId);
  const removed = all.filter((e) => e.groupId === groupId);
  const groups = loadCachedGroups(user).filter((g) => g.id !== groupId);
  saveCachedGroups(user, groups);
  saveLocalSessionEnvironments(user, remaining);
  for (const env of removed) removeLocalEnvExtras(user, env.id);
  return { ok: true };
}

export async function deleteEnvironmentRemote(
  user: AuthUser,
  envId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const protocol = loadProtocolConfigs(user)[envId];
  const persistKey = loadPartitionPersistKeys(user)[envId];
  // 先关 TG 原生视图（若有），再清 partition；避免删盘后 set-bounds/set-visible 撞上正在销毁的 WebContentsView。
  try {
    await window.hx?.tg?.closeEnvironment?.({ account_env_id: envId });
  } catch {
    /* ignore */
  }
  const partitionResult = await window.hx?.wa?.deletePartitionStorage({
    tenant_id: user.tenant_id,
    user_id: user.user_id,
    account_env_id: envId,
    partition_persist_key: persistKey,
    protocol_account_id: protocol?.protocol_code
  });
  if (!partitionResult?.deleted) {
    return { ok: false, error: `本机登录数据清理失败：${partitionResult?.error || "desktop_bridge_unavailable"}` };
  }
  try {
    await deleteSessionEnvironment(envId);
  } catch {
    return { ok: false, error: t("后端会话删除失败；本机 partition 已清理") };
  }
  const remaining = loadSessionEnvironments(user).filter((e) => e.id !== envId);
  saveLocalSessionEnvironments(user, remaining);
  removeLocalEnvExtras(user, envId);
  return { ok: true };
}

function removeLocalEnvExtras(user: AuthUser, envId: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    const fp = loadFingerprintConfigs(user);
    if (envId in fp) {
      delete fp[envId];
      localStorage.setItem(fingerprintStorageKey(user), JSON.stringify(fp));
    }
  } catch {
    /* ignore */
  }
  clearFingerprintDirty(user, envId);
  try {
    const proxyKey = `hx_desktop_proxies:${user.tenant_id}:${user.user_id}`;
    const proxy = JSON.parse(localStorage.getItem(proxyKey) || "{}") as Record<string, unknown>;
    if (envId in proxy) {
      delete proxy[envId];
      localStorage.setItem(proxyKey, JSON.stringify(proxy));
    }
  } catch {
    /* ignore */
  }
  try {
    const protocolKey = `hx_desktop_protocols:${user.tenant_id}:${user.user_id}`;
    const protocol = JSON.parse(localStorage.getItem(protocolKey) || "{}") as Record<string, unknown>;
    if (envId in protocol) {
      delete protocol[envId];
      localStorage.setItem(protocolKey, JSON.stringify(protocol));
    }
  } catch {
    /* ignore */
  }
}

export async function createEnvironmentRemote(
  user: AuthUser,
  existing: SessionEnv[],
  groupId?: string,
  fingerprint?: FingerprintConfig,
  platform: "whatsapp" | "telegram" = "whatsapp"
): Promise<SessionEnv> {
  const draft = createLocalSessionEnvironment(user, existing, groupId, platform);
  try {
    const dto = await createSessionEnvironment({
      id: draft.id,
      name: draft.name,
      group_id: draft.groupId,
      platform,
      fingerprint
    });
    return envFromDto(dto, user, draft);
  } catch {
    return draft;
  }
}

export async function renameEnvironmentRemote(
  user: AuthUser,
  env: SessionEnv,
  name: string
): Promise<SessionEnv> {
  try {
    const dto = await patchSessionEnvironment(env.id, { name: name.trim() });
    return envFromDto(dto, user, { ...env, name: name.trim() });
  } catch {
    return { ...env, name: name.trim() };
  }
}

export async function moveEnvironmentRemote(
  user: AuthUser,
  env: SessionEnv,
  groupId: string
): Promise<SessionEnv> {
  try {
    const dto = await patchSessionEnvironment(env.id, { group_id: groupId });
    return envFromDto(dto, user, { ...env, groupId });
  } catch {
    return { ...env, groupId };
  }
}
