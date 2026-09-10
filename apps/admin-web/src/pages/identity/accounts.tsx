/*
 * 子账号管理。接入 GET/POST/PATCH /users + POST /users/:id/disable|enable。
 * RBAC：新建/改角色/停用/启用按钮仅对有能力的角色显示（Admin）；Agent 仅看到自己且无管理按钮。
 * 红线：列表只渲染 SafeUser（无 password_hash / email_encrypted）。
 */
import { useState } from "react";
import {
  Button,
  Table,
  Badge,
  StatusDot,
  Modal,
  Input,
  PasswordInput,
  Select,
  Alert,
  Switch,
} from "@hx/ui";
import type { TableColumn, DotStatus } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { usersUiCaps, canManageUserRole } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { listUsers, createUser, updateUser, disableUser, enableUser } from "../../api/usersApi";
import { ApiError } from "../../api/errors";
import type { Role, SafeUser } from "../../api/types";
import {
  DEFAULT_ALLOWED_SEND_LANGUAGES,
  normalizeAllowedSendLanguages,
  SEND_LANG_OPTIONS,
  type SendLangCode
} from "../../api/sendLanguages";
import { t, useLocale } from "../../i18n";

const dot = (s: SafeUser["status"]): DotStatus => (s === "active" ? "online" : "error");
const ROLE_OPTS = [
  { value: "Admin", label: "Admin" },
  { value: "Manager", label: "Manager" },
  { value: "Agent", label: "Agent" },
];

const NICKNAME_MAX = 8;

function NicknameCell({
  user,
  canUpdate,
  onSave,
}: {
  user: SafeUser;
  canUpdate: boolean;
  onSave: (nickname: string) => Promise<void> | void;
}) {
  useLocale();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(user.nickname || "");
  const [busy, setBusy] = useState(false);

  if (!canUpdate) {
    return <span>{user.nickname || "—"}</span>;
  }

  async function commit() {
    const next = value.trim().slice(0, NICKNAME_MAX);
    if (!next) return;
    if (next === (user.nickname || "").trim()) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onSave(next);
      setEditing(false);
    } catch {
      /* 错误由页面层展示 */
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <span className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
        <span>{user.nickname || t("（未设置）")}</span>
        <Button
          variant="ghost"
          onClick={() => {
            setValue(user.nickname || "");
            setEditing(true);
          }}
        >
          {t("修改")}
        </Button>
      </span>
    );
  }

  return (
    <span className="hx-row" style={{ gap: 4, alignItems: "center" }}>
      <Input
        value={value}
        maxLength={NICKNAME_MAX}
        style={{ width: 108 }}
        autoFocus
        placeholder={t("最多 {max} 字", { max: NICKNAME_MAX })}
        onChange={(e) => setValue(e.target.value.slice(0, NICKNAME_MAX))}
        onKeyDown={(e) => {
          if (e.key === "Enter") void commit();
          if (e.key === "Escape") setEditing(false);
        }}
      />
      <Button
        variant="primary"
        loading={busy}
        disabled={!value.trim() || busy}
        onClick={() => void commit()}
      >
        {t("保存")}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
        {t("取消")}
      </Button>
    </span>
  );
}

