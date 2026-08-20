import { Badge, StatusDot, Table, type TableColumn } from "../../components/AntdUi";
import { AsyncView } from "../../../../components/AsyncView";
import { MonitorTablePanel } from "../../../../components/MonitorTablePanel";
import { Pagination } from "../../../../components/Pagination";
import type { ApiError } from "../../../../api/errors";
import type { MonitorDevice } from "../../../../api/types";

interface DeviceTableProps {
  devices: MonitorDevice[] | null;
  total: number;
  page: number;
  pageSize: number;
  loading: boolean;
  error: ApiError | null;
  canDelete: boolean;
  canClear: boolean;
  onRetry: () => void;
  onPageChange: (page: number, pageSize: number) => void;
  onShowSoftware: (device: MonitorDevice) => void;
  onShowFiles: (device: MonitorDevice) => void;
  onShowActivity: (device: MonitorDevice) => void;
  onClear: (device: MonitorDevice) => void;
  onRemove: (device: MonitorDevice) => void;
}

const formatDate = (value: string) => new Date(value).toLocaleString();

export function DeviceTable({
  devices,
  total,
  page,
  pageSize,
  loading,
  error,
  canDelete,
  canClear,
  onRetry,
  onPageChange,
  onShowSoftware,
  onShowFiles,
  onShowActivity,
  onClear,
  onRemove,
}: DeviceTableProps) {
  const columns: TableColumn<MonitorDevice>[] = [
    {
      key: "sequence",
      header: "序号",
      fixed: "left",
      width: 72,
      render: (_device, index) => (page - 1) * pageSize + index + 1,
    },
    {
      key: "name",
      header: "名称",
      fixed: "left",
      width: 160,
      render: (device) => device.name,
    },
    {
      key: "machine_id",
      header: "机器 ID",
      render: (device) => device.machine_id || "—",
    },
    {
      key: "os",
      header: "系统",
      render: (device) => (
        <div>
          {device.os ?? "—"}
          <div className="hx-monitor-muted">{device.version ?? "未知版本"}</div>
        </div>
      ),
    },
    { key: "ip_address", header: "IP 地址", render: (device) => device.ip_address ?? "—" },
    {
      key: "status",
      header: "状态",
      render: (device) => (
        <span className="hx-monitor-status">
          <StatusDot status={device.status} />
          <Badge tone={device.status === "online" ? "success" : "neutral"}>
            {device.status === "online" ? "在线" : "离线"}
          </Badge>
        </span>
      ),
    },
    {
      key: "app_control",
      header: "应用拦截",
      render: (device) => {
        if (device.app_control_error)
          return (
            <span title={device.app_control_error}>
              <Badge tone="danger">下发失败</Badge>
            </span>
          );
        if (device.app_control_version) {
          const engineLabel =
            device.app_control_engine === "ntfs"
              ? "路径拦截已生效"
              : device.app_control_engine === "applocker"
                ? "AppLocker 已生效"
                : "已生效";
          const title = [
            device.app_control_engine === "ntfs" ? "NTFS 拒绝执行已生效" : undefined,
            device.app_control_applied_at ? `生效于 ${formatDate(device.app_control_applied_at)}` : undefined,
          ]
            .filter(Boolean)
            .join("；");
          return (
            <span title={title || undefined}>
              <Badge tone="success">
                {engineLabel} {device.app_control_rule_count ?? 0} 条
              </Badge>
            </span>
          );
        }
        return <span className="hx-monitor-muted">未上报</span>;
      },
    },
    {
      key: "last_seen_at",
      header: "最后在线",
      render: (device) => formatDate(device.last_seen_at),
    },
    {
      key: "ops",
      header: "操作",
      fixed: "right",
      width: 280,
      render: (device) => (
        <span className="hx-row" style={{ justifyContent: "center", gap: 12 }}>
          <button type="button" className="hx-monitor-op" onClick={() => onShowSoftware(device)}>
            软件
          </button>
          <button type="button" className="hx-monitor-op" onClick={() => onShowFiles(device)}>
            文件
          </button>
          <button type="button" className="hx-monitor-op" onClick={() => onShowActivity(device)}>
            行为
          </button>
          {canClear && (
            <button type="button" className="hx-monitor-op" onClick={() => onClear(device)}>
              清除
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="hx-monitor-op hx-monitor-op--danger"
              onClick={() => onRemove(device)}
            >
              删除
            </button>
          )}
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
        emptyTitle="未找到终端"
        emptyDescription="请调整设备名称或状态查询条件。"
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
