/*
 * 登录态 Context：恢复 (/auth/me) → 登录 (/auth/login) → 登出 (/auth/logout)。
 * refresh 彻底失败时，apiClient 触发 window "hx-admin:unauthorized"，这里监听并回登录页。
 * 红线：不打印 token / 密码 / 用户敏感字段。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { apiClient } from "../api/apiClient.js";
import * as authApi from "../api/authApi.js";
import { getPermissionMatrix } from "../api/permissionsApi.js";
import type { AuthUser, CapabilityMatrix } from "../api/types.js";
import { normalizeAllowedSendLanguages } from "../api/sendLanguages.js";

type Status = "loading" | "anon" | "authed";

interface AuthState {
  status: Status;
  user: AuthUser | null;
  matrix: CapabilityMatrix | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [matrix, setMatrix] = useState<CapabilityMatrix | null>(null);
  const mounted = useRef(true);

  const applyAuthed = useCallback(async (u: AuthUser) => {
    setUser({
      ...u,
      nickname: (u.nickname || "").trim().slice(0, 8),
      translation_enabled: u.translation_enabled !== false,
      delete_unrestricted: u.delete_unrestricted === true,
      allowed_send_languages: normalizeAllowedSendLanguages(u.allowed_send_languages)
    });
    setStatus("authed");
    // 能力矩阵失败不应阻断登录；UI 会按「无权限」保守降级。
    try {
      const m = await getPermissionMatrix();
      if (mounted.current) setMatrix(m);
    } catch {
      if (mounted.current) setMatrix(null);
    }
  }, []);

  const resetAnon = useCallback(() => {
    setUser(null);
    setMatrix(null);
    setStatus("anon");
  }, []);

  // 启动恢复：有本地 session 就尝试 /auth/me。
  useEffect(() => {
    mounted.current = true;
    (async () => {
      if (!apiClient.tokens.hasSession()) {
        resetAnon();
        return;
      }
      try {
        const u = await authApi.me();
        if (mounted.current) await applyAuthed(u);
      } catch {
        apiClient.tokens.clear();
        if (mounted.current) resetAnon();
      }
    })();
    return () => {
      mounted.current = false;
    };
  }, [applyAuthed, resetAnon]);

  // refresh 失败 → 回登录页。
  useEffect(() => {
    const onUnauth = () => resetAnon();
    window.addEventListener("hx-admin:unauthorized", onUnauth);
    return () => window.removeEventListener("hx-admin:unauthorized", onUnauth);
  }, [resetAnon]);

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await authApi.login(username, password);
      await applyAuthed({
        user_id: res.user.id,
        username: res.user.username,
        nickname: (res.user.nickname || "").trim().slice(0, 8),
        role: res.user.role,
        tenant_id: res.user.tenant_id,
        status: res.user.status,
        permission_version: res.user.permission_version,
        translation_enabled: res.user.translation_enabled !== false,
        delete_unrestricted: res.user.delete_unrestricted === true,
        allowed_send_languages: normalizeAllowedSendLanguages(res.user.allowed_send_languages)
      });
    },
    [applyAuthed]
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      resetAnon();
    }
  }, [resetAnon]);

  const value = useMemo<AuthState>(
    () => ({ status, user, matrix, login, logout }),
    [status, user, matrix, login, logout]
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
