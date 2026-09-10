import { t } from "../../../i18n/t";
import { useCallback, useEffect, useState } from "react";
import type { Role } from "../../../api/types";
import { desktopCapabilities } from "../../../auth/rbac";
import { apiClient } from "../../../api/apiClient";
import { applyArchiveStartResult, archiveApiBaseUrl, confirmAction } from "../helpers";
import type { ArchiveTraceHint, ArchiveTraceStartResult, ArchiveTraceStatus } from "../types";

type WaBridge = NonNullable<Window["hx"]>["wa"];

/** Send Guard / DLP / 归档刷新（工具面板）。 */
export function useWaSafetyTools(opts: {
  wa: WaBridge | undefined;
  role: Role;
  tenantId: string;
  userId: string;
  userRole: Role;
  envId: string;
  toolsOpen: boolean;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
  setArchiveTrace: (s: ArchiveTraceStatus | null) => void;
  setArchiveHint: (h: ArchiveTraceHint | null) => void;
}) {
  const {
    wa,
    role,
    tenantId,
    userId,
    userRole,
    envId,
    toolsOpen,
    onPermissionDenied,
    setArchiveTrace,
    setArchiveHint
  } = opts;
  const caps = desktopCapabilities(role);
  const [guard, setGuard] = useState<SendGuardStatus | null>(null);
  const [guardDiag, setGuardDiag] = useState<unknown>(null);
  const [dlp, setDlp] = useState<RecentDlpStatus | null>(null);
  const [archiveRefreshing, setArchiveRefreshing] = useState(false);

  const refreshGuard = useCallback(async () => {
    if (!wa) return;
    const s = await wa.sendGuard.status();
    if (s && !("error" in s)) setGuard(s as SendGuardStatus);
  }, [wa]);

  const refreshDlp = useCallback(async () => {
    if (!wa) return;
    const s = await wa.recentDlp.status();
    if (s && !("error" in s)) setDlp(s as RecentDlpStatus);
  }, [wa]);

  useEffect(() => {
    if (!wa || !toolsOpen) return;
    void refreshGuard();
    const t = window.setInterval(() => {
      void refreshGuard();
    }, 2000);
    return () => window.clearInterval(t);
  }, [wa, toolsOpen, refreshGuard]);

  const runGuardDiag = async () => {
    if (!wa) return;
    if (guardDiag != null) {
      setGuardDiag(null);
      return;
    }
    setGuardDiag(await wa.sendGuard.diag());
  };

  const refreshArchiveTrace = async () => {
    if (!wa) return;
    setArchiveRefreshing(true);
    try {
      const accessToken = apiClient.tokens.getAccess();
      if (!accessToken) {
        const s = await wa.archiveTrace.status();
        const traceStatus = (s as { status?: ArchiveTraceStatus }).status;
        if (traceStatus) setArchiveTrace(traceStatus);
        setArchiveHint({ message: t("未登录或缺少 access token，无法启动归档") });
        return;
      }
      await window.hx?.auth?.syncAccessToken?.(accessToken, "archive_trace_refresh");
      const retry = (await wa.archiveTrace.start({
        tenant_id: tenantId,
        user_id: userId,
        role: userRole,
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      })) as ArchiveTraceStartResult;
      applyArchiveStartResult(retry, setArchiveTrace, setArchiveHint);
    } finally {
      setArchiveRefreshing(false);
    }
  };

  const enableDlp = async () => {
    if (!wa) return;
    if (
      !confirmAction(
        t("仅在【测试会话】启用最近10条消息数字 DLP：检测到疑似敏感数字序列（手机号/银行卡/拆分号码等）将立即锁定会话、禁止输入与发送。不要在真实客户会话使用。确认？")
      )
    ) {
      return;
    }
    await wa.recentDlp.enable();
    await refreshDlp();
  };

  const disableDlp = async () => {
    if (!caps.canManageDlpRules) {
      await onPermissionDenied("DLP_DISABLE_DENIED");
      return;
    }
    if (!wa) return;
    await wa.recentDlp.disable();
    await refreshDlp();
  };

  const adminUnlockDlp = async () => {
    if (!caps.canAdminUnlock) {
      await onPermissionDenied("ADMIN_UNLOCK_DENIED");
      return;
    }
    if (!wa) return;
    if (
      !confirmAction(
        t("以 Admin 身份解锁当前会话（dev-only）。解锁会重扫最近10条，风险仍在将被拒绝并重新锁定。确认？")
      )
    ) {
      return;
    }
    await wa.recentDlp.unlock("Admin");
    await refreshDlp();
  };

  const enableGuard = async () => {
    if (!wa) return;
    if (
      !confirmAction(
        t(
          "仅在【测试会话】启用发送保护：\n· 一级/二级 DLP 规则：拦截并替换为 🔒（含后台配置的关键词）\n· 三级规则：只报警，不拦截发送\n· 内置敏感类型（手机号/邮箱等）同样替换\n不要在真实客户会话使用。确认？"
        )
      )
    ) {
      return;
    }
    await wa.sendGuard.enable();
    await refreshGuard();
  };

  const disableGuard = async () => {
    if (!caps.canDisableSendGuard) {
      await onPermissionDenied("SEND_GUARD_DISABLE_DENIED");
      return;
    }
    if (!wa) return;
    await wa.sendGuard.disable();
    await refreshGuard();
  };

  const refreshGuardPolicies = async () => {
    if (!wa) return;
    await wa.sendGuard.refreshPolicies();
    await refreshGuard();
  };

  return {
    caps,
    guard,
    guardDiag,
    dlp,
    archiveRefreshing,
    refreshGuard,
    refreshDlp,
    runGuardDiag,
    clearGuardDiag: () => setGuardDiag(null),
    refreshArchiveTrace,
    enableDlp,
    disableDlp,
    adminUnlockDlp,
    enableGuard,
    disableGuard,
    refreshGuardPolicies
  };
}
