import { sessionEnvs as defaultSessionEnvs } from "@hx/mock-data";
import type { SessionEnv } from "@hx/shared-types";
import type { AuthUser } from "../api/types";

const KEY_PREFIX = "hx_desktop_session_envs";

function storageKey(user: AuthUser): string {
  return `${KEY_PREFIX}:${user.tenant_id}:${user.user_id}`;
}

function safeSessionEnv(value: unknown): SessionEnv | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const id = typeof v.id === "string" ? v.id : "";
  const name = typeof v.name === "string" ? v.name : "";
  const groupId = typeof v.groupId === "string" ? v.groupId : "g-default";
  if (!id || !name || !id.startsWith("env-local-")) return null;
  return {
    id,
    groupId,
    name,
    platform: "whatsapp",
    owner: typeof v.owner === "string" ? v.owner : "local",
    loginStatus: v.loginStatus === "online" || v.loginStatus === "logged_out" ? v.loginStatus : "offline",
    proxyOn: v.proxyOn === true,
    fingerprintOn: v.fingerprintOn !== false,
    lastSyncAt: typeof v.lastSyncAt === "string" ? v.lastSyncAt : new Date().toLocaleString()
  };
}

export function loadSessionEnvironments(user: AuthUser): SessionEnv[] {
  if (typeof localStorage === "undefined") return defaultSessionEnvs;
  try {
    const raw = localStorage.getItem(storageKey(user));
    const parsed = raw ? JSON.parse(raw) : [];
    const local = Array.isArray(parsed) ? parsed.map(safeSessionEnv).filter((x): x is SessionEnv => !!x) : [];
    const seen = new Set(defaultSessionEnvs.map((e) => e.id));
    return [...defaultSessionEnvs, ...local.filter((e) => !seen.has(e.id))];
  } catch {
    return defaultSessionEnvs;
  }
}

export function createLocalSessionEnvironment(user: AuthUser, existing: SessionEnv[]): SessionEnv {
  const randomId = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id: `env-local-${randomId}`,
    groupId: "g-default",
    name: `环境${existing.length + 1} · WA-NEW`,
    platform: "whatsapp",
    owner: user.username,
    loginStatus: "offline",
    proxyOn: false,
    fingerprintOn: true,
    lastSyncAt: new Date().toLocaleString()
  };
}

export function saveLocalSessionEnvironments(user: AuthUser, envs: SessionEnv[]): void {
  if (typeof localStorage === "undefined") return;
  const localOnly = envs.filter((e) => e.id.startsWith("env-local-"));
  localStorage.setItem(storageKey(user), JSON.stringify(localOnly));
}
