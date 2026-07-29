import { useState } from "react";
import { Badge, Button, Input, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { AsyncView } from "../components/AsyncView";
import { useAsync } from "../hooks/useAsync";
import { listCrashReports } from "../api/crashReportsApi";
import type { ClientCrashReport } from "../api/types";

const PAGE_SIZE = 20;
const TYPE_OPTIONS = [{ value: "", label: "全部类型" }, { value: "main_exception", label: "主进程未捕获异常" }, { value: "main_rejection", label: "主进程未处理 Promise" }, { value: "renderer_exception", label: "页面未捕获异常" }, { value: "renderer_rejection", label: "页面未处理 Promise" }, { value: "renderer_crashed", label: "渲染进程崩溃" }, { value: "child_process_gone", label: "辅助进程退出" }, { value: "previous_run_crashed", label: "上次异常终止" }];
function typeLabel(type: string): string { return TYPE_OPTIONS.find((item) => item.value === type)?.label ?? type; }

export function CrashReportsPage() {
  const [page, setPage] = useState(1); const [type, setType] = useState(""); const [platform, setPlatform] = useState(""); const [appVersion, setAppVersion] = useState(""); const [userId, setUserId] = useState("");
  const reports = useAsync(() => listCrashReports({ page, page_size: PAGE_SIZE, type: type || undefined, platform: platform || undefined, app_version: appVersion.trim() || undefined, user_id: userId.trim() || undefined }), [page, type, platform, appVersion, userId]);
  const total = reports.data?.total ?? 0; const hasNext = page * PAGE_SIZE < total;
  const columns: TableColumn<ClientCrashReport>[] = [
    { key: "sequence", header: "序号", render: (_row, index) => (page - 1) * PAGE_SIZE + index + 1 },
    { key: "occurred_at", header: "崩溃时间", render: (row) => new Date(row.occurred_at).toLocaleString() },
    { key: "type", header: "类型", render: (row) => <Badge tone="danger">{typeLabel(row.type)}</Badge> },
    { key: "process", header: "进程" }, { key: "reason", header: "原因", render: (row) => row.reason || row.error_name || "—" },
    { key: "app_version", header: "应用版本", render: (row) => <div>{row.app_version}<div className="hx-page-sub">Electron {row.electron_version}</div></div> },
    { key: "platform", header: "平台" }, { key: "user_id", header: "用户 ID", render: (row) => <span className="hx-page-sub">{row.user_id}</span> }
  ];
  const reset = () => { setPage(1); setType(""); setPlatform(""); setAppVersion(""); setUserId(""); };
  return <div><div className="hx-page-title">崩溃日志</div><div className="hx-page-actions" style={{ flexWrap: "wrap", gap: "var(--hx-space-2)" }}><Select options={TYPE_OPTIONS} value={type} onChange={(event) => { setPage(1); setType(event.target.value); }} /><Select options={[{ value: "", label: "全部平台" }, { value: "darwin", label: "macOS" }, { value: "win32", label: "Windows" }, { value: "linux", label: "Linux" }]} value={platform} onChange={(event) => { setPage(1); setPlatform(event.target.value); }} /><Input placeholder="应用版本" value={appVersion} onChange={(event) => { setPage(1); setAppVersion(event.target.value); }} /><Input placeholder="用户 ID" value={userId} onChange={(event) => { setPage(1); setUserId(event.target.value); }} /><Button variant="secondary" disabled={!type && !platform && !appVersion && !userId} onClick={reset}>重置</Button></div><div style={{ marginTop: "var(--hx-space-3)" }}><AsyncView loading={reports.loading} error={reports.error} data={reports.data} onRetry={reports.reload} isEmpty={(data) => data.data.length === 0} emptyTitle="暂无崩溃日志" emptyDescription="桌面端发生异常并在下次登录后上报时，会显示在这里。">{(data) => <><Table columns={columns} rows={data.data} rowKey={(row) => row.id} /><div className="hx-row" style={{ gap: "var(--hx-space-2)", marginTop: "var(--hx-space-3)", alignItems: "center" }}><Button variant="ghost" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>上一页</Button><span className="hx-page-sub">第 {page} 页 · 共 {total} 条</span><Button variant="ghost" disabled={!hasNext} onClick={() => setPage((value) => value + 1)}>下一页</Button></div></>}</AsyncView></div></div>;
}
