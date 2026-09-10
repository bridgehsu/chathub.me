import { useState } from "react";
import { Alert, Button, Input, Select, Table, type TableColumn } from "../../components/AntdUi";
import { AsyncView } from "../../../../components/AsyncView";
import { MonitorTablePanel } from "../../../../components/MonitorTablePanel";
import { Pagination } from "../../../../components/Pagination";
import type { ApiError } from "../../../../api/errors";
import type { MonitorFile } from "../../../../api/types";
import { t, useLocale } from "../../../../i18n";

interface FileListProps {
  deviceName: string;
  files: MonitorFile[] | null;
  total: number;
  page: number;
  pageSize: number;
  loading: boolean;
  error: ApiError | null;
  canWrite: boolean;
  onRetry: () => void;
  onBack: () => void;
  onPageChange: (page: number, pageSize: number) => void;
  onKeywordChange: (keyword: string) => void;
  onKindChange: (kind: "" | "file" | "dir") => void;
  keyword: string;
  kind: "" | "file" | "dir";
  onScan: () => Promise<void>;
  onClearSelected: (paths: string[]) => Promise<void>;
  onRegisterSoftware: (fileIds: string[]) => Promise<void>;
}

const formatSize = (size: number) => {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

export function FileList({
  deviceName,
  files,
  total,
  page,
  pageSize,
  loading,
  error,
  canWrite,
  onRetry,
  onBack,
  onPageChange,
  onKeywordChange,
  onKindChange,
  keyword,
  kind,
  onScan,
  onClearSelected,
  onRegisterSoftware,
}: FileListProps) {
  useLocale();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const rows = files ?? [];
  const selectedRows = rows.filter((row) => selected[row.id]);
  const columns: TableColumn<MonitorFile>[] = [
    {
      key: "select",
      header: t("选"),
      width: 48,
      render: (item) => (
        <input
          type="checkbox"
          checked={Boolean(selected[item.id])}
          onChange={(event) =>
            setSelected((prev) => ({ ...prev, [item.id]: event.target.checked }))
          }
        />
      ),
    },
    {
      key: "sequence",
      header: t("序号"),
      render: (_item, index) => (page - 1) * pageSize + index + 1,
    },
    { key: "name", header: t("名称") },
    {
      key: "kind",
      header: t("类型"),
      render: (item) => (item.kind === "dir" ? t("文件夹") : t("文件")),
    },
    {
      key: "size",
      header: t("大小"),
      render: (item) => (item.kind === "dir" ? "—" : formatSize(item.size)),
    },
    {
      key: "modified_at",
      header: t("修改时间"),
      render: (item) => (item.modified_at ? new Date(item.modified_at).toLocaleString() : "—"),
    },
    {
      key: "path",
      header: t("路径"),
      render: (item) => (
        <span className="hx-app-control-description" title={item.path}>
          {item.path.length > 48 ? `${item.path.slice(0, 48)}…` : item.path}
        </span>
      ),
    },
  ];

  return (
    <div>
      <div className="hx-monitor-software-header">
        <div className="hx-page-title">
          {deviceName} · {t("文件列表")}
        </div>
        <div className="hx-row" style={{ gap: 8 }}>
          {canWrite && (
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setMessage(null);
                  void onScan()
                    .then(() => setMessage(t("已下发文件扫描，稍后刷新列表。")))
                    .catch(() => setMessage(t("文件扫描下发失败。")))
                    .finally(() => setBusy(false));
                }}
              >
                {t("扫描文件")}
              </Button>
              <Button
                variant="secondary"
                disabled={busy || selectedRows.length === 0}
                onClick={() => {
                  const ids = selectedRows
                    .filter((row) => row.kind === "file" && /\.(exe|msi)$/i.test(row.name))
                    .map((row) => row.id);
                  if (ids.length === 0) {
                    setMessage(t("请勾选 .exe / .msi 文件后再登记为软件。"));
                    return;
                  }
                  setBusy(true);
                  setMessage(null);
                  void onRegisterSoftware(ids)
                    .then(() => {
                      setSelected({});
                      setMessage(t("已登记 {count} 个安装包到软件表。", { count: ids.length }));
                    })
                    .catch(() => setMessage(t("登记软件失败。")))
                    .finally(() => setBusy(false));
                }}
              >
                {t("登记为软件")}
              </Button>
              <Button
                variant="danger"
                disabled={busy || selectedRows.length === 0}
                onClick={() => {
                  const paths = selectedRows.map((row) => row.path);
                  setBusy(true);
                  setMessage(null);
                  void onClearSelected(paths)
                    .then(() => {
                      setSelected({});
                      setMessage(t("已下发清除 {count} 个路径。", { count: paths.length }));
                      onRetry();
                    })
                    .catch(() => setMessage(t("清除下发失败。")))
                    .finally(() => setBusy(false));
                }}
              >
                {t("清除")}
              </Button>
            </>
          )}
          <Button variant="secondary" onClick={onBack}>
            {t("返回设备列表")}
          </Button>
        </div>
      </div>
      {message && <Alert tone="info">{message}</Alert>}
      <div className="hx-monitor-filter-panel">
        <div className="hx-monitor-software-toolbar">
          <Input
            value={keyword}
            onChange={(event) => onKeywordChange(event.target.value)}
            placeholder={t("按名称或路径查询")}
          />
          <Select
            value={kind}
            onChange={(event) => onKindChange(event.target.value as "" | "file" | "dir")}
            options={[
              { value: "", label: t("全部类型") },
              { value: "file", label: t("文件") },
              { value: "dir", label: t("文件夹") },
            ]}
          />
          <Button variant="secondary" onClick={onRetry}>
            {t("查询")}
          </Button>
        </div>
      </div>
      <MonitorTablePanel>
        <AsyncView
          loading={loading}
          error={error}
          data={files}
          onRetry={onRetry}
          emptyTitle={t("暂无文件列表")}
          isEmpty={() => rows.length === 0}
          emptyDescription={t(
            "首次启动后 Agent 会自动扫描 C:\\Users（深度 3），也可点击「扫描文件」。"
          )}
        >
          {() => (
            <>
              <Table columns={columns} rows={rows} rowKey={(row) => row.id} />
              <Pagination current={page} total={total} pageSize={pageSize} onChange={onPageChange} />
            </>
          )}
        </AsyncView>
      </MonitorTablePanel>
    </div>
  );
}
