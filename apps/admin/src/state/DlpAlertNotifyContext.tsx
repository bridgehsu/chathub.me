import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { navCaps } from "../auth/rbac";
import { getDlpStats } from "../api/dlpApi";
import { openAdminRealtime } from "../api/adminRealtime";
import { t, useLocale } from "../i18n";

export type DlpAlertToast = {
  id: string;
  username: string | null;
  role: string | null;
  platform: string | null;
  reason: string;
  createdAt: string;
};

type DlpAlertNotifyContextValue = {
  pendingCount: number;
  toast: DlpAlertToast | null;
  dismissToast: () => void;
  goToAlerts: () => void;
  refreshPendingCount: () => Promise<void>;
};

const DlpAlertNotifyContext = createContext<DlpAlertNotifyContextValue | null>(null);

export function DlpAlertNotifyProvider({ children }: { children: ReactNode }) {
  const { status, user, matrix } = useAuth();
  const navigate = useNavigate();
  const caps = navCaps(matrix, user?.role ?? null);
  const canWatch = status === "authed" && caps.dlp;
  const [pendingCount, setPendingCount] = useState(0);
  const [toast, setToast] = useState<DlpAlertToast | null>(null);

  const refreshPendingCount = useCallback(async () => {
    if (!canWatch) return;
    try {
      const stats = await getDlpStats();
      setPendingCount(stats.pending_alerts ?? 0);
    } catch {
      /* ignore */
    }
  }, [canWatch]);

  useEffect(() => {
    if (!canWatch) {
      setPendingCount(0);
      setToast(null);
      return;
    }
    void refreshPendingCount();
    const poll = window.setInterval(() => void refreshPendingCount(), 30_000);
    const socket = openAdminRealtime((e) => {
      if (e.event !== "dlp.alert.created") return;
      const pending =
        typeof e.data.pending_count === "number" ? e.data.pending_count : undefined;
      if (pending !== undefined) setPendingCount(pending);
      else void refreshPendingCount();
      setToast({
        id: typeof e.data.id === "string" ? e.data.id : String(Date.now()),
        username: typeof e.data.username === "string" ? e.data.username : null,
        role: typeof e.data.role === "string" ? e.data.role : null,
        platform: typeof e.data.platform === "string" ? e.data.platform : null,
        reason: typeof e.data.reason === "string" ? e.data.reason : "DLP 报警",
        createdAt:
          typeof e.data.created_at === "string"
            ? e.data.created_at
            : new Date().toISOString()
      });
    });
    return () => {
      window.clearInterval(poll);
      socket.close();
    };
  }, [canWatch, refreshPendingCount]);

  const dismissToast = useCallback(() => setToast(null), []);

  const goToAlerts = useCallback(() => {
    dismissToast();
    navigate("/dlp?tab=alerts");
  }, [dismissToast, navigate]);

  const value = useMemo(
    () => ({ pendingCount, toast, dismissToast, goToAlerts, refreshPendingCount }),
    [pendingCount, toast, dismissToast, goToAlerts, refreshPendingCount]
  );

  return <DlpAlertNotifyContext.Provider value={value}>{children}</DlpAlertNotifyContext.Provider>;
}

export function useDlpAlertNotify(): DlpAlertNotifyContextValue {
  const ctx = useContext(DlpAlertNotifyContext);
  if (!ctx) {
    return {
      pendingCount: 0,
      toast: null,
      dismissToast: () => undefined,
      goToAlerts: () => undefined,
      refreshPendingCount: async () => undefined
    };
  }
  return ctx;
}

export function DlpAlertToastHost() {
  useLocale();
  const { toast, goToAlerts, dismissToast } = useDlpAlertNotify();
  if (!toast) return null;
  const when = new Date(toast.createdAt).toLocaleString();
  const account = toast.username ?? t("未知账号");
  return (
    <button
      type="button"
      className="hx-dlp-alert-toast"
      onClick={goToAlerts}
      aria-label={t("查看 DLP 报警记录")}
    >
      <div className="hx-dlp-alert-toast__title">{t("DLP 报警")}</div>
      <div className="hx-dlp-alert-toast__body">
        {t("{account} 于 {when} 触发警告", { account, when })}
      </div>
      <div className="hx-dlp-alert-toast__reason">
        {t("原因：")}
        {t(toast.reason)}
      </div>
      <span
        className="hx-dlp-alert-toast__close"
        role="presentation"
        onClick={(e) => {
          e.stopPropagation();
          dismissToast();
        }}
      >
        ×
      </span>
    </button>
  );
}
