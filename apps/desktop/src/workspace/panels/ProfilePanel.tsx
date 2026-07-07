import { Card, Badge, Alert, Button } from "@hx/ui";
import { profiles } from "@hx/mock-data";

export function ProfilePanel({ conversationId }: { conversationId: string }) {
  const p = profiles[conversationId];
  if (!p) {
    return <Alert tone="info">该会话暂无画像数据（mock）。</Alert>;
  }
  return (
    <div className="hx-stack">
      <Card title="客户基础信息">
        <div className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
          <div className="hx-panel-row"><span className="hx-panel-label">姓名</span><span>{p.name}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">地区</span><span>{p.region}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">语言</span><span>{p.language}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">手机号</span><span>{p.phoneMasked} <Badge tone="warning">脱敏</Badge></span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">邮箱</span><span>{p.emailMasked} <Badge tone="warning">脱敏</Badge></span></div>
          <div className="hx-panel-row">
            <Button variant="ghost" disabled title="Agent 默认不可查看敏感原文">查看原文</Button>
            <Badge tone="danger">Agent 无权限</Badge>
          </div>
        </div>
      </Card>
      <Card title="最近聊天摘要"><div style={{ color: "var(--hx-text-secondary)" }}>{p.summary}</div></Card>
      <Card title="标签"><div className="hx-row">{p.tags.map((t) => <Badge key={t} tone="info">{t}</Badge>)}</div></Card>
      <Card title="历史充值"><Badge tone="neutral">{p.rechargeHistoryPlaceholder}</Badge></Card>
      <Card title="来源渠道"><div style={{ color: "var(--hx-text-secondary)" }}>{p.source}</div></Card>
      <Card title="风险提示"><Alert tone="warning">{p.risk}</Alert></Card>
      <Card title="AI 总结"><div style={{ color: "var(--hx-text-secondary)" }}>{p.aiSummary}</div></Card>
      <Card title="跟进记录"><ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)", color: "var(--hx-text-secondary)" }}>{p.followUps.map((f, i) => <li key={i}>{f}</li>)}</ul></Card>
      <Card title="客服备注"><div style={{ color: "var(--hx-text-secondary)" }}>{p.agentNote}</div></Card>
      <Alert tone="warning">敏感字段对 Agent 默认脱敏展示；查看原文需 Manager/Admin 受控操作并写审计（MVP 1 不实现真实脱敏逻辑）。</Alert>
    </div>
  );
}
