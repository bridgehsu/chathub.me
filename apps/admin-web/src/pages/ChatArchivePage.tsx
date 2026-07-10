/*
 * #2 聊天归档管理页。接入 GET /archive/messages。
 * 红线：只展示脱敏字段（self_masked / peer_masked / preview），不展示原文。
 */
import { useMemo, useState } from "react";
import { Table, Select, Input, Badge, Alert, Button } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listArchivedMessages, type ArchiveFilters } from "../api/archiveApi";
import type { ArchivedMessageRow } from "../api/types";

const CHAT_TYPE_OPTS = [
  { value: "", label: "全部类型" },
  { value: "direct", label: "单聊" },
  { value: "group", label: "群聊" }
];

const DIR_OPTS = [
  { value: "", label: "全部方向" },
  { value: "in", label: "收到" },
  { value: "out", label: "发送" }
];

const PAGE_SIZE = 20;

const cols: TableColumn<ArchivedMessageRow>[] = [
  { key: "captured_at", header: "采集时间", render: (r) => new Date(r.captured_at).toLocaleString() },
  { key: "sent_at", header: "消息时间", render: (r) => r.sent_at ? new Date(r.sent_at).toLocaleString() : "—" },
  { key: "operator_user_id", header: "客服", render: (r) => r.operator_user_id ?? "—" },
  { key: "chat_type", header: "类型", render: (r) => r.chat_type === "group" ? <Badge tone="info">群聊</Badge> : <Badge tone="neutral">单聊</Badge> },
  { key: "direction", header: "方向", render: (r) => r.direction === "in" ? "收到" : "发送" },
  { key: "self_masked", header: "我方账户", render: (r) => r.self_masked ?? "—" },
  { key: "peer_masked", header: "对方账户", render: (r) => r.peer_masked ?? "—" },
  {
    key: "preview",
    header: "内容预览（脱敏）",
    render: (r) => (
      <span className="hx-page-sub">
        {r.deleted ? <Badge tone="danger">已删除</Badge> : null}
        {r.edited ? <Badge tone="neutral">已编辑×{r.edit_count}</Badge> : null}
        {" "}{r.preview}
      </span>
    )
  }
];

export function ChatArchivePage() {
  const [filters, setFilters] = useState<ArchiveFilters>({});
  const [page, setPage] = useState(1);

  const query = useMemo<ArchiveFilters>(() => ({ ...filters, page, page_size: PAGE_SIZE }), [filters, page]);
  const { data, loading, error, reload } = useAsync(() => listArchivedMessages(query), [query]);

  function setFilter(patch: Partial<ArchiveFilters>) {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  }

  const total = data?.pagination?.filtered_total ?? 0;
  const hasNext = page * PAGE_SIZE < total;

  return (
    <div>
      <div className="hx-page-title">聊天归档</div>
      <Alert tone="info">
        只读 · 仅展示脱敏预览（self_masked / peer_masked / preview）。原文查看需 SENSITIVE_VIEW 权限并写审计。
      </Alert>

      <div className="hx-page-actions" style={{ flexWrap: "wrap", gap: "var(--hx-space-2)" }}>
        <Select options={CHAT_TYPE_OPTS} value={filters.chat_type ?? ""} onChange={(e) => setFilter({ chat_type: e.target.value as ArchiveFilters["chat_type"] || undefined })} />
        <Select options={DIR_OPTS} value={filters.direction ?? ""} onChange={(e) => setFilter({ direction: e.target.value as ArchiveFilters["direction"] || undefined })} />
        <Input placeholder="客服 user_id" value={filters.operator_user_id ?? ""} onChange={(e) => setFilter({ operator_user_id: e.target.value || undefined })} />
        <Input placeholder="env_id" value={filters.env_id ?? ""} onChange={(e) => setFilter({ env_id: e.target.value || undefined })} />
        <Input type="date" value={filters.date_from ?? ""} onChange={(e) => setFilter({ date_from: e.target.value || undefined })} />
        <Input type="date" value={filters.date_to ?? ""} onChange={(e) => setFilter({ date_to: e.target.value || undefined })} />
        <Button variant="ghost" onClick={reload}>刷新</Button>
      </div>

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={(d) => (d.data ?? []).length === 0} emptyTitle="暂无归档记录">
          {(d) => (
            <>
              <Table columns={cols} rows={d.data ?? []} rowKey={(r) => r.id} />
              <div className="hx-row" style={{ gap: "var(--hx-space-2)", marginTop: "var(--hx-space-3)", alignItems: "center" }}>
                <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</Button>
                <span className="hx-page-sub">第 {page} 页 · 共 {total} 条</span>
                <Button variant="ghost" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>下一页</Button>
              </div>
            </>
          )}
        </AsyncView>
      </div>
    </div>
  );
}
