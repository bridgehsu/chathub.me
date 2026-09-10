/*
 * 权限管理。接入 GET/PATCH /permissions（role × capability 矩阵）。
 * Admin 可点击 Manager/Agent 标签切换允许↔禁止；Admin 列只读不可改。
 */
import { useState } from "react";
import { Badge, Alert, Button } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { getPermissionMatrix, patchPermission } from "../../api/permissionsApi";
import type { CapabilityMatrix, Role } from "../../api/types";
import { t, useLocale } from "../../i18n";

const ALL_ROLES: Role[] = ["Admin", "Manager", "Agent"];
const EDITABLE_ROLES: Array<Exclude<Role, "Admin">> = ["Manager", "Agent"];

/** Agent 列不可改（固定禁止 TTS 管理 / 桌面安全工具等）。 */
const AGENT_LOCKED_DENY = new Set([
  "TTS_SETTINGS_READ",
  "TTS_SETTINGS_WRITE",
  "DESKTOP_SAFETY_TOOLS_READ"
]);

const CAP_LABELS: Record<string, string> = {
  USERS_READ: "查看用户",
  USERS_CREATE: "创建用户",
  USERS_UPDATE: "修改用户",
  USERS_DISABLE: "停用用户",
  PERMISSIONS_READ: "查看权限",
  PERMISSIONS_WRITE: "修改权限矩阵",
  AUDIT_READ: "查看审计日志",
  SETTINGS_READ: "查看设置",
  SETTINGS_UPDATE: "修改设置",
  SENSITIVE_VIEW: "查看敏感原文",
  ACCOUNT_ENV_ASSIGN: "分配账号环境",
  BUBBLE_REPLACEMENT_CONTROL: "气泡替换控制",
  DLP_POLICY_READ: "查看 DLP 规则",
  DLP_POLICY_WRITE: "配置 DLP 规则",
  DLP_ALERT_READ: "查看 DLP 报警",
  DLP_ALERT_ACK: "确认 DLP 报警",
  TRANSLATION_GLOSSARY_READ: "查看术语表",
  TRANSLATION_GLOSSARY_WRITE: "配置术语表",
  TRANSLATION_TERMS_READ: "查看保护/黑名单词",
  TRANSLATION_TERMS_WRITE: "配置保护/黑名单词",
  TRANSLATION_QUALITY_READ: "查看翻译质量",
  TTS_SETTINGS_READ: "查看 TTS 设置（Admin / Manager）",
  TTS_SETTINGS_WRITE: "配置 TTS 设置（Admin / Manager）",
  TTS_USE: "使用 TTS（桌面端合成/录制）",
  DESKTOP_SAFETY_TOOLS_READ: "桌面端工具与安全（Admin / Manager）",
  IM_ACCESS: "内部 IM",
  ASSIGNMENT_READ: "查看分配",
  ASSIGNMENT_WRITE: "配置分配",
  CUSTOMER_READ: "查看客户",
  CUSTOMER_INTAKE: "客户接入",
  CUSTOMER_PROFILE_READ: "查看客户画像列表",
  CUSTOMER_PROFILE_WRITE: "编辑客户画像",
  CUSTOMER_PROFILE_DETAIL_READ: "查看客户画像详情",
  RELEASE_READ: "查看版本发布",
  RELEASE_PUBLISH: "发布版本",
  ARCHIVE_INGEST: "归档上行",
  ARCHIVE_READ: "查看聊天归档",
  ARCHIVE_EXPORT: "导出聊天归档",
  ARCHIVE_RETENTION_WRITE: "配置归档保留期",
  DEVICE_READ: "查看设备",
  DEVICE_BIND: "绑定设备",
  TAKEOVER_CONTROL: "管理员接管",
  MONITOR_READ: "查看终端监控",
  MONITOR_COMMAND_WRITE: "下发监控命令",
  MONITOR_DEVICE_DELETE: "删除监控设备",
  MONITOR_APP_CONTROL_WRITE: "配置应用拦截",
  MEDIA_READ: "查看素材",
  MEDIA_WRITE: "管理素材",
};

function cellBadge(allowed: boolean) {
  return allowed ? <Badge tone="success">{t("允许")}</Badge> : <Badge tone="neutral">{t("禁止")}</Badge>;
}

