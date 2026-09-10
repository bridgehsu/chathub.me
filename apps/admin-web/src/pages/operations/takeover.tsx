/*
 * #3 管理员接管（会话级）。仅 Admin。
 * 工作台：Admin 自身置顶 → 在线子账号 → WA 账号 → 进行中会话；
 * 与 Admin 同 WA + 同会话时显示「接管」。
 */
import { useEffect, useMemo, useState } from "react";
import { Table, Button, Badge, Alert, Input, Modal, StatusDot, Tabs } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  getTakeoverWorkspace,
  listTakeoverSessions,
  startTakeover,
  stopTakeover,
} from "../../api/takeoverApi";
import { ApiError } from "../../api/errors";
import type {
  TakeoverSessionRow,
  TakeoverWorkspaceAgent,
  TakeoverWorkspaceChat,
  TakeoverWorkspaceAccount,
} from "../../api/types";
import { t, useLocale } from "../../i18n";

function maskAccount(v: string | null | undefined): string {
  if (!v) return t("未知号");
  const cleaned = v.replace(/^(tg:|tg_peer:|tg_name:)/i, "");
  if (cleaned.length <= 6) return cleaned;
  return `${cleaned.slice(0, 3)}…${cleaned.slice(-4)}`;
}

function accountPlatform(acct: TakeoverWorkspaceAccount): "whatsapp" | "telegram" {
  if (acct.platform === "telegram") return "telegram";
  if (acct.chats.some((c) => c.platform === "telegram")) return "telegram";
  const a = (acct.wa_account || "").toLowerCase();
  if (a.startsWith("tg:") || a.startsWith("tg_peer:") || a.startsWith("tg_name:"))
    return "telegram";
  return "whatsapp";
}

function platformBadge(platform: "whatsapp" | "telegram") {
  return platform === "telegram" ? <Badge tone="info">TG</Badge> : <Badge tone="success">WA</Badge>;
}

function chatLabel(c: TakeoverWorkspaceChat): string {
  if (c.peer_name && c.peer_name.trim()) return c.peer_name.trim();
  // TG：无名称时不要把纯 peerId 伪装成「电话」；群用「群 · id」提示
  const plat = c.platform === "telegram" ? "telegram" : undefined;
  const raw = (c.peer_account || "").replace(/^(tg:|tg_peer:|tg_name:)/i, "");
  if (plat === "telegram" || /^(tg:|tg_peer:)/i.test(c.peer_account || "")) {
    if (c.chat_type === "group" || (raw && raw.startsWith("-"))) {
      return raw ? t("群 · {id}", { id: maskAccount(raw) }) : t("群聊");
    }
    if (raw && /^-?\d+$/.test(raw)) return t("用户 · {id}", { id: maskAccount(raw) });
  }
  if (c.peer_account) return maskAccount(c.peer_account);
  return `${c.conversation_ref.slice(0, 12)}…`;
}

function sessionPeerLabel(r: TakeoverSessionRow): string {
  if (r.peer_name) return r.peer_name;
  if (r.peer_account) return maskAccount(r.peer_account);
  if (r.conversation_id) return maskAccount(r.conversation_id);
  if (r.conversation_ref) return `${r.conversation_ref.slice(0, 12)}…`;
  return "—";
}

function Chevron({ open }: { open: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        display: "inline-block",
        width: 14,
        fontSize: 12,
        color: "var(--hx-text-muted, #6b7280)",
        transform: open ? "rotate(90deg)" : "rotate(0deg)",
        transition: "transform 0.12s ease",
        flexShrink: 0,
      }}
    >
      ▶
    </span>
  );
}

