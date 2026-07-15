/*
 * #3 管理员接管（会话级）。仅 Admin。
 * 工作台：Admin 自身置顶 → 在线子账号 → WA 账号 → 进行中会话；
 * 与 Admin 同 WA + 同会话时显示「接管」。
 */
import { useEffect, useState } from "react";
import { Table, Button, Badge, Alert, Input, Modal, StatusDot } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import {
  getTakeoverWorkspace,
  listActiveTakeovers,
  startTakeover,
  stopTakeover
} from "../api/takeoverApi";
import { ApiError } from "../api/errors";
import type {
  TakeoverSessionRow,
  TakeoverWorkspaceAgent,
  TakeoverWorkspaceChat,
  TakeoverWorkspaceAccount
} from "../api/types";

function maskAccount(v: string | null): string {
  if (!v) return "未知号";
  if (v.length <= 6) return v;
  return `${v.slice(0, 3)}…${v.slice(-4)}`;
}

function chatLabel(c: TakeoverWorkspaceChat): string {
  if (c.peer_name) return c.peer_name;
  if (c.peer_account) return maskAccount(c.peer_account);
  return c.conversation_ref.slice(0, 12) + "…";
}

const sessionCols = (
  canStop: boolean,
  onStop: (sessionId: string) => void
): TableColumn<TakeoverSessionRow>[] => [
  { key: "target_user_id", header: "被接管客服" },
  { key: "by_user_id", header: "接管管理员" },
  {
    key: "wa_account_hash",
    header: "WA 账号",
    render: (r) => (r.wa_account_hash ? r.wa_account_hash.slice(0, 10) + "…" : "—")
  },
  {
    key: "conversation_ref",
    header: "会话",
    render: (r) => (r.conversation_ref ? r.conversation_ref.slice(0, 10) + "…" : "—")
  },
  { key: "chat_type", header: "类型", render: (r) => r.chat_type ?? "—" },
  { key: "reason_code", header: "原因", render: (r) => r.reason_code ?? "—" },
  { key: "started_at", header: "开始时间", render: (r) => new Date(r.started_at).toLocaleString() },
  {
    key: "status",
    header: "状态",
    render: (r) => (
      <Badge tone={r.status === "active" ? "danger" : "neutral"}>
        {r.status === "active" ? "接管中" : "已解除"}
      </Badge>
    )
  },
  {
    key: "ops",
    header: "操作",
    render: (r) =>
      canStop && r.status === "active" ? (
        <Button variant="ghost" onClick={() => onStop(r.id)}>
          解除
        </Button>
      ) : null
  }
];

