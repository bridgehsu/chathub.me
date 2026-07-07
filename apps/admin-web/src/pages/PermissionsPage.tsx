/*
 * 权限管理。接入 GET /permissions（role × capability 矩阵）。MVP4.7 只读。
 * RBAC：Admin 查看全部；Manager 只读全部；Agent 只看自己的权限摘要（单列）。
 */
import { Badge, Alert } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { getPermissionMatrix } from "../api/permissionsApi";
import type { CapabilityMatrix, Role } from "../api/types";

const ALL_ROLES: Role[] = ["Admin", "Manager", "Agent"];

const CAP_LABELS: Record<string, string> = {
  USERS_READ: "查看用户",
  USERS_CREATE: "创建用户",
  USERS_UPDATE: "修改用户",
  USERS_DISABLE: "停用用户",
  PERMISSIONS_READ: "查看权限",
  AUDIT_READ: "查看审计日志",
  SETTINGS_READ: "查看设置",
  SETTINGS_UPDATE: "修改设置",
  SENSITIVE_VIEW: "查看敏感原文",
  ACCOUNT_ENV_ASSIGN: "分配账号环境",
  BUBBLE_REPLACEMENT_CONTROL: "气泡替换控制",
  DLP_POLICY_READ: "查看 DLP 规则",
  DLP_POLICY_WRITE: "配置 DLP 规则",
  DLP_ALERT_READ: "查看 DLP 报警",
  DLP_ALERT_ACK: "确认 DLP 报警"
};

const cell = (allowed: boolean) => (allowed ? <Badge tone="success">允许</Badge> : <Badge tone="neutral">禁止</Badge>);

export function PermissionsPage() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useAsync(() => getPermissionMatrix(), []);

  // Agent 只看自己一列；其余角色看全矩阵。
  const visibleRoles: Role[] = user?.role === "Agent" ? ["Agent"] : ALL_ROLES;

  return (
    <div>
      <div className="hx-page-title">权限管理</div>
      <Alert tone="info">
        角色 × 能力矩阵（来自后端 /permissions，只读）。
        {user?.role === "Agent" ? " 当前角色仅显示自身权限摘要。" : " Agent 默认不可查看敏感原文 / DLP 规则。"}
      </Alert>

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={data}
          onRetry={reload}
          isEmpty={(m: CapabilityMatrix) => Object.keys(m).length === 0}
          emptyTitle="无权限数据"
        >
          {(matrix) => (
            <table className="hx-table">
              <thead>
                <tr>
                  <th>能力 \ 角色</th>
                  {visibleRoles.map((r) => (
                    <th key={r}>{r}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.keys(matrix).map((cap) => (
                  <tr key={cap}>
                    <td>{CAP_LABELS[cap] ?? cap}</td>
                    {visibleRoles.map((r) => (
                      <td key={r}>{cell(matrix[cap]?.[r] ?? false)}</td>
                    ))}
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
