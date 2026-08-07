import { useState } from "react";
import { Alert, Badge, Button, Input, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listCustomerProfiles } from "../api/customerProfileApi";
import type { CustomerProfileRow } from "../api/customerProfileApi";

const PLATFORM_OPTS = [
  { value: "", label: "全部平台" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" }
];

const AI_STATUS_LABEL: Record<string, string> = {
  none: "未初始化",
  pending: "AI 初始化中",
  done: "AI 已初始化",
  manual: "人工维护"
};

const PAGE_SIZE = 20;

const cols: TableColumn<CustomerProfileRow>[] = [
  { key: "updated_at", header: "更新时间", render: (r) => new Date(r.updated_at || "").toLocaleString() },
  { key: "platform", header: "平台", render: (r) => <Badge tone="neutral">{r.platform}</Badge> },
  { key: "env_id", header: "环境 ID" },
  { key: "peer_name", header: "联系人", render: (r) => r.peer_name || "—" },
  { key: "name", header: "姓名", render: (r) => r.name || "—" },
  { key: "region", header: "地区", render: (r) => r.region || "—" },
  { key: "tags", header: "标签", render: (r) => (r.tags?.length ? r.tags.join(" · ") : "—") },
  { key: "ai_init_status", header: "AI 状态", render: (r) => <Badge tone="info">{AI_STATUS_LABEL[r.ai_init_status] || r.ai_init_status}</Badge> },
  { key: "conversation_id_masked", header: "会话 ID", render: (r) => r.conversation_id_masked || r.conversation_id },
  { key: "updated_by_username", header: "最后编辑", render: (r) => r.updated_by_username || r.updated_by_user_id || "—" }
];

export function CustomerProfilePage() {
  const [platform, setPlatform] = useState("");
  const [envId, setEnvId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const query = {
    platform: (platform === "whatsapp" || platform === "telegram" ? platform : undefined) as
      | "whatsapp"
      | "telegram"
      | undefined,
    env_id: envId.trim() || undefined,
    q: q.trim() || undefined,
    page,
    page_size: PAGE_SIZE
  };

  const { data, loading, error, reload } = useAsync(() => listCustomerProfiles(query), [JSON.stringify(query)]);
  const total = data?.pagination.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasNext = page * PAGE_SIZE < total;

  return (
    <div className="hx-stack">
      <h1 className="hx-page-title">客户画像</h1>
      <p className="hx-page-sub">查看租户内全部客户画像（按环境 + 平台 + 会话区分）。当前为手动维护；AI 初始化接口已预留。</p>

      <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap", alignItems: "flex-end" }}>
        <label>
          <div className="hx-page-sub">平台</div>
          <Select options={PLATFORM_OPTS} value={platform} onChange={(e) => { setPlatform(e.target.value); setPage(1); }} />
        </label>
        <Input label="环境 ID" value={envId} onChange={(e) => { setEnvId(e.target.value); setPage(1); }} placeholder="可选" />
        <Input label="搜索" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="姓名 / 摘要 / 备注" />
        <Button variant="secondary" onClick={() => reload()}>刷新</Button>
      </div>

      <AsyncView
        loading={loading}
        error={error}
        data={data?.rows ?? null}
        onRetry={reload}
        emptyTitle="暂无客户画像"
      >
        {(rows) => <Table columns={cols} rows={rows} rowKey={(r) => r.id} />}
      </AsyncView>

      <div className="hx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <span className="hx-page-sub">共 {total} 条 · 第 {page}/{totalPages} 页</span>
        <div className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
          <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</Button>
          <Button variant="ghost" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      </div>

      <Alert tone="info">列表中的会话 ID 为脱敏展示。完整编辑请在桌面端「画像」面板进行。</Alert>
    </div>
  );
}
