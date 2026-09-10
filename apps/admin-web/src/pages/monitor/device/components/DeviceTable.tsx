import { Badge, StatusDot, Table, type TableColumn } from "../../components/AntdUi";
import { AsyncView } from "../../../../components/AsyncView";
import { MonitorTablePanel } from "../../../../components/MonitorTablePanel";
import { Pagination } from "../../../../components/Pagination";
import type { ApiError } from "../../../../api/errors";
import type { MonitorDevice } from "../../../../api/types";
import {
  formatMonitorDateTime,
  formatMonitorRelativeTime,
  truncateMiddle,
} from "../monitorFormat";
import { t, useLocale } from "../../../../i18n";

interface DeviceTableProps {
  devices: MonitorDevice[] | null;
  total: number;
  page: number;
  pageSize: number;
  loading: boolean;
  error: ApiError | null;
  canClear: boolean;
  onRetry: () => void;
  onPageChange: (page: number, pageSize: number) => void;
  onShowSoftware: (device: MonitorDevice) => void;
  onShowActivity: (device: MonitorDevice) => void;
  onClear: (device: MonitorDevice) => void;
}

const formatDate = formatMonitorDateTime;

export function DeviceTable({
  devices,
  total,
  page,
  pageSize,
  loading,
  error,
  canClear,
  onRetry,
  onPageChange,
  onShowSoftware,
  onShowActivity,
  onClear,
}: DeviceTableProps) {
  useLocale();
  const columns: TableColumn<MonitorDevice>[] = [
    {
      key: "sequence",
      header: t("序号"),
      fixed: "left",
      width: 72,
      render: (_device, index) => (page - 1) * pageSize + index + 1,
    },
    {
      key: "desktop_account",
      header: t("账号"),
      fixed: "left",
      width: 120,
      render: (device) => {
        const account =
          device.last_desktop_username?.trim() || device.last_desktop_user_id?.trim() || null;
        if (!account) return <span className="hx-monitor-muted">—</span>;
        const title = [
          device.last_desktop_nickname
            ? t("名称：{name}", { name: device.last_desktop_nickname })
            : undefined,
          device.desktop_logged_out_at
            ? t("退出于 {time}", { time: formatDate(device.desktop_logged_out_at) })
            : undefined,
        ]
          .filter(Boolean)
          .join("；");
        return (
          <span className="hx-monitor-device__account" title={title || undefined}>
            {account}
          </span>
        );
      },
    },
    {
      key: "machine_id",
      header: t("机器 ID"),
      render: (device) => {
        const id = device.machine_id || "—";
        if (id === "—") return id;
        return (
          <span className="hx-monitor-device__id" title={id}>
            {truncateMiddle(id, 22)}
          </span>
        );
      },
    },
    {
      key: "os",
      header: t("系统"),
      render: (device) => (
        <div>
          {device.os ?? "—"}
          <div className="hx-monitor-muted">{device.version ?? t("未知版本")}</div>
        </div>
      ),
    },
    { key: "ip_address", header: t("IP 地址"), render: (device) => device.ip_address ?? "—" },
    {
      key: "status",
      header: t("状态"),
      render: (device) => (
        <span className="hx-monitor-status">
          <StatusDot status={device.status} />
          <Badge tone={device.status === "online" ? "success" : "neutral"}>
            {device.status === "online" ? t("在线") : t("离线")}
          </Badge>
        </span>
      ),
    },
    {
      key: "last_seen_at",
      header: t("最后在线"),
      render: (device) => (
        <span title={formatDate(device.last_seen_at)}>
          {formatMonitorRelativeTime(device.last_seen_at)}
        </span>
      ),
    },
    {
      key: "ops",
      header: t("操作"),
      fixed: "right",
      width: 200,
      render: (device) => (
        <span className="hx-row" style={{ justifyContent: "center", gap: 12 }}>
          <button type="button" className="hx-monitor-op" onClick={() => onShowSoftware(device)}>
            {t("软件")}
          </button>
          <button type="button" className="hx-monitor-op" onClick={() => onShowActivity(device)}>
            {t("行为")}
          </button>
          {canClear &&
            (device.clear_in_progress ? (
              <span
                className="hx-monitor-muted"
                title={
                  device.clear_status === "pending"
                    ? t("清除任务等待 Agent 执行")
                    : t("清除任务执行中")
                }
              >
                {t("清除中")}
              </span>
            ) : (
              <button type="button" className="hx-monitor-op" onClick={() => onClear(device)}>
                {t("清除")}
              </button>
            ))}
        </span>
      ),
    },
  ];

  return (
    <MonitorTablePanel>
      <AsyncView
        loading={loading}
        error={error}
        data={devices}
        onRetry={onRetry}
        isEmpty={(data) => data.length === 0}
        emptyTitle={t("未找到终端")}
        emptyDescription={t("请调整设备名称或状态查询条件。")}
      >
        {(data) => (
          <>
            <Table columns={columns} rows={data} rowKey={(row) => row.id} scrollX />
            <Pagination
              current={page}
              total={total}
              pageSize={pageSize}
              onChange={onPageChange}
            />
          </>
        )}
      </AsyncView>
    </MonitorTablePanel>
  );
}
