import { useState } from "react";
import { Button, Input, Select, Table, type TableColumn } from "../../components/AntdUi";
import { AsyncView } from "../../../../components/AsyncView";
import { MonitorTablePanel } from "../../../../components/MonitorTablePanel";
import { Pagination } from "../../../../components/Pagination";
import type { ApiError } from "../../../../api/errors";
import type { MonitorSoftware } from "../../../../api/types";
import { truncateEnd } from "../monitorFormat";
import { t, useLocale } from "../../../../i18n";

interface SoftwareListProps {
  deviceName: string;
  software: MonitorSoftware[] | null;
  whitelistPaths: Set<string>;
  loading: boolean;
  error: ApiError | null;
  onRetry: () => void;
  onBack: () => void;
}

export function SoftwareList({
  deviceName,
  software,
  whitelistPaths,
  loading,
  error,
  onRetry,
  onBack,
}: SoftwareListProps) {
  useLocale();
  const renderCell = (value: string | null | undefined, fallback = "—") => {
    const text = value?.trim() ? value.trim() : fallback;
    if (text === fallback) return fallback;
    const display = truncateEnd(text, 30);
    return (
      <span className="hx-monitor-cell-text" title={text.length > 30 ? text : undefined}>
        {display}
      </span>
    );
  };

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "running" | "stopped">("");
  const filteredSoftware = (software ?? []).filter(
    (item) =>
      item.name.toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase()) &&
      (!status ||
        (status === "running" ? item.process_ids.length > 0 : item.process_ids.length === 0))
  );
  const columns: TableColumn<MonitorSoftware>[] = [
    {
      key: "sequence",
      header: t("序号"),
      render: (_item, index) => (page - 1) * pageSize + index + 1,
    },
    { key: "name", header: t("软件名称"), render: (item) => renderCell(item.name) },
    { key: "version", header: t("版本"), render: (item) => renderCell(item.version, "-") },
    { key: "publisher", header: t("发布者"), render: (item) => renderCell(item.publisher) },
    { key: "install_path", header: t("安装路径"), render: (item) => renderCell(item.install_path) },
    {
      key: "whitelist",
      header: t("本机白名单"),
      render: (item) =>
        item.install_path && whitelistPaths.has(item.install_path.toLowerCase()) ? t("是") : "—",
    },
    {
      key: "process_ids",
      header: t("进程号"),
      render: (item) => {
        const value = item.process_ids.join(", ");
        return value ? renderCell(value) : "—";
      },
    },
    { key: "source", header: t("来源"), render: (item) => renderCell(item.source) },
  ];

  return (
    <div>
      <div className="hx-monitor-software-header">
        <div className="hx-page-title">
          {deviceName} · {t("软件")}
        </div>
        <Button variant="secondary" onClick={onBack}>
          {t("返回设备列表")}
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
            placeholder={t("按软件名称查询")}
          />
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as "" | "running" | "stopped");
              setPage(1);
            }}
            options={[
              { value: "", label: t("全部状态") },
              { value: "running", label: t("启动") },
              { value: "stopped", label: t("停止") },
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
            {t("重置")}
          </Button>
        </div>
      </div>
      <MonitorTablePanel>
        <AsyncView
          loading={loading}
          error={error}
          data={software}
          onRetry={onRetry}
          emptyTitle={t("未找到软件")}
          isEmpty={() => filteredSoftware.length === 0}
          emptyDescription={t("请调整软件名称或状态查询条件。")}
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
