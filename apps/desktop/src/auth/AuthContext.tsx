import { t } from "../i18n/t";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { apiClient } from "../api/apiClient.js";
import { ApiError, isBackendDown } from "../api/errors.js";
import { getMe, login as loginRequest, logout as logoutRequest } from "../api/authApi.js";
import {
  desktopAuditMetadataForUser,
  recordDesktopAudit,
  type AuditSyncStatus
} from "../api/auditApi.js";
import type { AuthUser, LoginUser, CapabilityMatrix } from "../api/types.js";
import { getPermissionMatrix } from "../api/permissionsApi.js";
import { normalizeAllowedSendLanguages } from "../api/sendLanguages.js";

export type AuthStatus = "booting" | "anonymous" | "authenticated";

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  matrix: CapabilityMatrix | null;
  backendOnline: boolean;
  auditStatus: AuditSyncStatus | null;
  error: string | null;
  login: (username: string, password: string, remember?: boolean) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
  reportPermissionDenied: (reasonCode: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeLoginUser(user: LoginUser): AuthUser {
  return {
    user_id: user.id,
    username: user.username,
    nickname: (user.nickname || "").trim().slice(0, 8),
    role: user.role,
    tenant_id: user.tenant_id,
    status: user.status,
    permission_version: user.permission_version,
    translation_enabled: user.translation_enabled !== false,
    delete_unrestricted: user.delete_unrestricted === true,
    allowed_send_languages: normalizeAllowedSendLanguages(user.allowed_send_languages)
  };
}

function normalizeAuthUser(user: AuthUser): AuthUser {
  return {
    ...user,
    nickname: (user.nickname || "").trim().slice(0, 8),
    translation_enabled: user.translation_enabled !== false,
    delete_unrestricted: user.delete_unrestricted === true,
    allowed_send_languages: normalizeAllowedSendLanguages(user.allowed_send_languages)
  };
}

function friendlyError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return t("发生未知错误。");
}

function monitorSessionUser(user: AuthUser) {
  return {
    user_id: user.user_id,
    username: user.username,
    nickname: user.nickname,
    role: user.role,
    tenant_id: user.tenant_id
  };
}

function writeMonitorSession(
  state: "logged_in" | "logged_out",
  reason: string,
  user: AuthUser
): void {
  void window.hx?.auth?.writeMonitorSession?.({
    state,
    reason,
    user: monitorSessionUser(user)
  });
}

