import { useEffect, useState } from "react";
import { Alert, Badge, Button, Input, Modal, Select, StatusDot, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../../../auth/AuthContext";
import { can } from "../../../auth/rbac";
import { AsyncView } from "../../../components/AsyncView";
import { MonitorFilterPanel } from "../../../components/MonitorFilterPanel";
import { MonitorTablePanel } from "../../../components/MonitorTablePanel";
import { Pagination } from "../../../components/Pagination";
import { useAsync } from "../../../hooks/useAsync";
import {
  createMonitorCommand,
  deleteMonitorDevice,
  getMonitorScanConfig,
  listMonitorDevices,
  listMonitorSoftware,
  saveMonitorScanConfig,
} from "../../../api/monitorApi";
import type { MonitorDevice, MonitorSoftware } from "../../../api/types";

const formatDate = (value: string) => new Date(value).toLocaleString();

export function TerminalMonitorPage() {
  const { user, matrix } = useAuth();
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "online" | "offline">("");
  const [query, setQuery] = useState({ keyword: "", status: "" as "" | "online" | "offline" });
  const [page, setPage] = useState(1);
  const [softwarePage, setSoftwarePage] = useState(1);
  const [softwareKeyword, setSoftwareKeyword] = useState("");
  const [softwareStatus, setSoftwareStatus] = useState<"" | "running" | "stopped">("");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: "success" | "danger"; message: string } | null>(null);
  const [closingSoftware, setClosingSoftware] = useState<MonitorSoftware | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [scanConfig, setScanConfig] = useState({ macos_paths: "", windows_paths: "" });
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const softwareDeviceId = searchParams.get("software");
  const softwareDeviceName = searchParams.get("device") ?? "终端";
  const devices = useAsync(
    () =>
      listMonitorDevices({
        page,
        page_size: 20,
        keyword: query.keyword || undefined,
        status: query.status || undefined,
      }),
    [page, query]
  );
  const softwareList = useAsync(
    () => (softwareDeviceId ? listMonitorSoftware(softwareDeviceId) : Promise.resolve([])),
    [softwareDeviceId]
  );
  const canDelete = can(matrix, user?.role ?? null, "MONITOR_DEVICE_DELETE");
  const total = devices.data?.total ?? 0;
  const hasNext = page * 20 < total;
  const filteredSoftware = (softwareList.data ?? []).filter(
    (item) =>
      item.name.toLocaleLowerCase().includes(softwareKeyword.trim().toLocaleLowerCase()) &&
      (!softwareStatus ||
        (softwareStatus === "running"
          ? item.process_ids.length > 0
          : item.process_ids.length === 0))
  );
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function applyQuery() {
    setPage(1);
    setQuery({ keyword: keyword.trim(), status });
    if (page === 1 && query.keyword === keyword.trim() && query.status === status) devices.reload();
  }
  function resetDeviceQuery() {
    setKeyword("");
    setStatus("");
    setPage(1);
    setQuery({ keyword: "", status: "" });
  }
  async function openConfig() {
    const config = await getMonitorScanConfig();
    setScanConfig({
      macos_paths: config.macos_paths.join("\n"),
      windows_paths: config.windows_paths.join("\n"),
    });
    setConfigOpen(true);
  }
  async function saveConfig() {
    await saveMonitorScanConfig({
      macos_paths: scanConfig.macos_paths
        .split("\n")
        .map((v) => v.trim())
        .filter(Boolean),
      windows_paths: scanConfig.windows_paths
        .split("\n")
        .map((v) => v.trim())
        .filter(Boolean),
    });
    setConfigOpen(false);
    setToast({ tone: "success", message: "Agent 扫描目录配置成功。" });
  }

  async function showSoftware(device: MonitorDevice) {
    setSoftwarePage(1);
    navigate(
      `/devices?software=${encodeURIComponent(device.id)}&device=${encodeURIComponent(device.name)}`
    );
  }
  function showActivity(device: MonitorDevice) {
    navigate(`/device-activity?device=${encodeURIComponent(device.id)}`);
  }
  async function removeDevice(device: MonitorDevice) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`确认删除终端「${device.name}」？`)) return;
    try {
      await deleteMonitorDevice(device.id);
      devices.reload();
    } catch {
      setError("终端删除失败，请稍后重试。");
    }
  }
  async function closeSoftware(item: MonitorSoftware) {
    if (!softwareDeviceId || item.process_ids.length === 0) return;
    try {
      await createMonitorCommand(softwareDeviceId, `kill ${item.process_ids.join(" ")}`);
      setClosingSoftware(null);
      setToast({ tone: "success", message: `已向设备下发关闭「${item.name}」的指令。` });
    } catch {
      setClosingSoftware(null);
      setToast({ tone: "danger", message: "关闭指令下发失败，请稍后重试。" });
    }
  }

  const columns: TableColumn<MonitorDevice>[] = [
    {
      key: "sequence",
      header: "序号",
      render: (_device, index) => (page - 1) * 20 + index + 1,
    },
    {
      key: "name",
      header: "终端名称",
      render: (device) => (
        <div className="hx-monitor-device">
          <span className="hx-monitor-device__name">{device.name}</span>
          <span className="hx-monitor-device__id">{device.machine_id}</span>
        </div>
      ),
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
    {
      key: "ip_address",
      header: "IP 地址",
      render: (device) => device.ip_address ?? "—",
    },
    {
      key: "status",
      header: "设备状态",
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
      key: "network_policy",
      header: "网络策略",
      render: (device) => {
        if (device.network_policy_error)
          return (
            <span title={device.network_policy_error}>
              <Badge tone="danger">下发失败</Badge>
            </span>
          );
        if (device.network_policy_version) {
          const appliedTitle = device.network_policy_applied_at
            ? `生效于 ${formatDate(device.network_policy_applied_at)}`
            : undefined;
          return (
            <span title={appliedTitle}>
              <Badge tone="success">已生效 {device.network_policy_rule_count ?? 0} 条</Badge>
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
      render: (device) => (
        <span className="hx-row" style={{ gap: 6 }}>
          <Button variant="ghost" onClick={() => void showSoftware(device)}>
            软件
          </Button>
          <Button variant="ghost" onClick={() => showActivity(device)}>
            行为
          </Button>
          {canDelete && (
            <Button variant="ghost" onClick={() => void removeDevice(device)}>
              删除
            </Button>
          )}
        </span>
      ),
    },
  ];

  const softwareColumns: TableColumn<MonitorSoftware>[] = [
    {
      key: "sequence",
      header: "序号",
      render: (_item, index) => (softwarePage - 1) * 20 + index + 1,
    },
    { key: "name", header: "软件名称" },
    {
      key: "version",
      header: "版本",
      render: (item) => item.version ?? "-",
    },
    {
      key: "publisher",
      header: "发布者",
      render: (item) => item.publisher ?? "-",
    },
    {
      key: "install_path",
      header: "安装路径",
      render: (item) => item.install_path ?? "—",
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
    {
      key: "source",
      header: "来源",
      render: (item) => item.source ?? "—",
    },
    {
      key: "ops",
      header: "操作",
      render: (item) => (
        <Button
          variant="ghost"
          disabled={item.process_ids.length === 0}
          onClick={() => setClosingSoftware(item)}
        >
          关闭
        </Button>
      ),
    },
  ];

  if (softwareDeviceId) {
    return (
      <div>
        <div className="hx-monitor-software-header">
          <div className="hx-page-title">{softwareDeviceName} · 软件</div>
          <Button variant="secondary" onClick={() => navigate("/devices")}>
            返回设备列表
          </Button>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {toast && (
          <div
            className={`hx-monitor-toast hx-monitor-toast--${toast.tone}`}
            role="status"
            aria-live="polite"
          >
            <span className="hx-monitor-toast__icon">{toast.tone === "success" ? "✓" : "!"}</span>
            <span>{toast.message}</span>
          </div>
        )}
        <div className="hx-monitor-filter-panel">
          <div className="hx-monitor-software-toolbar">
            <Input
              value={softwareKeyword}
              onChange={(event) => {
                setSoftwareKeyword(event.target.value);
                setSoftwarePage(1);
              }}
              placeholder="按软件名称查询"
            />
            <Select
              value={softwareStatus}
              onChange={(event) => {
                setSoftwareStatus(event.target.value as "" | "running" | "stopped");
                setSoftwarePage(1);
              }}
              options={[
                { value: "", label: "全部状态" },
                { value: "running", label: "启动" },
                { value: "stopped", label: "停止" },
              ]}
            />
            <Button
              variant="secondary"
              disabled={!softwareKeyword && !softwareStatus}
              onClick={() => {
                setSoftwareKeyword("");
                setSoftwareStatus("");
                setSoftwarePage(1);
              }}
            >
              重置
            </Button>
          </div>
        </div>
        <MonitorTablePanel>
          <AsyncView
            loading={softwareList.loading}
            error={softwareList.error}
            data={softwareList.data}
            onRetry={softwareList.reload}
            isEmpty={() => filteredSoftware.length === 0}
            emptyTitle="未找到软件"
            emptyDescription="请调整软件名称查询条件。"
          >
            {() => (
              <>
                <Table
                  columns={softwareColumns}
                  rows={filteredSoftware.slice((softwarePage - 1) * 20, softwarePage * 20)}
                  rowKey={(row) => row.id}
                />
                <Pagination
                  currentPage={softwarePage}
                  totalLabel={filteredSoftware.length}
                  hasPrevious={softwarePage > 1}
                  hasNext={softwarePage * 20 < filteredSoftware.length}
                  onPrevious={() => setSoftwarePage((value) => value - 1)}
                  onNext={() => setSoftwarePage((value) => value + 1)}
                />
              </>
            )}
          </AsyncView>
        </MonitorTablePanel>
        <Modal
          open={closingSoftware !== null}
          title="确认关闭软件"
          onClose={() => setClosingSoftware(null)}
        >
          <div className="hx-stack">
            <div>
              确认结束「{closingSoftware?.name}」上报的全部{" "}
              {closingSoftware?.process_ids.length ?? 0} 个进程吗？
            </div>
            <div className="hx-page-sub">关闭后可能导致该软件正在执行的任务中断。</div>
            <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <Button variant="secondary" onClick={() => setClosingSoftware(null)}>
                取消
              </Button>
              <Button onClick={() => closingSoftware && void closeSoftware(closingSoftware)}>
                确认关闭
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div>
      <div className="hx-page-title">终端监控</div>
      {error && <Alert tone="danger">{error}</Alert>}
      <MonitorFilterPanel
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate("/network-policies")}>
              网络策略
            </Button>
            <Button variant="secondary" onClick={() => void openConfig()}>
              + 配置
            </Button>
          </>
        }
      >
        <Input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="按设备名称查询"
        />
        <Select
          value={status}
          onChange={(event) => setStatus(event.target.value as "" | "online" | "offline")}
          options={[
            { value: "", label: "全部状态" },
            { value: "online", label: "在线" },
            { value: "offline", label: "离线" },
          ]}
        />
        <Button variant="secondary" onClick={applyQuery}>
          查询
        </Button>
        <Button variant="secondary" disabled={!keyword && !status} onClick={resetDeviceQuery}>
          重置
        </Button>
      </MonitorFilterPanel>
      <MonitorTablePanel>
        <AsyncView
          loading={devices.loading}
          error={devices.error}
          data={devices.data}
          onRetry={devices.reload}
          isEmpty={(data) => data.data.length === 0}
          emptyTitle="未找到终端"
          emptyDescription="请调整设备名称或状态查询条件。"
        >
          {(data) => (
            <>
              <Table columns={columns} rows={data.data} rowKey={(row) => row.id} />
              <Pagination
                currentPage={page}
                totalLabel={total}
                hasPrevious={page > 1}
                hasNext={hasNext}
                onPrevious={() => setPage((value) => Math.max(1, value - 1))}
                onNext={() => setPage((value) => value + 1)}
              />
            </>
          )}
        </AsyncView>
      </MonitorTablePanel>
      <Modal open={configOpen} title="Agent 扫描目录配置" onClose={() => setConfigOpen(false)}>
        <div className="hx-stack">
          <Input
            label="macOS 扫描目录（每行一个）"
            value={scanConfig.macos_paths}
            onChange={(event) => setScanConfig((v) => ({ ...v, macos_paths: event.target.value }))}
          />
          <Input
            label="Windows 扫描目录（每行一个）"
            value={scanConfig.windows_paths}
            onChange={(event) =>
              setScanConfig((v) => ({ ...v, windows_paths: event.target.value }))
            }
          />
          <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
            <Button variant="secondary" onClick={() => setConfigOpen(false)}>
              取消
            </Button>
            <Button onClick={() => void saveConfig()}>保存</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