function AllowedSendLanguagesCell({
  user,
  canUpdate,
  onSave
}: {
  user: SafeUser;
  canUpdate: boolean;
  onSave: (langs: SendLangCode[]) => Promise<boolean>;
}) {
  useLocale();
  const enabled = user.translation_enabled !== false;
  const allowed = normalizeAllowedSendLanguages(user.allowed_send_languages);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SendLangCode[]>(allowed);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!enabled) {
    return <span className="hx-page-sub">—</span>;
  }

  function openModal() {
    setDraft(normalizeAllowedSendLanguages(user.allowed_send_languages));
    setErr(null);
    setOpen(true);
  }

  function toggleDraft(code: SendLangCode, next: boolean) {
    if (code === "en" && !next) return;
    const set = new Set(draft);
    if (next) set.add(code);
    else set.delete(code);
    set.add("en");
    setDraft(normalizeAllowedSendLanguages([...set]));
  }

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const ok = await onSave(normalizeAllowedSendLanguages(draft));
      if (ok) setOpen(false);
      else setErr("保存失败，请重试。");
    } catch {
      setErr("保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  const summary = SEND_LANG_OPTIONS.filter((opt) => allowed.includes(opt.value))
    .map((opt) => t(opt.label))
    .join("、");

  return (
    <>
      <span className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center", flexWrap: "wrap" }}>
        <span className="hx-page-sub" title={summary}>
          {summary || t("英语")}
        </span>
        {canUpdate ? (
          <Button variant="ghost" onClick={openModal}>
            {t("配置")}
          </Button>
        ) : null}
      </span>

      {open && (
        <Modal
          open
          title={`${t("允许发送语言")} · ${user.nickname || user.username}`}
          onClose={() => {
            if (!busy) setOpen(false);
          }}
          footer={
            <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
              <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
                {t("取消")}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void submit()}>
                {t("保存")}
              </Button>
            </div>
          }
        >
          <div className="hx-stack" style={{ gap: "var(--hx-space-3)" }}>
            <Alert tone="info">{t("翻译预览开启时生效。默认仅英语；英语不可关闭。")}</Alert>
            <div className="hx-stack" style={{ gap: "var(--hx-space-3)" }}>
              {SEND_LANG_OPTIONS.map((opt) => (
                <div
                  key={opt.value}
                  className="hx-row"
                  style={{
                    gap: "var(--hx-space-3)",
                    alignItems: "flex-start",
                    justifyContent: "space-between"
                  }}
                >
                  <div className="hx-stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{t(opt.label)}</span>
                    <span className="hx-page-sub">{t(opt.description)}</span>
                  </div>
                  <Switch
                    checked={draft.includes(opt.value)}
                    disabled={busy || opt.value === "en"}
                    label={t(opt.label)}
                    onChange={(next) => toggleDraft(opt.value, next)}
                  />
                </div>
              ))}
            </div>
            {err && <Alert tone="danger">{t(err)}</Alert>}
          </div>
        </Modal>
      )}
    </>
  );
}

