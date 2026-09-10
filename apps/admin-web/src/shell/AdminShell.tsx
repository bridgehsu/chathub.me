import { useEffect } from "react";
import { SidebarItem, Badge, Button } from "@hx/ui";
import { adminNavFull } from "@hx/mock-data";
import { useAdminNav } from "../state/useAdminNav";
import { useAuth } from "../auth/AuthContext";
import { navCaps } from "../auth/rbac";
import { useDlpAlertNotify } from "../state/DlpAlertNotifyContext";
import { AdminLocaleSwitcher } from "../components/AdminLocaleSwitcher";
import { t, useLocale } from "../i18n";
import { HomePage } from "../pages/dashboard/home";
import { SubAccountsPage } from "../pages/identity/accounts";
import { PermissionsPage } from "../pages/identity/permissions";
import { AuditLogsPage } from "../pages/security/audit";
import { DlpPoliciesPage } from "../pages/security/dlp";
import { TranslationSettingsPage } from "../pages/translation/settings";
import { AiSettingsPage } from "../pages/translation/ai";
import { TranslationGlossaryPage } from "../pages/translation/glossary";
import { TranslationProtectedTermsPage } from "../pages/translation/protected-terms";
import { TranslationBlockedTermsPage } from "../pages/translation/blocked-terms";
import { TranslationQualityStatsPage } from "../pages/translation/quality";
import { TtsSettingsPage } from "../pages/tts/settings";
import { ChatArchivePage } from "../pages/archive/chat";
import { GroupArchivePage } from "../pages/archive/group";
import { AssignmentPage } from "../pages/operations/assignment";
import { CustomerProfilePage } from "../pages/operations/customer-profile";
import { TakeoverPage } from "../pages/operations/takeover";
import { ProtocolAccountsPage } from "../pages/operations/protocol-accounts";
import { ReleasesPage } from "../pages/system/releases";
import { FilesPage } from "../pages/system/files";
import { TerminalMonitorPage } from "../pages/monitor/device";
import { MonitorActivityPage } from "../pages/monitor/activity";
import { AppControlPoliciesPage } from "../pages/monitor/app-control";
import { CrashReportsPage } from "../pages/system/crash-reports";
const ROLE_TONE = { Admin: "success", Manager: "info", Agent: "neutral" } as const;

/** nav key → 能力位。Agent 不可见的页面（dlp 等）从侧栏移除，越权也无入口。 */
const NAV_CAP_KEY: Record<string, keyof ReturnType<typeof navCaps>> = {
  home: "home",
  "sub-accounts": "subAccounts",
  "audit-logs": "auditLogs",
  permissions: "permissions",
  "translation-settings": "translationSettings",
  "ai-settings": "aiSettings",
  dlp: "dlp",
  "translation-glossary": "translationGlossary",
  "translation-protected-terms": "translationTerms",
  "translation-blocked-terms": "translationTerms",
  "translation-quality-stats": "translationQualityStats",
  "tts-settings": "ttsSettings",
  "chat-archive": "chatArchive",
  "group-archive": "groupArchive",
  "im-chat-archive": "imChatArchive",
  "im-group-archive": "imGroupArchive",
  assignment: "assignment",
  "customer-profiles": "customerProfiles",
  takeover: "takeover",
  releases: "releases",
  materials: "mediaFiles",
  "device-management": "terminalMonitor",
  "device-activity": "terminalMonitor",
  "app-control-policies": "terminalMonitor",
  "crash-reports": "crashReports",
  "ws-protocol": "protocolAccounts",
};

/** 侧栏不展示，但保留路由（如设备页跳转终端行为）。 */
const SIDEBAR_HIDDEN_KEYS = new Set(["device-activity", "app-control-policies"]);

