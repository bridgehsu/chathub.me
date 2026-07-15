import { sessionEnvs as defaultSessionEnvs } from "@hx/mock-data";
import type { SessionEnv } from "@hx/shared-types";
import type { AuthUser } from "../api/types";

const KEY_PREFIX = "hx_desktop_session_envs";
const NICKNAME_MAX = 8;

function storageKey(user: AuthUser): string {
  return `${KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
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
  if (!id || !name || !id.startsWith("env-local-")) return null;
  const owner = typeof v.owner === "string" ? v.owner : "local";
  const nicknameRaw = typeof v.nickname === "string" ? v.nickname.trim() : "";
  return {
    id,
    groupId,
    name,
    platform: "whatsapp",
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

export function loadSessionEnvironments(user: AuthUser): SessionEnv[] {
  const nickname = resolveAccountNickname(user);
  if (typeof localStorage === "undefined") return withAccountNickname(defaultSessionEnvs, nickname);
  try {
    const raw = localStorage.getItem(storageKey(user));
    const parsed = raw ? JSON.parse(raw) : [];
    const local = Array.isArray(parsed)
      ? parsed.map((x) => safeSessionEnv(x, nickname)).filter((x): x is SessionEnv => !!x)
      : [];
    const seen = new Set(defaultSessionEnvs.map((e) => e.id));
    return withAccountNickname([...defaultSessionEnvs, ...local.filter((e) => !seen.has(e.id))], nickname);
  } catch {
    return withAccountNickname(defaultSessionEnvs, nickname);
  }
}

export function createLocalSessionEnvironment(user: AuthUser, existing: SessionEnv[]): SessionEnv {
  const randomId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id: `env-local-${randomId}`,
    groupId: "g-default",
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

export function saveLocalSessionEnvironments(user: AuthUser, envs: SessionEnv[]): void {
  if (typeof localStorage === "undefined") return;
  const localOnly = envs.filter((e) => e.id.startsWith("env-local-"));
  localStorage.setItem(storageKey(user), JSON.stringify(localOnly));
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
    return { ...e, lastSyncAt: at, proxyOn: false };
  });
  return changed ? next : envs;
}
