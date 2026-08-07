import { useCallback, useEffect, useState } from "react";
import type { Role } from "../../../api/types";
import { confirmAction } from "../helpers";
import type { ArchiveTraceStatus, DlpStatus, GuardStatus, RedactionStatus } from "../types";

type TgBridge = NonNullable<Window["hx"]>["tg"];

/** Send Guard / DLP / 脱敏 / 归档刷新（对齐 useWaSafetyTools，保留 TG API）。 */
export function useTgSafetyTools(opts: {
  tg: TgBridge | undefined;
  userRole: Role;
  toolsOpen: boolean;
  setArchiveTrace: (s: ArchiveTraceStatus | null) => void;
}) {
  const { tg, userRole, toolsOpen, setArchiveTrace } = opts;
  const [guard, setGuard] = useState<GuardStatus | null>(null);
  const [dlp, setDlp] = useState<DlpStatus | null>(null);
  const [redaction, setRedaction] = useState<RedactionStatus | null>(null);
  const [archiveRefreshing, setArchiveRefreshing] = useState(false);

  const refreshSafety = useCallback(async () => {
    if (!tg) return;
    try {
      const [g, d] = await Promise.all([
        tg.sendGuard?.status?.() ?? Promise.resolve(null),
        tg.recentDlp?.status?.() ?? Promise.resolve(null)
      ]);
      if (g && typeof g === "object") setGuard(g as GuardStatus);
      if (d && typeof d === "object") setDlp(d as DlpStatus);
    } catch {
      /* ignore */
    }
  }, [tg]);

  useEffect(() => {
    if (!tg || !toolsOpen) return;
    void refreshSafety();
    const t = window.setInterval(() => void refreshSafety(), 2000);
    return () => window.clearInterval(t);
  }, [tg, toolsOpen, refreshSafety]);

  const refreshArchiveTrace = useCallback(async () => {
    if (!tg?.archiveTrace) return;
    setArchiveRefreshing(true);
    try {
      const s = await tg.archiveTrace.status();
      if (s && typeof s === "object") setArchiveTrace(s as ArchiveTraceStatus);
    } finally {
      setArchiveRefreshing(false);
    }
  }, [tg, setArchiveTrace]);

  const enableRedaction = async () => {
    if (!tg?.redaction?.enable) return;
    const r = await tg.redaction.enable();
    if (r && typeof r === "object") setRedaction(r as RedactionStatus);
  };

  const enableGuard = async () => {
    if (!tg?.sendGuard?.enable) return;
    if (
      !confirmAction(
        "仅在【测试会话】启用发送保护：\n· 一级/二级 DLP 规则：拦截并替换为 🔒（含后台配置的关键词）\n· 三级规则：只报警，不拦截发送\n· 内置敏感类型（手机号/邮箱等）同样替换\n不要在真实客户会话使用。确认？"
      )
    ) {
      return;
    }
    const r = await tg.sendGuard.enable();
    if (r && typeof r === "object") setGuard(r as GuardStatus);
    await refreshSafety();
  };

  const disableGuard = async () => {
    if (!tg?.sendGuard?.disable) return;
    await tg.sendGuard.disable();
    await refreshSafety();
  };

  const refreshGuardPolicies = async () => {
    if (!tg?.sendGuard?.refreshPolicies) return;
    await tg.sendGuard.refreshPolicies();
    await refreshSafety();
  };

  const enableDlp = async () => {
    if (!tg?.recentDlp?.enable) return;
    if (
      !confirmAction(
        "仅在【测试会话】启用最近10条消息数字 DLP：检测到疑似敏感数字序列（手机号/银行卡/拆分号码等）将立即锁定会话、禁止输入与发送。不要在真实客户会话使用。确认？"
      )
    ) {
      return;
    }
    const r = await tg.recentDlp.enable();
    if (r && typeof r === "object") setDlp(r as DlpStatus);
    await refreshSafety();
  };

  const disableDlp = async () => {
    if (!tg?.recentDlp?.disable) return;
    await tg.recentDlp.disable();
    await refreshSafety();
  };

  const adminUnlockDlp = async () => {
    if (!tg?.recentDlp?.unlock) return;
    if (userRole !== "Admin" && userRole !== "Manager") return;
    if (
      !confirmAction(
        "以 Admin 身份解锁当前会话。解锁会重扫最近10条，风险仍在将被拒绝并重新锁定。确认？"
      )
    ) {
      return;
    }
    await tg.recentDlp.unlock("Admin");
    await refreshSafety();
  };

  return {
    guard,
    dlp,
    redaction,
    archiveRefreshing,
    refreshSafety,
    refreshArchiveTrace,
    enableRedaction,
    enableGuard,
    disableGuard,
    refreshGuardPolicies,
    enableDlp,
    disableDlp,
    adminUnlockDlp,
    canAdminUnlock: userRole === "Admin" || userRole === "Manager"
  };
}