export function PermissionsPage() {
  useLocale();
  const { user, matrix: authMatrix } = useAuth();
  const { data, loading, error, reload } = useAsync(() => getPermissionMatrix(), []);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [localMatrix, setLocalMatrix] = useState<CapabilityMatrix | null>(null);

  // Admin 默认可改；亦兼容矩阵中的 PERMISSIONS_WRITE（避免未 seed 新能力时整页只读）。
  const canWrite =
    user?.role === "Admin" || can(authMatrix, user?.role ?? null, "PERMISSIONS_WRITE");
  const visibleRoles: Role[] = user?.role === "Agent" ? ["Agent"] : ALL_ROLES;
  const matrix = localMatrix ?? data;

  async function toggle(role: Exclude<Role, "Admin">, capability: string, allowed: boolean) {
    const key = `${role}:${capability}`;
    const next = !allowed; // 允许 → 禁止；禁止 → 允许
    setBusyKey(key);
    setActionError(null);
    // 乐观更新：点击后标签立刻切换
    setLocalMatrix((prev) => {
      const base = prev ?? data;
      if (!base) return prev;
      return {
        ...base,
        [capability]: {
          ...(base[capability] ?? {
            Admin: false,
            Manager: false,
            Agent: false,
          }),
          [role]: next,
        },
      };
    });
    try {
      const res = await patchPermission({
        role,
        capability,
        allowed: next,
      });
      setLocalMatrix(res.matrix);
    } catch (e) {
      // 失败回滚
      setLocalMatrix((prev) => {
        const base = prev ?? data;
        if (!base) return prev;
        return {
          ...base,
          [capability]: {
            ...(base[capability] ?? {
              Admin: false,
              Manager: false,
              Agent: false,
            }),
            [role]: allowed,
          },
        };
      });
      setActionError(e instanceof Error ? e.message : "更新失败");
    } finally {
      setBusyKey(null);
    }
  }

  const readOnlyHint =
    user?.role === "Agent"
      ? t(" 当前角色仅显示自身权限摘要。")
      : t(" 当前为只读；仅 Admin 可修改 Manager / Agent 权限。");
  const permissionsHint = canWrite
    ? t(" 点击 Manager / Agent 的「允许」可改为「禁止」（反之亦然）；Admin 列固定不可改。变更后该角色用户需重新登录。")
    : readOnlyHint;

  return (
    <div>
      <div className="hx-page-title">{t("权限管理")}</div>
      <Alert tone="info">
        {t("角色 × 能力矩阵（来自后端 /permissions）。")}
        {permissionsHint}
      </Alert>

      <div className="hx-page-actions" style={{ marginTop: "var(--hx-space-3)" }}>
        <Button
          variant="ghost"
          onClick={() => {
            setLocalMatrix(null);
            setActionError(null);
            reload();
          }}
        >
          {t("刷新")}
        </Button>
      </div>

      {actionError && <Alert tone="danger">{t(actionError)}</Alert>}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={matrix}
          onRetry={reload}
          isEmpty={(m: CapabilityMatrix) => Object.keys(m).length === 0}
          emptyTitle={t("无权限数据")}
        >
          {(m) => (
            <table className="hx-table">
              <thead>
                <tr>
                  <th>{t("能力 \\ 角色")}</th>
                  {visibleRoles.map((r) => (
                    <th key={r}>{r}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.keys(m).map((cap) => (
                  <tr key={cap}>
                    <td>{t(CAP_LABELS[cap] ?? cap)}</td>
                    {visibleRoles.map((r) => {
                      const allowed = m[cap]?.[r] ?? false;
                      const editable =
                        canWrite &&
                        EDITABLE_ROLES.includes(r as Exclude<Role, "Admin">) &&
                        !(r === "Agent" && AGENT_LOCKED_DENY.has(cap));
                      if (!editable) {
                        return <td key={r}>{cellBadge(allowed)}</td>;
                      }
                      const key = `${r}:${cap}`;
                      const busy = busyKey === key;
                      return (
                        <td key={r}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void toggle(r as Exclude<Role, "Admin">, cap, allowed)}
                            title={allowed ? t("点击改为禁止") : t("点击改为允许")}
                            aria-label={
                              allowed
                                ? t("{cap} {role}：允许，点击改为禁止", { cap, role: r })
                                : t("{cap} {role}：禁止，点击改为允许", { cap, role: r })
                            }
                            style={{
                              appearance: "none",
                              background: "transparent",
                              border: 0,
                              padding: 0,
                              margin: 0,
                              cursor: busy ? "wait" : "pointer",
                              opacity: busy ? 0.6 : 1,
                            }}
                          >
                            {cellBadge(allowed)}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </AsyncView>
      </div>
    </div>
  );
}
