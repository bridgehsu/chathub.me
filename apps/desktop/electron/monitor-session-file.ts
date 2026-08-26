/**
 * Desktop ↔ Monitor Agent 本地会话桥：写入 ProgramData\monitor-agent\desktop-session.json
 * 不含 JWT；Agent 心跳读取并上报平台（登出仍保留 last user）。
 */
import * as fs from "node:fs";
import * as path from "node:path";

export const MONITOR_SESSION_SCHEMA_VERSION = 1;

export type MonitorSessionState = "logged_in" | "logged_out";

export type MonitorSessionUser = {
  user_id: string;
  username: string;
  nickname: string;
  role: string;
  tenant_id: string;
};

export type MonitorSessionFile = {
  schema_version: number;
  state: MonitorSessionState;
  reason: string;
  updated_at: string;
  user?: MonitorSessionUser;
};

export type WriteMonitorSessionInput = {
  state: MonitorSessionState;
  reason: string;
  user?: MonitorSessionUser;
};

function monitorAgentDataDir(): string {
  const programData = process.env.ProgramData || "C:\\ProgramData";
  return path.join(programData, "monitor-agent");
}

export function monitorSessionFilePath(): string {
  return path.join(monitorAgentDataDir(), "desktop-session.json");
}

function normalizeUser(raw: unknown): MonitorSessionUser | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Record<string, unknown>;
  const user_id = typeof p.user_id === "string" ? p.user_id.trim() : "";
  const username = typeof p.username === "string" ? p.username.trim() : "";
  const nickname = typeof p.nickname === "string" ? p.nickname.trim() : "";
  const role = typeof p.role === "string" ? p.role.trim() : "";
  const tenant_id = typeof p.tenant_id === "string" ? p.tenant_id.trim() : "";
  if (!user_id || !tenant_id) return undefined;
  return { user_id, username, nickname, role, tenant_id };
}

export function writeMonitorSessionFile(input: WriteMonitorSessionInput): { ok: boolean; error?: string } {
  if (process.platform !== "win32") {
    return { ok: true };
  }
  try {
    const user = normalizeUser(input.user);
    if (input.state === "logged_in" && !user) {
      return { ok: false, error: "missing_user" };
    }
    if (input.state === "logged_out" && !user) {
      return { ok: false, error: "missing_user_for_logout" };
    }

    const payload: MonitorSessionFile = {
      schema_version: MONITOR_SESSION_SCHEMA_VERSION,
      state: input.state,
      reason: input.reason,
      updated_at: new Date().toISOString(),
      ...(user ? { user } : {})
    };

    const dir = monitorAgentDataDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = monitorSessionFilePath();
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8" });
    fs.renameSync(tmp, target);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}