function AgentBlock(props: {
  agent: TakeoverWorkspaceAgent;
  onTakeover: (agent: TakeoverWorkspaceAgent, acct: TakeoverWorkspaceAccount, chat: TakeoverWorkspaceChat) => void;
  onStop: (sessionId: string) => void;
}) {
  const { agent, onTakeover, onStop } = props;
  return (
    <div
      style={{
        border: "1px solid var(--hx-border, #e5e7eb)",
        borderRadius: 8,
        padding: "var(--hx-space-3)",
        marginBottom: "var(--hx-space-3)"
      }}
    >
      <div className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center", marginBottom: "var(--hx-space-2)" }}>
        <StatusDot status={agent.online ? "online" : "offline"} />
        <strong>{agent.username}</strong>
        <Badge tone="neutral">{agent.role}</Badge>
        {agent.is_self && <Badge tone="info">当前账号</Badge>}
        <span className="hx-page-sub">{agent.online ? "在线" : "离线"}</span>
        {agent.last_seen_at && (
          <span className="hx-page-sub">最近 {new Date(agent.last_seen_at).toLocaleString()}</span>
        )}
      </div>

      {agent.wa_accounts.length === 0 ? (
        <div className="hx-page-sub">暂无 WhatsApp 账号 / 进行中会话（需桌面心跳或近期归档）</div>
      ) : (
        agent.wa_accounts.map((acct) => (
          <div key={acct.wa_account_hash} style={{ marginLeft: "var(--hx-space-3)", marginBottom: "var(--hx-space-2)" }}>
            <div className="hx-page-sub" style={{ fontWeight: 600, marginBottom: 4 }}>
              WA {maskAccount(acct.wa_account)}
              {acct.env_id ? ` · env ${acct.env_id}` : ""}
            </div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {acct.chats.map((chat) => (
                <li
                  key={chat.conversation_ref}
                  className="hx-row"
                  style={{ gap: "var(--hx-space-2)", alignItems: "center", marginBottom: 4 }}
                >
                  <span>
                    {chatLabel(chat)}{" "}
                    <Badge tone="neutral">{chat.chat_type === "group" ? "群" : "私聊"}</Badge>{" "}
                    <Badge tone={chat.source === "live" ? "success" : "neutral"}>
                      {chat.source === "live" ? "实时" : "归档"}
                    </Badge>
                  </span>
                  {chat.takeover_session_id && (
                    <Button variant="ghost" onClick={() => onStop(chat.takeover_session_id!)}>
                      解除接管
                    </Button>
                  )}
                  {chat.can_takeover && (
                    <Button onClick={() => onTakeover(agent, acct, chat)}>接管</Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </div>
  );
}

export function TakeoverPage() {
  const { user, matrix } = useAuth();
  const canTakeover = can(matrix, user?.role ?? null, "TAKEOVER_CONTROL");

  const {
    data: workspace,
    loading: wsLoading,
    error: wsError,
    reload: reloadWorkspace
  } = useAsync(() => getTakeoverWorkspace(), []);

  // 桌面心跳约 30s 一轮，后台自动刷新以便看到 live 状态
  useEffect(() => {
    const timer = window.setInterval(() => {
      reloadWorkspace();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [reloadWorkspace]);

  const {
    data: sessions,
    loading: sessLoading,
    error: sessError,
    reload: reloadSessions
  } = useAsync(() => listActiveTakeovers(), []);

  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    agent: TakeoverWorkspaceAgent;
    acct: TakeoverWorkspaceAccount;
    chat: TakeoverWorkspaceChat;
  } | null>(null);
  const [reasonCode, setReasonCode] = useState("COMPLIANCE_REVIEW");
  const [saving, setSaving] = useState(false);

  async function confirmStart() {
    if (!pending || !reasonCode.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      await startTakeover({
        target_user_id: pending.agent.user_id,
        reason_code: reasonCode.trim(),
        wa_account_hash: pending.acct.wa_account_hash,
        conversation_ref: pending.chat.conversation_ref,
        chat_type: pending.chat.chat_type === "group" ? "group" : "direct",
        env_id: pending.acct.env_id ?? undefined,
        self_account: pending.acct.wa_account ?? undefined
      });
      setPending(null);
      reloadWorkspace();
      reloadSessions();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "接管失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleStop(sessionId: string) {
    setActionError(null);
    try {
      await stopTakeover(sessionId);
      reloadWorkspace();
      reloadSessions();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "解除失败");
    }
  }

  const activeSessions = (sessions ?? []).filter((s) => s.status === "active");

  return (
    <div>
      <div className="hx-page-title">管理员接管</div>
      <p className="hx-page-sub" style={{ marginBottom: "var(--hx-space-3)" }}>
        仅当后台账号与子账号登录同一 WhatsApp 号且处于同一聊天会话时，可对该会话发起接管。数据来自桌面心跳，缺失时用近 30 分钟归档兜底。
      </p>

      <div className="hx-page-actions" style={{ marginBottom: "var(--hx-space-2)" }}>
        <span className="hx-page-sub" style={{ fontWeight: 600 }}>
          在线账号与会话
        </span>
        <Button variant="ghost" onClick={reloadWorkspace}>
          刷新
        </Button>
      </div>
      {actionError && (
        <div style={{ marginBottom: "var(--hx-space-2)" }}>
          <Alert tone="danger">{actionError}</Alert>
        </div>
      )}

      <AsyncView
        loading={wsLoading}
        error={wsError}
        data={workspace}
        onRetry={reloadWorkspace}
        isEmpty={(d) => d.agents.length === 0}
        emptyTitle="暂无账号"
      >
        {(d) => (
          <div>
            {d.agents.map((agent) => (
              <AgentBlock
                key={agent.user_id}
                agent={agent}
                onTakeover={(a, acct, chat) => setPending({ agent: a, acct, chat })}
                onStop={(id) => void handleStop(id)}
              />
            ))}
          </div>
        )}
      </AsyncView>

      <div style={{ marginTop: "var(--hx-space-5)" }}>
        <div className="hx-page-actions">
          <span className="hx-page-sub" style={{ fontWeight: 600 }}>
            进行中的接管
          </span>
          <Button variant="ghost" onClick={reloadSessions}>
            刷新
          </Button>
        </div>
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <AsyncView
            loading={sessLoading}
            error={sessError}
            data={activeSessions}
            onRetry={reloadSessions}
            isEmpty={(d) => d.length === 0}
            emptyTitle="暂无进行中的接管"
          >
            {(d) => (
              <Table
                columns={sessionCols(canTakeover, (id) => void handleStop(id))}
                rows={d}
                rowKey={(r) => r.id}
              />
            )}
          </AsyncView>
        </div>
      </div>

      <Modal
        open={Boolean(pending)}
        title="确认会话接管"
        onClose={() => setPending(null)}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void confirmStart()} disabled={saving || !reasonCode.trim()}>
              {saving ? "提交中…" : "确认接管"}
            </Button>
            <Button variant="ghost" onClick={() => setPending(null)}>
              取消
            </Button>
          </span>
        }
      >
        {pending && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-3)" }}>
            <Alert tone="danger">将锁定子账号对应聊天会话；操作写入审计。</Alert>
            <div className="hx-page-sub">
              客服：{pending.agent.username} · WA {maskAccount(pending.acct.wa_account)} ·{" "}
              {chatLabel(pending.chat)}
            </div>
            <label>
              <div className="hx-page-sub">接管理由（reason_code）*</div>
              <Input value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} />
            </label>
          </div>
        )}
      </Modal>
    </div>
  );
}
