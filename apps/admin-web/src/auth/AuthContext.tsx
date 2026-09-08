/*
 * 登录态 Context：恢复 (/auth/me) → 登录 (/auth/login) → 登出 (/auth/logout)。
 * refresh 彻底失败时，apiClient 触发 window "hx-admin:unauthorized"，这里监听并回登录页。
 * 单点登录：周期校验 /auth/me；他处登录会使 permission_version 失效并踢回登录页。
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
import { ApiError } from "../api/errors.js";
import type { AuthUser, CapabilityMatrix } from "../api/types.js";
import { normalizeAllowedSendLanguages } from "../api/sendLanguages.js";

type Status = "loading" | "anon" | "authed";

const SESSION_NOTICE_KEY = "hx_admin_session_notice";
const KICK_MESSAGE = "账号已在其他地方登录或登录态已失效，请重新登录。";

interface AuthState {
  status: Status;
  user: AuthUser | null;
  matrix: CapabilityMatrix | null;
  /** 被踢下线等会话提示（登录页展示一次后清空）。 */
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

function readStoredNotice(): string | null {
  try {
    const v = sessionStorage.getItem(SESSION_NOTICE_KEY);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

function writeStoredNotice(message: string | null): void {
  try {
    if (!message) sessionStorage.removeItem(SESSION_NOTICE_KEY);
    else sessionStorage.setItem(SESSION_NOTICE_KEY, message);
  } catch {
    /* ignore */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [matrix, setMatrix] = useState<CapabilityMatrix | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(() => readStoredNotice());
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

  const resetAnon = useCallback((notice?: string | null) => {
    setUser(null);
    setMatrix(null);
    setStatus("anon");
    if (notice) {
      writeStoredNotice(notice);
      setSessionNotice(notice);
    }
  }, []);

  const clearSessionNotice = useCallback(() => {
    writeStoredNotice(null);
    setSessionNotice(null);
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
    const onUnauth = () => resetAnon(KICK_MESSAGE);
    window.addEventListener("hx-admin:unauthorized", onUnauth);
    return () => window.removeEventListener("hx-admin:unauthorized", onUnauth);
  }, [resetAnon]);

  // 周期校验 /auth/me：他处登录 / 停用 / 权限变更 → 踢回登录页
  useEffect(() => {
    if (status !== "authed") return;
    let alive = true;
    async function checkSession() {
      if (!apiClient.tokens.hasSession()) return;
      try {
        const me = await authApi.me();
        if (!alive) return;
        if (me.status && me.status !== "active") {
          apiClient.tokens.clear();
          resetAnon("账号已停用，请联系管理员。");
          return;
        }
        setUser((prev) => {
          if (!prev) return me;
          const same =
            prev.permission_version === me.permission_version &&
            prev.translation_enabled === me.translation_enabled &&
            prev.delete_unrestricted === me.delete_unrestricted &&
            prev.nickname === me.nickname;
          return same ? prev : {
            ...prev,
            ...me,
            nickname: (me.nickname || "").trim().slice(0, 8),
            allowed_send_languages: normalizeAllowedSendLanguages(me.allowed_send_languages)
          };
        });
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.code === "network") return;
        if (err instanceof ApiError && (err.code === "unauthorized" || err.status === 401)) {
          apiClient.tokens.clear();
          resetAnon(err.message || KICK_MESSAGE);
        }
      }
    }
    void checkSession();
    const id = window.setInterval(() => void checkSession(), 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [status, resetAnon]);

  const login = useCallback(
    async (username: string, password: string) => {
      clearSessionNotice();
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
    [applyAuthed, clearSessionNotice]
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      clearSessionNotice();
      resetAnon();
    }
  }, [clearSessionNotice, resetAnon]);

  const value = useMemo<AuthState>(
    () => ({ status, user, matrix, sessionNotice, clearSessionNotice, login, logout }),
    [status, user, matrix, sessionNotice, clearSessionNotice, login, logout]
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
