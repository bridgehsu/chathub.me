import { useState } from "react";
import { Button, Input, Modal, Select, Table, type TableColumn } from "../../components/AntdUi";
import { AsyncView } from "../../../../components/AsyncView";
import { MonitorTablePanel } from "../../../../components/MonitorTablePanel";
import { Pagination } from "../../../../components/Pagination";
import type { ApiError } from "../../../../api/errors";
import type { MonitorSoftware } from "../../../../api/types";

interface SoftwareListProps {
  deviceName: string;
  software: MonitorSoftware[] | null;
  loading: boolean;
  error: ApiError | null;
  onRetry: () => void;
  onBack: () => void;
  onCloseSoftware: (software: MonitorSoftware) => void;
}

export function SoftwareList({
  deviceName,
  software,
  loading,
  error,
  onRetry,
  onBack,
  onCloseSoftware,
}: SoftwareListProps) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "running" | "stopped">("");
  const filteredSoftware = (software ?? []).filter(
    (item) =>
      item.name.toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase()) &&
      (!status ||
        (status === "running" ? item.process_ids.length > 0 : item.process_ids.length === 0))
  );
  const columns: TableColumn<MonitorSoftware>[] = [
    { key: "sequence", header: "序号", render: (_item, index) => (page - 1) * 20 + index + 1 },
    { key: "name", header: "软件名称" },
    { key: "version", header: "版本", render: (item) => item.version ?? "-" },
    { key: "publisher", header: "发布者", render: (item) => item.publisher ?? "-" },
    { key: "install_path", header: "安装路径", render: (item) => item.install_path ?? "—" },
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
    {
      key: "ops",
      header: "操作",
      render: (item) => (
        <Button
          variant="ghost"
          disabled={item.process_ids.length === 0}
          onClick={() => onCloseSoftware(item)}
        >
          关闭
        </Button>
      ),
    },
  ];

  return (
    <div>
      <div className="hx-monitor-software-header">
        <div className="hx-page-title">{deviceName} · 软件</div>
        <Button variant="secondary" onClick={onBack}>
          返回设备列表
        </Button>
      </div>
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
          emptyDescription="请调整软件名称查询条件。"
        >
          {() => (
            <>
              <Table
                columns={columns}
                rows={filteredSoftware.slice((page - 1) * 20, page * 20)}
                rowKey={(row) => row.id}
              />
              <Pagination
                currentPage={page}
                totalLabel={filteredSoftware.length}
                hasPrevious={page > 1}
                hasNext={page * 20 < filteredSoftware.length}
                onPrevious={() => setPage((value) => value - 1)}
                onNext={() => setPage((value) => value + 1)}
              />
            </>
          )}
        </AsyncView>
      </MonitorTablePanel>
    </div>
  );
}

interface CloseSoftwareModalProps {
  software: MonitorSoftware | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function CloseSoftwareModal({ software, onClose, onConfirm }: CloseSoftwareModalProps) {
  return (
    <Modal open={software !== null} title="确认关闭软件" onClose={onClose}>
      <div className="hx-stack">
        <div>
          确认结束「{software?.name}」上报的全部 {software?.process_ids.length ?? 0} 个进程吗？
        </div>
        <div className="hx-page-sub">关闭后可能导致该软件正在执行的任务中断。</div>
        <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button onClick={onConfirm}>确认关闭</Button>
        </div>
      </div>
    </Modal>
  );
}
