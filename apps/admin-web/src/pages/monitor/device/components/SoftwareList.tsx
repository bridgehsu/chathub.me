import { useState } from "react";
import { Alert, Button, Input, Select, Table, type TableColumn } from "../../components/AntdUi";
import { AsyncView } from "../../../../components/AsyncView";
import { MonitorTablePanel } from "../../../../components/MonitorTablePanel";
import { Pagination } from "../../../../components/Pagination";
import type { ApiError } from "../../../../api/errors";
import type { MonitorSoftware } from "../../../../api/types";

interface SoftwareListProps {
  deviceId: string;
  deviceName: string;
  software: MonitorSoftware[] | null;
  whitelistPaths: Set<string>;
  loading: boolean;
  error: ApiError | null;
  canWrite: boolean;
  onRetry: () => void;
  onBack: () => void;
  onScan: () => Promise<void>;
  onAddWhitelist: (items: MonitorSoftware[]) => Promise<void>;
  onPushWhitelist: () => Promise<void>;
}

export function SoftwareList({
  deviceId: _deviceId,
  deviceName,
  software,
  whitelistPaths,
  loading,
  error,
  canWrite,
  onRetry,
  onBack,
  onScan,
  onAddWhitelist,
  onPushWhitelist,
}: SoftwareListProps) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "running" | "stopped">("");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const filteredSoftware = (software ?? []).filter(
    (item) =>
      item.name.toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase()) &&
      (!status ||
        (status === "running" ? item.process_ids.length > 0 : item.process_ids.length === 0))
  );
  const selectedItems = filteredSoftware.filter((item) => selected[item.id]);
  const columns: TableColumn<MonitorSoftware>[] = [
    {
      key: "select",
      header: "选",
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
    { key: "sequence", header: "序号", render: (_item, index) => (page - 1) * pageSize + index + 1 },
    { key: "name", header: "软件名称" },
    { key: "version", header: "版本", render: (item) => item.version ?? "-" },
    { key: "publisher", header: "发布者", render: (item) => item.publisher ?? "-" },
    { key: "install_path", header: "安装路径", render: (item) => item.install_path ?? "—" },
    {
      key: "whitelist",
      header: "本机白名单",
      render: (item) =>
        item.install_path && whitelistPaths.has(item.install_path.toLowerCase()) ? "是" : "—",
    },
    {
      key: "process_ids",
      header: "进程号",
      render: (item) => {
        const value = item.process_ids.join(", ");
        return value ? (
          <span className="hx-monitor-processes" title={value}>
            {value.length > 30 ? `${value.slice(0, 30)}…` : value}
          </span>
        ) : (
          "—"
        );
      },
    },
    { key: "source", header: "来源", render: (item) => item.source ?? "—" },
  ];

  return (
    <div>
      <div className="hx-monitor-software-header">
        <div className="hx-page-title">{deviceName} · 软件</div>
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
                    .then(() => setMessage("已下发软件扫描，稍后刷新列表。"))
                    .catch(() => setMessage("软件扫描下发失败。"))
                    .finally(() => setBusy(false));
                }}
              >
                扫描软件
              </Button>
              <Button
                variant="secondary"
                disabled={busy || selectedItems.length === 0}
                onClick={() => {
                  const eligible = selectedItems.filter((item) => item.install_path?.trim());
                  if (eligible.length === 0) {
                    setMessage("请勾选带安装路径的软件后再加入白名单。");
                    return;
                  }
                  setBusy(true);
                  setMessage(null);
                  void onAddWhitelist(eligible)
                    .then(() => {
                      setSelected({});
                      setMessage(
                        `已将 ${eligible.length} 项加入本机白名单并下发到当前设备。`
                      );
                    })
                    .catch(() => setMessage("加入白名单失败。"))
                    .finally(() => setBusy(false));
                }}
              >
                加入白名单并下发
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setMessage(null);
                  void onPushWhitelist()
                    .then(() => setMessage("已向当前设备下发白名单（全局 ∪ 本机）。"))
                    .catch(() => setMessage("白名单下发失败。"))
                    .finally(() => setBusy(false));
                }}
              >
                下发
              </Button>
            </>
          )}
          <Button variant="secondary" onClick={onBack}>
            返回设备列表
          </Button>
        </div>
      </div>
      {message && <Alert tone="info">{message}</Alert>}
      <div className="hx-monitor-filter-panel">
        <div className="hx-monitor-software-toolbar">
          <Input
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
            placeholder="按软件名称查询"
          />
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as "" | "running" | "stopped");
              setPage(1);
            }}
            options={[
              { value: "", label: "全部状态" },
              { value: "running", label: "启动" },
              { value: "stopped", label: "停止" },
            ]}
          />
          <Button
            variant="secondary"
            disabled={!keyword && !status}
            onClick={() => {
              setKeyword("");
              setStatus("");
              setPage(1);
            }}
          >
            重置
          </Button>
        </div>
      </div>
      <MonitorTablePanel>
        <AsyncView
          loading={loading}
          error={error}
          data={software}
          onRetry={onRetry}
          emptyTitle="未找到软件"
          isEmpty={() => filteredSoftware.length === 0}
          emptyDescription="请调整软件名称查询条件，或点击「扫描软件」。"
        >
          {() => (
            <>
              <Table
                columns={columns}
                rows={filteredSoftware.slice((page - 1) * pageSize, page * pageSize)}
                rowKey={(row) => row.id}
              />
              <Pagination
                current={page}
                total={filteredSoftware.length}
                pageSize={pageSize}
                onChange={(nextPage, nextPageSize) => {
                  setPage(nextPage);
                  setPageSize(nextPageSize);
                }}
              />
            </>
          )}
        </AsyncView>
      </MonitorTablePanel>
    </div>
  );
}