/** 登出 / 401：对称关闭 WA + TG 原生视图（TG 无 envId = 销毁全部缓存）。 */
async function closeNativeImEnvironments(reason: string): Promise<void> {
  try {
    await window.hx?.wa?.closeEnvironment(reason);
  } catch {
    // HX auth state must still clear even if the native WhatsApp container is already gone.
  }
  try {
    await window.hx?.tg?.closeEnvironment?.({});
  } catch {
    // TG 桥未就绪或不存在时忽略。
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("booting");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [matrix, setMatrix] = useState<CapabilityMatrix | null>(null);
  const [backendOnline, setBackendOnline] = useState(true);
  const [auditStatus, setAuditStatus] = useState<AuditSyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastBackendOnline = useRef(true);
  const userRef = useRef<AuthUser | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const loadMatrix = useCallback(async () => {
    try {
      const m = await getPermissionMatrix();
      setMatrix(m);
    } catch {
      setMatrix(null);
    }
  }, []);

  const clearSession = useCallback(() => {
    setUser(null);
    setMatrix(null);
    setStatus("anonymous");
  }, []);

  useEffect(() => {
    apiClient.onNetworkStatus = setBackendOnline;
    apiClient.onUnauthorized = () => {
      const current = userRef.current;
      if (current) writeMonitorSession("logged_out", "unauthorized", current);
      apiClient.tokens.clear();
      void closeNativeImEnvironments("auth_unauthorized");
      clearSession();
      setError(t("账号已在其他地方登录或登录态已失效，请重新登录。"));
    };
  }, [clearSession]);

  useEffect(() => {
    let alive = true;
    async function pingBackend() {
      try {
        const res = await fetch(apiClient.baseUrl + "/health", { method: "GET" });
        if (!alive) return;
        setBackendOnline(res.ok);
        lastBackendOnline.current = res.ok;
      } catch {
        if (!alive) return;
        setBackendOnline(false);
        if (lastBackendOnline.current) {
          lastBackendOnline.current = false;
          void recordDesktopAudit({
            action_type: "DESKTOP_BACKEND_UNAVAILABLE",
            reason_code: "HEALTH_CHECK_FAILED",
            metadata: { action: "health_check", status: "network", backend_online: false }
          }).then(setAuditStatus);
        }
      }
    }
    void pingBackend();
    const id = window.setInterval(() => void pingBackend(), 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // 周期校验 /auth/me：停用踢下线，并同步翻译预览 / 允许发送语言等权限字段
  useEffect(() => {
    if (status !== "authenticated") return;
    let alive = true;
    async function checkSession() {
      if (!apiClient.tokens.hasActiveSession()) return;
      try {
        const me = await getMe();
        if (!alive) return;
        if (me.status && me.status !== "active") {
          apiClient.tokens.clear();
          void closeNativeImEnvironments("account_disabled");
          clearSession();
          setError(t("账号已停用，请联系管理员。"));
          return;
        }
        const next = normalizeAuthUser(me);
        setUser((prev) => {
          if (!prev) return next;
          const sameTranslation = prev.translation_enabled === next.translation_enabled;
          const sameDelete = prev.delete_unrestricted === next.delete_unrestricted;
          const sameLangs =
            JSON.stringify(prev.allowed_send_languages) === JSON.stringify(next.allowed_send_languages);
          const samePerm = prev.permission_version === next.permission_version;
          const sameNick = prev.nickname === next.nickname;
          if (sameTranslation && sameDelete && sameLangs && samePerm && sameNick) return prev;
          return { ...prev, ...next };
        });
      } catch (err) {
        if (!alive) return;
        if (isBackendDown(err)) return;
        // 401 unauthorized / ACCOUNT_DISABLED → 清会话回登录
        if (err instanceof ApiError && (err.code === "unauthorized" || err.status === 401)) {
          apiClient.tokens.clear();
          void closeNativeImEnvironments("session_revoked");
          clearSession();
          const kicked =
            err.reasonCode === "PERMISSION_VERSION_MISMATCH" ||
            err.reasonCode === "ACCOUNT_DISABLED";
          setError(
            err.message ||
              (kicked
                ? t("账号已在其他地方登录或登录态已失效，请重新登录。")
                : t("账号已停用，请重新登录。"))
          );
        }
      }
    }
    void checkSession();
    const id = window.setInterval(() => void checkSession(), 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [status, clearSession]);

  useEffect(() => {
    if (!user) return;
    void window.hx?.auth?.syncOperatorCtx?.({
      user_id: user.user_id,
      role: user.role,
      tenant_id: user.tenant_id,
      delete_unrestricted: user.delete_unrestricted === true,
      username: user.username,
      nickname: user.nickname
    });
  }, [user?.user_id, user?.role, user?.tenant_id, user?.delete_unrestricted, user?.permission_version]);

  useEffect(() => {
    let alive = true;
    async function restore() {
      if (!apiClient.tokens.hasPersistedSession()) {
        if (alive) setStatus("anonymous");
        return;
      }
      try {
        const accessToken = apiClient.tokens.getAccess();
        if (accessToken) void window.hx?.auth?.syncAccessToken?.(accessToken, "restore");
        void window.hx?.dlp?.sessionLockStatus?.();
        const me = await getMe();
        if (!alive) return;
        setUser(normalizeAuthUser(me));
        setStatus("authenticated");
        writeMonitorSession("logged_in", "restore", normalizeAuthUser(me));
        void loadMatrix();
        const sync = await recordDesktopAudit({
          action_type: "DESKTOP_ROLE_LOADED",
          metadata: { ...desktopAuditMetadataForUser(normalizeAuthUser(me)), status: "restored" }
        });
        if (alive) setAuditStatus(sync);
      } catch (err) {
        if (!alive) return;
        if (isBackendDown(err)) {
          setBackendOnline(false);
          setStatus("anonymous");
          setError(t("无法连接服务，请检查后端是否已启动。"));
          void recordDesktopAudit({
            action_type: "DESKTOP_BACKEND_UNAVAILABLE",
            reason_code: "AUTH_ME_NETWORK",
            metadata: { action: "auth_me", status: "network", backend_online: false }
          }).then(setAuditStatus);
        } else {
          apiClient.tokens.clear();
          void closeNativeImEnvironments("auth_restore_failed");
          setStatus("anonymous");
        }
      }
    }
    void restore();
    return () => { alive = false; };
  }, [loadMatrix]);

  const login = useCallback(async (username: string, password: string, remember = true) => {
    setError(null);
    try {
      const result = await loginRequest({ username, password });
      apiClient.tokens.set(result.access, result.refresh, { remember });
      void window.hx?.auth?.syncAccessToken?.(result.access, "login");
      void window.hx?.dlp?.sessionLockStatus?.();
      // 以 /auth/me 为准，确保 allowed_send_languages 等权限字段完整
      let nextUser = normalizeLoginUser(result.user);
      try {
        nextUser = normalizeAuthUser(await getMe());
      } catch {
        /* login payload 已足够时忽略 me 失败 */
      }
      setUser(nextUser);
      setStatus("authenticated");
      writeMonitorSession("logged_in", "login", nextUser);
      void loadMatrix();
      const sync = await recordDesktopAudit({
        action_type: "DESKTOP_LOGIN_SUCCESS",
        metadata: { ...desktopAuditMetadataForUser(nextUser), status: "success" }
      });
      setAuditStatus(sync);
      await recordDesktopAudit({
        action_type: "DESKTOP_ROLE_LOADED",
        metadata: { ...desktopAuditMetadataForUser(nextUser), status: "loaded" }
      }).then(setAuditStatus);
      return true;
    } catch (err) {
      if (isBackendDown(err)) {
        setBackendOnline(false);
        setError(t("无法连接服务，请检查后端是否已启动。"));
        void recordDesktopAudit({
          action_type: "DESKTOP_BACKEND_UNAVAILABLE",
          reason_code: "LOGIN_NETWORK",
          metadata: { action: "login", status: "network", backend_online: false }
        }).then(setAuditStatus);
      } else {
        setError(friendlyError(err));
        void recordDesktopAudit({
          action_type: "DESKTOP_LOGIN_FAILED",
          reason_code: err instanceof ApiError ? err.code : "UNKNOWN",
          metadata: { action: "login", status: "failed" }
        }).then(setAuditStatus);
      }
      return false;
    }
  }, [loadMatrix]);

  const logout = useCallback(async () => {
    const current = user;
    if (current) {
      writeMonitorSession("logged_out", "logout", current);
      const sync = await recordDesktopAudit({
        action_type: "DESKTOP_LOGOUT",
        metadata: { ...desktopAuditMetadataForUser(current), status: "success" }
      });
      setAuditStatus(sync);
    }
    try {
      if (apiClient.tokens.getAccess()) await logoutRequest();
    } catch {
      // Logout must clear HX auth state even if backend is unavailable.
    }
    await closeNativeImEnvironments("hx_logout");
    apiClient.tokens.clear();
    clearSession();
  }, [user, clearSession]);

  useEffect(() => {
    const off = window.hx?.dlp?.onForceLogout?.((p) => {
      if (!apiClient.tokens.hasActiveSession()) return;
      const reason = typeof p?.reason === "string" ? p.reason : "";
      setError(
        reason === "permission_version_mismatch"
          ? t("账号已在其他地方登录或权限已变更，请重新登录。")
          : t("管理员已解除锁定，请重新登录。")
      );
      void logout();
    });
    return () => {
      off?.();
    };
  }, [logout]);

  const reportPermissionDenied = useCallback(async (reasonCode: string) => {
    if (!user) return;
    const sync = await recordDesktopAudit({
      action_type: "DESKTOP_PERMISSION_DENIED",
      reason_code: reasonCode,
      metadata: { ...desktopAuditMetadataForUser(user), status: "denied" }
    });
    setAuditStatus(sync);
  }, [user]);

  const value = useMemo<AuthContextValue>(() => ({
    status,
    user,
    matrix,
    backendOnline,
    auditStatus,
    error,
    login,
    logout,
    clearError: () => setError(null),
    reportPermissionDenied
  }), [auditStatus, backendOnline, error, login, logout, matrix, reportPermissionDenied, status, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
