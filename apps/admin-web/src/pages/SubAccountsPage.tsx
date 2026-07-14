/*
 * 子账号管理。接入 GET/POST/PATCH /users + POST /users/:id/disable|enable。
 * RBAC：新建/改角色/停用/启用按钮仅对有能力的角色显示（Admin）；Agent 仅看到自己且无管理按钮。
 * 红线：列表只渲染 SafeUser（无 password_hash / email_encrypted）。
 */
import { useState } from "react";
import { Button, Table, Badge, StatusDot, Modal, Input, PasswordInput, Select, Alert } from "@hx/ui";
import type { TableColumn, DotStatus } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { usersUiCaps } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listUsers, createUser, updateUser, disableUser, enableUser } from "../api/usersApi";
import { ApiError } from "../api/errors";
import type { Role, SafeUser } from "../api/types";

const dot = (s: SafeUser["status"]): DotStatus => (s === "active" ? "online" : "error");
const ROLE_OPTS = [
  { value: "Admin", label: "Admin" },
  { value: "Manager", label: "Manager" },
  { value: "Agent", label: "Agent" }
];

export function SubAccountsPage() {
  const { user, matrix } = useAuth();
  const caps = usersUiCaps(matrix, user?.role ?? null);
  const { data, loading, error, reload } = useAsync(() => listUsers(), []);

  const [showCreate, setShowCreate] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function runMutation(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "操作失败。");
    }
  }

  const cols: TableColumn<SafeUser>[] = [
    { key: "username", header: "用户名" },
    {
      key: "role",
      header: "角色",
      render: (r) =>
        caps.canUpdate ? (
          <Select
            options={ROLE_OPTS}
            value={r.role}
            onChange={(e) => void runMutation(() => updateUser(r.id, { role: e.target.value as Role }))}
          />
        ) : (
          <Badge tone="info">{r.role}</Badge>
        )
    },
    {
      key: "status",
      header: "状态",
      render: (r) => (
        <span className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
          <StatusDot status={dot(r.status)} />
          {r.status === "active" ? "启用" : "已停用"}
        </span>
      )
    },
    {
      key: "last_login_at",
      header: "最近登录",
      render: (r) => (r.last_login_at ? new Date(r.last_login_at).toLocaleString() : "—")
    },
    {
      key: "ops",
      header: "操作",
      render: (r) => {
        if (!caps.canDisable) return <span className="hx-page-sub">—</span>;
        if (r.status === "disabled") {
          return (
            <Button variant="primary" onClick={() => void runMutation(() => enableUser(r.id))}>
              启用
            </Button>
          );
        }
        return (
          <Button
            variant="ghost"
            disabled={r.id === user?.user_id}
            title={r.id === user?.user_id ? "不能停用当前登录账号" : undefined}
            onClick={() => void runMutation(() => disableUser(r.id))}
          >
            停用
          </Button>
        );
      }
    }
  ];

  return (
    <div>
      <div className="hx-page-title">子账号管理</div>
      {caps.canCreate ? (
        <div className="hx-page-actions">
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            + 新建子账号
          </Button>
        </div>
      ) : (
        <Alert tone="info">当前角色为只读视图：仅可查看，无新建 / 改角色 / 停用 / 启用权限。</Alert>
      )}

      {actionError && <Alert tone="danger">{actionError}</Alert>}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView loading={loading} error={error} data={data} onRetry={reload} emptyTitle="暂无子账号">
          {(rows) => <Table columns={cols} rows={rows} rowKey={(r) => r.id} />}
        </AsyncView>
      </div>

      {showCreate && caps.canCreate && (
        <CreateUserModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("Agent");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      await createUser({ username, password, role });
      onCreated();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "创建失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="新建子账号"
      onClose={onClose}
      footer={
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} disabled={!username || password.length < 8} onClick={() => void submit()}>
            创建
          </Button>
        </div>
      }
    >
      <div className="hx-stack">
        <Input label="用户名" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        <PasswordInput
          label="初始密码（至少 8 位）"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
        />
        <Select label="角色" options={ROLE_OPTS} value={role} onChange={(e) => setRole(e.target.value as Role)} />
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Modal>
  );
}