export function AdminShell() {
  useLocale();
  const nav = useAdminNav();
  const { user, matrix, logout } = useAuth();
  const caps = navCaps(matrix, user?.role ?? null);
  const { pendingCount: dlpPendingCount } = useDlpAlertNotify();
  const activeItems = adminNavFull.filter(
    (n) =>
      n.status === "active" && n.key !== "command-management" && caps[NAV_CAP_KEY[n.key] ?? "home"]
  );
  const sidebarItems = activeItems.filter((n) => !SIDEBAR_HIDDEN_KEYS.has(n.key));
  // 当前选中页若不在可见列表（如 Agent 切到被隐藏页），回退首页。
  // matrix 在恢复登录态后异步加载；加载期间不能把 URL 页面误判为无权限并重定向。
  useEffect(() => {
    if (!matrix) return;
    if (!activeItems.some((n) => n.key === nav.active)) nav.setActive("home");
  }, [activeItems, matrix, nav]);

  const roleTone = user ? ROLE_TONE[user.role] : "neutral";

  return (
    <div className="hx-root hx-starfield hx-admin">
      <aside className="hx-admin__nav">
        <div className="hx-admin__brand">
          <span className="hx-admin__brand-logo" aria-hidden>
            HX
          </span>
          {t("HX 后台")}
        </div>
        <div className="hx-admin__navlist">
          {sidebarItems.map((n) => (
            <SidebarItem
              key={n.key}
              label={t(n.label)}
              selected={nav.active === n.key}
              badge={n.key === "dlp" ? dlpPendingCount : undefined}
              onClick={() => nav.setActive(n.key)}
            />
          ))}
        </div>
      </aside>

      <main className="hx-admin__main">
        <div className="hx-admin__topbar">
          <span>
            <span className="hx-admin__topbar-title">{t("管理控制台")}</span>
          </span>
          <span className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
            <AdminLocaleSwitcher />
            <Badge tone={roleTone}>{user?.role ?? "—"}</Badge>
            <span>{user?.username ?? ""}</span>
            <Button variant="ghost" onClick={() => void logout()}>
              {t("退出登录")}
            </Button>
          </span>
        </div>
        <div className="hx-admin__content">
          {nav.active === "home" && <HomePage />}
          {nav.active === "sub-accounts" && caps.subAccounts && <SubAccountsPage />}
          {nav.active === "audit-logs" && caps.auditLogs && <AuditLogsPage />}
          {nav.active === "permissions" && caps.permissions && <PermissionsPage />}
          {nav.active === "translation-settings" && caps.translationSettings && (
            <TranslationSettingsPage />
          )}
          {nav.active === "ai-settings" && caps.aiSettings && <AiSettingsPage />}
          {nav.active === "dlp" && caps.dlp && <DlpPoliciesPage />}
          {nav.active === "translation-glossary" && caps.translationGlossary && (
            <TranslationGlossaryPage />
          )}
          {nav.active === "translation-protected-terms" && caps.translationTerms && (
            <TranslationProtectedTermsPage />
          )}
          {nav.active === "translation-blocked-terms" && caps.translationTerms && (
            <TranslationBlockedTermsPage />
          )}
          {nav.active === "translation-quality-stats" && caps.translationQualityStats && (
            <TranslationQualityStatsPage />
          )}
          {nav.active === "tts-settings" && caps.ttsSettings && <TtsSettingsPage />}
          {nav.active === "chat-archive" && caps.chatArchive && <ChatArchivePage />}
          {nav.active === "group-archive" && caps.groupArchive && <GroupArchivePage />}
          {nav.active === "im-chat-archive" && caps.imChatArchive && <ChatArchivePage mode="im" />}
          {nav.active === "im-group-archive" && caps.imGroupArchive && (
            <GroupArchivePage mode="im" />
          )}
          {nav.active === "assignment" && caps.assignment && <AssignmentPage />}
          {nav.active === "customer-profiles" && caps.customerProfiles && <CustomerProfilePage />}
          {nav.active === "takeover" && caps.takeover && <TakeoverPage />}
          {nav.active === "releases" && caps.releases && <ReleasesPage />}
          {nav.active === "materials" && caps.mediaFiles && <FilesPage />}
          {nav.active === "device-management" && caps.terminalMonitor && <TerminalMonitorPage />}
          {nav.active === "device-activity" && caps.terminalMonitor && <MonitorActivityPage />}
          {nav.active === "app-control-policies" && caps.terminalMonitor && (
            <AppControlPoliciesPage />
          )}
          {nav.active === "crash-reports" && caps.crashReports && <CrashReportsPage />}
          {nav.active === "ws-protocol" && caps.protocolAccounts && <ProtocolAccountsPage />}
        </div>
      </main>
    </div>
  );
}