export function SubAccountsPage() {
  useLocale();
  const { user, matrix } = useAuth();
  const caps = usersUiCaps(matrix, user?.role ?? null);
  const { data, loading, error, reload } = useAsync(() => listUsers(), []);

  const [showCreate, setShowCreate] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function runMutation(fn: () => Promise<unknown>): Promise<boolean> {
    setActionError(null);
    try {
      await fn();
      reload();
      return true;
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.reasonCode === "PEER_ROLE_FORBIDDEN" || /PEER_ROLE/i.test(e.message)) {
          setActionError(e.message || "不能操作与自己同级或更高职级的账号。");
        } else if (e.reasonCode === "SELF_DISABLE_FORBIDDEN") {
          setActionError(e.message || "不能停用当前登录账号。");
        } else {
          setActionError(e.message);
        }
      } else {
        setActionError("操作失败。");
      }
      return false;
    }
  }

  const actorRole = user?.role ?? null;

  const cols: TableColumn<SafeUser>[] = [
    { key: "username", header: t("用户名") },
    {
      key: "nickname",
      header: t("昵称"),
      render: (r) => (
        <NicknameCell
          user={r}
          canUpdate={caps.canUpdate}
          onSave={async (nickname) => {
            const ok = await runMutation(() => updateUser(r.id, { nickname }));
            if (!ok) throw new Error("nickname_update_failed");
          }}
        />
      ),
    },
    {
      key: "role",
      header: t("角色"),
      render: (r) => {
        const canEditRole = caps.canUpdate && canManageUserRole(actorRole, r.role);
        return canEditRole ? (
          <Select
            options={ROLE_OPTS.filter((opt) => canManageUserRole(actorRole, opt.value))}
            value={r.role}
            onChange={(e) =>
              void runMutation(() => updateUser(r.id, { role: e.target.value as Role }))
            }
          />
        ) : (
          <Badge tone="info">{r.role}</Badge>
        );
      },
    },
    {
      key: "status",
      header: t("状态"),
      render: (r) => (
        <span className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
          <StatusDot status={dot(r.status)} />
          {r.status === "active" ? t("启用") : t("已停用")}
        </span>
      ),
    },
    {
      key: "translation_enabled",
      header: t("翻译预览功能"),
      render: (r) => {
        const enabled = r.translation_enabled !== false;
        if (!caps.canUpdate) {
          return <Badge tone={enabled ? "success" : "neutral"}>{enabled ? t("开启") : t("关闭")}</Badge>;
        }
        return (
          <Switch
            checked={enabled}
            label={enabled ? t("开启") : t("关闭")}
            onChange={(next) =>
              void runMutation(() =>
                updateUser(r.id, {
                  translation_enabled: next,
                  ...(next
                    ? {
                        allowed_send_languages: normalizeAllowedSendLanguages(
                          r.allowed_send_languages?.length
                            ? r.allowed_send_languages
                            : DEFAULT_ALLOWED_SEND_LANGUAGES
                        )
                      }
                    : {})
                })
              )
            }
          />
        );
      },
    },
    {
      key: "delete_unrestricted",
      header: t("自由删除"),
      render: (r) => {
        const open = r.delete_unrestricted === true;
        if (!caps.canUpdate) {
          return <Badge tone={open ? "warning" : "neutral"}>{open ? t("已放开") : t("限制中")}</Badge>;
        }
        return (
          <Switch
            checked={open}
            label={open ? t("已放开") : t("限制中")}
            onChange={(next) => void runMutation(() => updateUser(r.id, { delete_unrestricted: next }))}
          />
        );
      },
    },
    {
      key: "allowed_send_languages",
      header: t("允许发送语言"),
      render: (r) => (
        <AllowedSendLanguagesCell
          user={r}
          canUpdate={caps.canUpdate}
          onSave={async (langs) => runMutation(() => updateUser(r.id, { allowed_send_languages: langs }))}
        />
      ),
    },
    {
      key: "last_login_at",
      header: t("最近登录"),
      render: (r) => (r.last_login_at ? new Date(r.last_login_at).toLocaleString() : "—"),
    },
    {
      key: "ops",
      header: t("操作"),
      render: (r) => {
        if (!caps.canDisable) return <span className="hx-page-sub">—</span>;
        if (r.status === "disabled") {
          return (
            <Button variant="primary" onClick={() => void runMutation(() => enableUser(r.id))}>
              {t("启用")}
            </Button>
          );
        }
        const isSelf = r.id === user?.user_id;
        const peerBlocked = !canManageUserRole(actorRole, r.role);
        const disableBlocked = isSelf || peerBlocked;
        const peerBlockedTitle = peerBlocked ? t("不能停用与自己同级或更高职级的账号") : undefined;
        const title = isSelf ? t("不能停用当前登录账号") : peerBlockedTitle;
        return (
          <Button
            variant="ghost"
            disabled={disableBlocked}
            title={title}
            onClick={() => void runMutation(() => disableUser(r.id))}
          >
            {t("停用")}
          </Button>
        );
      },
    },
  ];

  return (
    <div>
      <div className="hx-page-title">{t("子账号管理")}</div>
      {caps.canCreate ? (
        <div className="hx-page-actions">
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            {t("+ 新建子账号")}
          </Button>
        </div>
      ) : (
        <Alert tone="info">
          {t("当前角色为只读视图：仅可查看，无新建 / 改角色 / 停用 / 启用权限。")}
        </Alert>
      )}

      {actionError && <Alert tone="danger">{t(actionError)}</Alert>}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={data}
          onRetry={reload}
          emptyTitle={t("暂无子账号")}
        >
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
  useLocale();
  const [username, setUsername] = useState("");
  const [nickname, setNickname] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("Agent");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      await createUser({
        username,
        nickname: nickname.trim(),
        password,
        role,
      });
      onCreated();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t("创建失败。"));
    } finally {
      setBusy(false);
    }
  }

  const nicknameOk = nickname.trim().length >= 1 && nickname.trim().length <= NICKNAME_MAX;

  return (
    <Modal
      open
      title={t("新建子账号")}
      onClose={onClose}
      footer={
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onClose}>
            {t("取消")}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!username || !nicknameOk || password.length < 8}
            onClick={() => void submit()}
          >
            {t("创建")}
          </Button>
        </div>
      }
    >
      <div className="hx-stack">
        <Input
          label={t("用户名")}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="off"
        />
        <Input
          label={t("昵称（1–{max} 字，桌面侧栏 @ 后展示）", { max: NICKNAME_MAX })}
          value={nickname}
          maxLength={NICKNAME_MAX}
          onChange={(e) => setNickname(e.target.value.slice(0, NICKNAME_MAX))}
          autoComplete="off"
        />
        <PasswordInput
          label={t("初始密码（至少 8 位）")}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
        />
        <Select
          label={t("角色")}
          options={ROLE_OPTS}
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        />
        {err && <Alert tone="danger">{t(err)}</Alert>}
      </div>
    </Modal>
  );
}
