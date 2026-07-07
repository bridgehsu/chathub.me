import { Card, Badge, StatusDot, Alert } from "@hx/ui";
import { groups } from "@hx/mock-data";
import type { SessionEnv } from "@hx/shared-types";

export function SessionPanel({ envId, sessionEnvs }: { envId: string; sessionEnvs: SessionEnv[] }) {
  const e = sessionEnvs.find((x) => x.id === envId);
  if (!e) return <Alert tone="info">未选择会话环境。</Alert>;
  const group = groups.find((g) => g.id === e.groupId);
  const dot = e.loginStatus === "online" ? "online" : e.loginStatus === "logged_out" ? "error" : "offline";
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
      <Card title="操作记录摘要">
        <ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)", color: "var(--hx-text-secondary)" }}>
          <li>12:01 自动翻译 12 条（mock）</li>
          <li>11:50 客服插入 AI 建议 1 次（mock）</li>
          <li>11:30 登录成功（mock）</li>
        </ul>
      </Card>
      <Alert tone="info">T2 为静态展示，不接真实 WebView / 代理连接。</Alert>
    </div>
  );
}
