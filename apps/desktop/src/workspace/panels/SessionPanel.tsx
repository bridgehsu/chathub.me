import { t } from "../../i18n/t";
import { useEffect, useState } from "react";
import { Card, Badge, StatusDot, Alert } from "@hx/ui";
import { groups } from "@hx/mock-data";
import type { SessionEnv } from "@hx/shared-types";

type TakeoverSessionItem = {
  session_id: string;
  role?: "target" | "admin";
  by_user_id?: string;
  by_username?: string | null;
  target_user_id?: string;
  target_username?: string | null;
  wa_account?: string | null;
  conversation_id?: string | null;
  peer_name?: string | null;
  peer_account?: string | null;
  chat_type?: string | null;
  since?: string;
};

type TakeoverState = {
  taken_over?: boolean;
  controlling?: boolean;
  sessions?: TakeoverSessionItem[];
  controlling_sessions?: TakeoverSessionItem[];
};

function maskAccount(v: string | null | undefined): string {
  if (!v) return t("未知");
  if (v.length <= 6) return v;
  return `${v.slice(0, 3)}…${v.slice(-4)}`;
}

function peerLabel(s: TakeoverSessionItem): string {
  if (s.peer_name) return s.peer_name;
  if (s.peer_account) return maskAccount(s.peer_account);
  if (s.conversation_id) return maskAccount(s.conversation_id);
  return t("未知会话");
}

export function SessionPanel({
  envId,
  sessionEnvs,
  onEditProxy
}: {
  envId: string;
  sessionEnvs: SessionEnv[];
  /** 点击代理状态时打开当前会话代理配置 */
  onEditProxy?: (envId: string) => void;
}) {
  const e = sessionEnvs.find((x) => x.id === envId);
  const [takeover, setTakeover] = useState<TakeoverState>({
    taken_over: false,
    controlling: false,
    sessions: [],
    controlling_sessions: []
  });

  useEffect(() => {
    const bridge = window.hx?.takeover;
    if (!bridge) return;
    let cancelled = false;
    const apply = (raw: unknown) => {
      if (cancelled) return;
      const data = (raw && typeof raw === "object" ? raw : {}) as TakeoverState;
      setTakeover({
        taken_over: Boolean(data.taken_over),
        controlling: Boolean(data.controlling),
        sessions: Array.isArray(data.sessions) ? data.sessions : [],
        controlling_sessions: Array.isArray(data.controlling_sessions) ? data.controlling_sessions : []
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

  if (!e) return <Alert tone="info">{t("未选择会话环境。")}</Alert>;
  const group = groups.find((g) => g.id === e.groupId);
  const dot = e.loginStatus === "online" ? "online" : e.loginStatus === "logged_out" ? "error" : "offline";
  const takenSessions = takeover.sessions ?? [];
  const controllingSessions = takeover.controlling_sessions ?? [];

  return (
    <div className="hx-stack">
      <Card title={t("当前环境信息")}>
        <div className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
          <div className="hx-panel-row"><span className="hx-panel-label">{t("环境名称")}</span><span>{e.name}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">{t("平台")}</span><Badge tone="info">WhatsApp</Badge></div>
          <div className="hx-panel-row"><span className="hx-panel-label">{t("分组")}</span><span>{group?.name}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">{t("所属员工")}</span><span>@{e.nickname || e.owner}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">{t("登录状态")}</span><span className="hx-row" style={{ gap: "var(--hx-space-1)" }}><StatusDot status={dot} />{e.loginStatus}</span></div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">{t("代理状态")}</span>
            {onEditProxy ? (
              <button
                type="button"
                className="hx-env__fingerprint-button"
                title={t("配置当前会话代理")}
                onClick={() => onEditProxy(e.id)}
              >
                <Badge tone={e.proxyOn ? "success" : "neutral"}>{t("代理")} {e.proxyOn ? "on" : "off"}</Badge>
              </button>
            ) : (
              <Badge tone={e.proxyOn ? "success" : "neutral"}>{t("代理")} {e.proxyOn ? "on" : "off"}</Badge>
            )}
          </div>
          <div className="hx-panel-row"><span className="hx-panel-label">{t("最近同步")}</span><span>{e.lastSyncAt || "—"}</span></div>
        </div>
      </Card>

      <Card title={t("已接管的会话（被接管）")}>
        {takenSessions.length === 0 ? (
          <div className="hx-page-sub">{t("当前没有被管理员接管的会话。")}</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)", color: "var(--hx-text-secondary)" }}>
            {takenSessions.map((s) => (
              <li key={s.session_id} style={{ marginBottom: 8 }}>
                <div className="hx-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Badge tone="danger">{t("被接管")}</Badge>
                  <span>{peerLabel(s)}</span>
                  <Badge tone="neutral">{s.chat_type === "group" ? t("群聊") : t("私聊")}</Badge>
                </div>
                <div style={{ fontSize: 12, marginTop: 2 }}>
                  {t("接管人：{name}", { name: s.by_username || s.by_user_id || t("管理员") })}
                  {s.wa_account ? ` · WA ${maskAccount(s.wa_account)}` : ""}
                  {s.since ? t(" · 开始 {time}", { time: new Date(s.since).toLocaleString() }) : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div style={{ marginTop: 8 }}>
          <Alert tone="warning">
            {t("进入被接管会话会立刻遮挡并禁止发送；切换其他会话不受影响。")}
          </Alert>
        </div>
      </Card>

      <Card title={t("我发起的接管")}>
        {controllingSessions.length === 0 ? (
          <div className="hx-page-sub">{t("当前没有你正在接管的会话。")}</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)", color: "var(--hx-text-secondary)" }}>
            {controllingSessions.map((s) => (
              <li key={s.session_id} style={{ marginBottom: 8 }}>
                <div className="hx-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Badge tone="warning">{t("已接管")}</Badge>
                  <span>{peerLabel(s)}</span>
                  <Badge tone="neutral">{s.chat_type === "group" ? t("群聊") : t("私聊")}</Badge>
                </div>
                <div style={{ fontSize: 12, marginTop: 2 }}>
                  {t("被接管人：{name}", { name: s.target_username || s.target_user_id || t("客服") })}
                  {s.wa_account ? ` · WA ${maskAccount(s.wa_account)}` : ""}
                  {s.since ? t(" · 开始 {time}", { time: new Date(s.since).toLocaleString() }) : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div style={{ marginTop: 8 }}>
          <Alert tone="info">{t("打开已接管会话时，聊天顶部会提示「当前会话已接管」。")}</Alert>
        </div>
      </Card>
    </div>
  );
}
