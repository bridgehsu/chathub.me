import { useEffect, useState } from "react";
import { Card, Badge, StatusDot, Alert } from "@hx/ui";
import { groups } from "@hx/mock-data";
import type { SessionEnv } from "@hx/shared-types";

type TakeoverSessionItem = {
  session_id: string;
  by_user_id?: string;
  by_username?: string | null;
  wa_account?: string | null;
  conversation_id?: string | null;
  peer_name?: string | null;
  peer_account?: string | null;
  chat_type?: string | null;
  since?: string;
};

type TakeoverState = {
  taken_over?: boolean;
  sessions?: TakeoverSessionItem[];
};

function maskAccount(v: string | null | undefined): string {
  if (!v) return "未知";
  if (v.length <= 6) return v;
  return `${v.slice(0, 3)}…${v.slice(-4)}`;
}

function peerLabel(s: TakeoverSessionItem): string {
  if (s.peer_name) return s.peer_name;
  if (s.peer_account) return maskAccount(s.peer_account);
  if (s.conversation_id) return maskAccount(s.conversation_id);
  return "未知会话";
}

export function SessionPanel({ envId, sessionEnvs }: { envId: string; sessionEnvs: SessionEnv[] }) {
  const e = sessionEnvs.find((x) => x.id === envId);
  const [takeover, setTakeover] = useState<TakeoverState>({ taken_over: false, sessions: [] });

  useEffect(() => {
    const bridge = window.hx?.takeover;
    if (!bridge) return;
    let cancelled = false;
    const apply = (raw: unknown) => {
      if (cancelled) return;
      const data = (raw && typeof raw === "object" ? raw : {}) as TakeoverState;
      setTakeover({
        taken_over: Boolean(data.taken_over),
        sessions: Array.isArray(data.sessions) ? data.sessions : []
      });
    };
    void bridge.getState().then((r) => apply(r?.data ?? r));
    const off = bridge.onState(apply);
    const poll = window.setInterval(() => {
      void bridge.refresh().then((r) => apply(r?.data ?? r));
    }, 10_000);
    return () => {
      cancelled = true;
      off();
      window.clearInterval(poll);
    };
  }, []);

  if (!e) return <Alert tone="info">未选择会话环境。</Alert>;
  const group = groups.find((g) => g.id === e.groupId);
  const dot = e.loginStatus === "online" ? "online" : e.loginStatus === "logged_out" ? "error" : "offline";
  const sessions = takeover.sessions ?? [];

  return (
    <div className="hx-stack">
      <Card title="当前环境信息">
        <div className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
          <div className="hx-panel-row"><span className="hx-panel-label">环境名称</span><span>{e.name}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">平台</span><Badge tone="info">WhatsApp</Badge></div>
          <div className="hx-panel-row"><span className="hx-panel-label">分组</span><span>{group?.name}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">所属员工</span><span>@{e.owner}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">登录状态</span><span className="hx-row" style={{ gap: "var(--hx-space-1)" }}><StatusDot status={dot} />{e.loginStatus}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">代理状态</span><Badge tone={e.proxyOn ? "success" : "neutral"}>{e.proxyOn ? "已启用" : "未启用"}</Badge></div>
          <div className="hx-panel-row"><span className="hx-panel-label">最近同步</span><span>{e.lastSyncAt}</span></div>
        </div>
      </Card>

      <Card title="已接管的会话">
        {sessions.length === 0 ? (
          <div className="hx-page-sub">当前没有被管理员接管的会话。</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)", color: "var(--hx-text-secondary)" }}>
            {sessions.map((s) => (
              <li key={s.session_id} style={{ marginBottom: 8 }}>
                <div className="hx-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Badge tone="danger">接管中</Badge>
                  <span>{peerLabel(s)}</span>
                  <Badge tone="neutral">{s.chat_type === "group" ? "群聊" : "私聊"}</Badge>
                </div>
                <div style={{ fontSize: 12, marginTop: 2 }}>
                  接管人：{s.by_username || s.by_user_id || "管理员"}
                  {s.wa_account ? ` · WA ${maskAccount(s.wa_account)}` : ""}
                  {s.since ? ` · 开始 ${new Date(s.since).toLocaleString()}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div style={{ marginTop: 8 }}>
          <Alert tone="warning">
            被接管的会话打开时会显示遮罩提示；切换到其他会话不受影响。
          </Alert>
        </div>
      </Card>
    </div>
  );
}