function AgentBlock(props: {
  agent: TakeoverWorkspaceAgent;
  open: boolean;
  openWa: Set<string>;
  platformFilter: "all" | "whatsapp" | "telegram";
  onToggleAgent: () => void;
  onToggleWa: (waHash: string) => void;
  onTakeover: (
    agent: TakeoverWorkspaceAgent,
    acct: TakeoverWorkspaceAccount,
    chat: TakeoverWorkspaceChat
  ) => void;
  onStop: (sessionId: string) => void;
}) {
  useLocale();
  const { agent, open, openWa, platformFilter, onToggleAgent, onToggleWa, onTakeover, onStop } =
    props;
  const accounts = agent.wa_accounts.filter((a) => {
    if (platformFilter === "all") return true;
    return accountPlatform(a) === platformFilter;
  });
  const chatCount = accounts.reduce((n, a) => n + a.chats.length, 0);
  const waCount = accounts.filter((a) => accountPlatform(a) === "whatsapp").length;
  const tgCount = accounts.filter((a) => accountPlatform(a) === "telegram").length;
  const summary = t("{wa} 个 WA · {tg} 个 TG · {count} 个会话", {
    wa: waCount,
    tg: tgCount,
    count: chatCount,
  });

  return (
    <div
      style={{
        border: "1px solid var(--hx-border, #e5e7eb)",
        borderRadius: 8,
        padding: "var(--hx-space-3)",
        marginBottom: "var(--hx-space-3)",
      }}
    >
      <button
        type="button"
        onClick={onToggleAgent}
        aria-expanded={open}
        style={{
          all: "unset",
          cursor: "pointer",
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--hx-space-2)",
          alignItems: "center",
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        <Chevron open={open} />
        <StatusDot status={agent.online ? "online" : "offline"} />
        <strong>{agent.username}</strong>
        <Badge tone="neutral">{agent.role}</Badge>
        {agent.is_self && <Badge tone="info">{t("当前账号")}</Badge>}
        <span className="hx-page-sub">{agent.online ? t("在线") : t("离线")}</span>
        <span className="hx-page-sub">{summary}</span>
        {agent.last_seen_at && (
          <span className="hx-page-sub">
            {t("最近：{time}", { time: new Date(agent.last_seen_at).toLocaleString() })}
          </span>
        )}
      </button>

      {open && (
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          {accounts.length === 0 ? (
            <div className="hx-page-sub">
              {t("暂无 WhatsApp / Telegram 账号或进行中会话（需桌面心跳或近期归档）")}
            </div>
          ) : (
            accounts.map((acct) => {
              const plat = accountPlatform(acct);
              const waKey = `${acct.env_id || "default"}::${acct.wa_account_hash}`;
              const waOpen = openWa.has(waKey);
              return (
                <div
                  key={waKey}
                  style={{ marginLeft: "var(--hx-space-3)", marginBottom: "var(--hx-space-2)" }}
                >
                  <button
                    type="button"
                    onClick={() => onToggleWa(waKey)}
                    aria-expanded={waOpen}
                    style={{
                      all: "unset",
                      cursor: "pointer",
                      display: "flex",
                      gap: "var(--hx-space-2)",
                      alignItems: "center",
                      marginBottom: waOpen ? 4 : 0,
                    }}
                  >
                    <Chevron open={waOpen} />
                    <span
                      className="hx-page-sub"
                      style={{
                        fontWeight: 600,
                        display: "inline-flex",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      {platformBadge(plat)}
                      {t("环境 {env} · {platform} {account} · {count} 会话", {
                        env: acct.env_id || "default",
                        platform: plat === "telegram" ? "TG" : "WA",
                        account: maskAccount(acct.wa_account),
                        count: acct.chats.length,
                      })}
                    </span>
                  </button>
                  {waOpen && (
                    <ul style={{ margin: 0, paddingLeft: 28 }}>
                      {acct.chats.length === 0 ? (
                        <li className="hx-page-sub">{t("暂无进行中会话")}</li>
                      ) : (
                        acct.chats.map((chat) => (
                          <li
                            key={chat.conversation_ref}
                            className="hx-row"
                            style={{
                              gap: "var(--hx-space-2)",
                              alignItems: "center",
                              marginBottom: 4,
                            }}
                          >
                            <span>
                              {chatLabel(chat)}{" "}
                              <Badge tone="neutral">
                                {chat.chat_type === "group" ? t("群") : t("私聊")}
                              </Badge>{" "}
                              <Badge tone={chat.source === "live" ? "success" : "neutral"}>
                                {chat.source === "live" ? t("实时") : t("归档")}
                              </Badge>
                            </span>
                            {chat.takeover_session_id && (
                              <Button
                                variant="ghost"
                                onClick={() => onStop(chat.takeover_session_id as string)}
                              >
                                {t("解除接管")}
                              </Button>
                            )}
                            {chat.can_takeover && (
                              <Button onClick={() => onTakeover(agent, acct, chat)}>
                                {t("接管")}
                              </Button>
                            )}
                          </li>
                        ))
                      )}
                    </ul>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export function TakeoverPage() {
  const locale = useLocale();
  const { user, matrix } = useAuth();
  const canTakeover = can(matrix, user?.role ?? null, "TAKEOVER_CONTROL");

  const {
    data: workspace,
    loading: wsLoading,
    error: wsError,
    reload: reloadWorkspace,
  } = useAsync(() => getTakeoverWorkspace(), []);

  // 桌面心跳约 30s；离线会即时上报。缩短刷新间隔以便后台尽快反映在线/会话变化
  useEffect(() => {
    const timer = window.setInterval(() => {
      reloadWorkspace();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [reloadWorkspace]);

  const {
    data: sessions,
    loading: sessLoading,
    error: sessError,
    reload: reloadSessions,
  } = useAsync(() => listTakeoverSessions(), []);

  const [tab, setTab] = useState("workspace");
  const [platformFilter, setPlatformFilter] = useState<"all" | "whatsapp" | "telegram">("all");
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    agent: TakeoverWorkspaceAgent;
    acct: TakeoverWorkspaceAccount;
    chat: TakeoverWorkspaceChat;
  } | null>(null);
  const [reasonCode, setReasonCode] = useState("COMPLIANCE_REVIEW");
  const [saving, setSaving] = useState(false);
  /** 展开的客服 user_id；默认在线 / 本人展开 */
  const [openAgents, setOpenAgents] = useState<Set<string>>(() => new Set());
  /** 展开的 WA：`${userId}::${waHash}` */
  const [openWa, setOpenWa] = useState<Set<string>>(() => new Set());
  const [collapseSeeded, setCollapseSeeded] = useState(false);

  useEffect(() => {
    if (!workspace || collapseSeeded) return;
    const agents = new Set<string>();
    const was = new Set<string>();
    for (const a of workspace.agents) {
      if (a.online || a.is_self) {
        agents.add(a.user_id);
        for (const acct of a.wa_accounts) {
          was.add(`${a.user_id}::${acct.env_id || "default"}::${acct.wa_account_hash}`);
        }
      }
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpenAgents(agents);

    setOpenWa(was);

    setCollapseSeeded(true);
  }, [workspace, collapseSeeded]);

  function toggleAgent(userId: string) {
    setOpenAgents((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  function toggleWa(userId: string, waHash: string) {
    const key = `${userId}::${waHash}`;
    setOpenWa((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function expandAll() {
    if (!workspace) return;
    const agents = new Set<string>();
    const was = new Set<string>();
    for (const a of workspace.agents) {
      agents.add(a.user_id);
      for (const acct of a.wa_accounts) {
        was.add(`${a.user_id}::${acct.env_id || "default"}::${acct.wa_account_hash}`);
      }
    }
    setOpenAgents(agents);
    setOpenWa(was);
  }

  function collapseAll() {
    setOpenAgents(new Set());
    setOpenWa(new Set());
  }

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
        conversation_id: pending.chat.peer_account ?? undefined,
        peer_account: pending.chat.peer_account ?? undefined,
        peer_name: pending.chat.peer_name ?? undefined,
        chat_type: pending.chat.chat_type === "group" ? "group" : "direct",
        env_id: pending.acct.env_id ?? undefined,
        self_account: pending.acct.wa_account ?? undefined,
      });
      setPending(null);
      reloadWorkspace();
      reloadSessions();
      setTab("active");
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("接管失败"));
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
      setActionError(e instanceof ApiError ? e.message : t("解除失败"));
    }
  }

  const activeSessions = (sessions ?? []).filter((s) => s.status === "active");
  const historySessions = sessions ?? [];

  const activeSessionCols = useMemo(
    (): TableColumn<TakeoverSessionRow>[] => [
      {
        key: "by_username",
        header: t("接管人"),
        render: (r) => r.by_username || r.by_user_id,
      },
      {
        key: "target_username",
        header: t("被接管人"),
        render: (r) => r.target_username || r.target_user_id,
      },
      {
        key: "wa_account",
        header: t("接管账号"),
        render: (r) => maskAccount(r.wa_account),
      },
      {
        key: "peer_name",
        header: t("会话对象/群聊"),
        render: (r) => (
          <span>
            {sessionPeerLabel(r)}{" "}
            <Badge tone="neutral">{r.chat_type === "group" ? t("群") : t("私聊")}</Badge>
          </span>
        ),
      },
      {
        key: "started_at",
        header: t("接管时间"),
        render: (r) => new Date(r.started_at).toLocaleString(),
      },
      {
        key: "ops",
        header: t("操作"),
        render: (r) =>
          canTakeover ? (
            <Button variant="ghost" onClick={() => void handleStop(r.id)}>
              {t("解除")}
            </Button>
          ) : null,
      },
    ],
    [locale, canTakeover]
  );

  const historySessionCols = useMemo(
    (): TableColumn<TakeoverSessionRow>[] => [
      {
        key: "by_username",
        header: t("接管人"),
        render: (r) => r.by_username || r.by_user_id,
      },
      {
        key: "target_username",
        header: t("被接管人"),
        render: (r) => r.target_username || r.target_user_id,
      },
      {
        key: "wa_account",
        header: t("接管账号"),
        render: (r) => maskAccount(r.wa_account),
      },
      {
        key: "peer_name",
        header: t("会话对象/群聊"),
        render: (r) => (
          <span>
            {sessionPeerLabel(r)}{" "}
            <Badge tone="neutral">{r.chat_type === "group" ? t("群") : t("私聊")}</Badge>
          </span>
        ),
      },
      {
        key: "started_at",
        header: t("接管时间"),
        render: (r) => new Date(r.started_at).toLocaleString(),
      },
      {
        key: "released_at",
        header: t("解除接管时间"),
        render: (r) => (r.released_at ? new Date(r.released_at).toLocaleString() : "—"),
      },
      {
        key: "status",
        header: t("状态"),
        render: (r) => (
          <Badge tone={r.status === "active" ? "danger" : "neutral"}>
            {r.status === "active" ? t("接管中") : t("已解除")}
          </Badge>
        ),
      },
    ],
    [locale]
  );

  return (
    <div>
      <div className="hx-page-title">{t("管理员接管")}</div>
      <p className="hx-page-sub" style={{ marginBottom: "var(--hx-space-3)" }}>
        {t(
          "仅当后台账号与子账号登录同一 IM 账号（WhatsApp / Telegram）且处于同一聊天会话时，可对该会话发起接管。数据来自桌面心跳，缺失时用近 30 分钟归档兜底。"
        )}
      </p>

      <Tabs
        items={[
          { key: "workspace", label: t("在线账号与会话") },
          { key: "active", label: t("进行中的接管") },
          { key: "history", label: t("接管记录") },
        ]}
        value={tab}
        onChange={setTab}
      />

      {actionError && (
        <div style={{ margin: "var(--hx-space-2) 0" }}>
          <Alert tone="danger">{actionError}</Alert>
        </div>
      )}

      {tab === "workspace" && (
        <div style={{ marginTop: "var(--hx-space-3)" }}>
          <div
            className="hx-page-actions"
            style={{
              marginBottom: "var(--hx-space-2)",
              flexWrap: "wrap",
              gap: "var(--hx-space-2)",
            }}
          >
            <Tabs
              items={[
                { key: "all", label: t("全部") },
                { key: "whatsapp", label: "WhatsApp" },
                { key: "telegram", label: "Telegram" },
              ]}
              value={platformFilter}
              onChange={(k) => setPlatformFilter(k as "all" | "whatsapp" | "telegram")}
            />
            <Button variant="ghost" onClick={expandAll}>
              {t("全部展开")}
            </Button>
            <Button variant="ghost" onClick={collapseAll}>
              {t("全部折叠")}
            </Button>
            <Button variant="ghost" onClick={reloadWorkspace}>
              {t("刷新")}
            </Button>
          </div>
          <AsyncView
            loading={wsLoading}
            error={wsError}
            data={workspace}
            onRetry={reloadWorkspace}
            isEmpty={(d) => d.agents.length === 0}
            emptyTitle={t("暂无账号")}
          >
            {(d) => (
              <div>
                {d.agents.map((agent) => {
                  const waKeys = new Set(
                    [...openWa]
                      .filter((k) => k.startsWith(`${agent.user_id}::`))
                      .map((k) => k.slice(agent.user_id.length + 2))
                  );
                  return (
                    <AgentBlock
                      key={agent.user_id}
                      agent={agent}
                      open={openAgents.has(agent.user_id)}
                      openWa={waKeys}
                      platformFilter={platformFilter}
                      onToggleAgent={() => toggleAgent(agent.user_id)}
                      onToggleWa={(waHash) => toggleWa(agent.user_id, waHash)}
                      onTakeover={(a, acct, chat) =>
                        setPending({
                          agent: a,
                          acct,
                          chat,
                        })
                      }
                      onStop={(id) => void handleStop(id)}
                    />
                  );
                })}
              </div>
            )}
          </AsyncView>
        </div>
      )}

      {tab === "active" && (
        <div style={{ marginTop: "var(--hx-space-3)" }}>
          <div className="hx-page-actions" style={{ marginBottom: "var(--hx-space-2)" }}>
            <Button variant="ghost" onClick={reloadSessions}>
              {t("刷新")}
            </Button>
          </div>
          <AsyncView
            loading={sessLoading}
            error={sessError}
            data={activeSessions}
            onRetry={reloadSessions}
            isEmpty={(d) => d.length === 0}
            emptyTitle={t("暂无进行中的接管")}
          >
            {(d) => (
              <Table
                columns={activeSessionCols}
                rows={d}
                rowKey={(r) => r.id}
              />
            )}
          </AsyncView>
        </div>
      )}

      {tab === "history" && (
        <div style={{ marginTop: "var(--hx-space-3)" }}>
          <div className="hx-page-actions" style={{ marginBottom: "var(--hx-space-2)" }}>
            <span className="hx-page-sub">{t("保留全部接管记录（含已解除）")}</span>
            <Button variant="ghost" onClick={reloadSessions}>
              {t("刷新")}
            </Button>
          </div>
          <AsyncView
            loading={sessLoading}
            error={sessError}
            data={historySessions}
            onRetry={reloadSessions}
            isEmpty={(d) => d.length === 0}
            emptyTitle={t("暂无接管记录")}
          >
            {(d) => <Table columns={historySessionCols} rows={d} rowKey={(r) => r.id} />}
          </AsyncView>
        </div>
      )}

      <Modal
        open={Boolean(pending)}
        title={t("确认会话接管")}
        onClose={() => setPending(null)}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void confirmStart()} disabled={saving || !reasonCode.trim()}>
              {saving ? t("提交中…") : t("确认接管")}
            </Button>
            <Button variant="ghost" onClick={() => setPending(null)}>
              {t("取消")}
            </Button>
          </span>
        }
      >
        {pending && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--hx-space-3)",
            }}
          >
            <Alert tone="danger">
              {t("将锁定子账号对应聊天会话；操作写入审计。")}
            </Alert>
            <div className="hx-page-sub">
              {t("客服：{username} · {platform} {account} · {chat}", {
                username: pending.agent.username,
                platform: accountPlatform(pending.acct) === "telegram" ? "TG" : "WA",
                account: maskAccount(pending.acct.wa_account),
                chat: chatLabel(pending.chat),
              })}
            </div>
            <label>
              <div className="hx-page-sub">{t("接管理由（reason_code）*")}</div>
              <Input value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} />
            </label>
          </div>
        )}
      </Modal>
    </div>
  );
}
