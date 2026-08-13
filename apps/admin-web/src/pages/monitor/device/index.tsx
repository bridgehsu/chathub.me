import { useEffect, useState } from "react";
import { Alert, Button, Input, Modal, MonitorThemeProvider, Select } from "../components/AntdUi";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  createMonitorCommand,
  deleteMonitorDevice,
  getMonitorScanConfig,
  listMonitorDevices,
  listMonitorSoftware,
  saveMonitorScanConfig,
} from "../../../api/monitorApi";
import type { MonitorDevice, MonitorSoftware } from "../../../api/types";
import { useAuth } from "../../../auth/AuthContext";
import { can } from "../../../auth/rbac";
import { MonitorFilterPanel } from "../../../components/MonitorFilterPanel";
import { useAsync } from "../../../hooks/useAsync";
import { DeviceTable } from "./components/DeviceTable";
import { createScanPath, ScanConfigModal, type ScanConfigForm } from "./components/ScanConfigModal";
import { CloseSoftwareModal, SoftwareList } from "./components/SoftwareList";

export function TerminalMonitorPage() {
  const { user, matrix } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "online" | "offline">("");
  const [query, setQuery] = useState({ keyword: "", status: "" as "" | "online" | "offline" });
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: "success" | "danger"; message: string } | null>(null);
  const [closingSoftware, setClosingSoftware] = useState<MonitorSoftware | null>(null);
  const [deletingDevice, setDeletingDevice] = useState<MonitorDevice | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [scanConfig, setScanConfig] = useState<ScanConfigForm>({
    macos_paths: [createScanPath()],
    windows_paths: [createScanPath()],
  });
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

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function applyQuery() {
    const nextQuery = { keyword: keyword.trim(), status };
    setPage(1);
    setQuery(nextQuery);
    if (page === 1 && query.keyword === nextQuery.keyword && query.status === nextQuery.status)
      devices.reload();
  }

  async function openConfig() {
    const config = await getMonitorScanConfig();
    setScanConfig({
      macos_paths:
        config.macos_paths.length > 0 ? config.macos_paths.map(createScanPath) : [createScanPath()],
      windows_paths:
        config.windows_paths.length > 0
          ? config.windows_paths.map(createScanPath)
          : [createScanPath()],
    });
    setConfigOpen(true);
  }

  async function saveConfig() {
    await saveMonitorScanConfig({
      macos_paths: scanConfig.macos_paths.map((path) => path.value.trim()).filter(Boolean),
      windows_paths: scanConfig.windows_paths.map((path) => path.value.trim()).filter(Boolean),
    });
    setConfigOpen(false);
    setToast({ tone: "success", message: "Agent 扫描目录配置成功。" });
  }

  function removeDevice(device: MonitorDevice) {
    setDeletingDevice(device);
  }

  async function confirmRemoveDevice() {
    if (!deletingDevice) return;
    try {
      await deleteMonitorDevice(deletingDevice.id);
      devices.reload();
    } catch {
      setError("终端删除失败，请稍后重试。");
    } finally {
      setDeletingDevice(null);
    }
  }

  async function closeSoftware() {
    if (!softwareDeviceId || !closingSoftware) return;
    try {
      await createMonitorCommand(softwareDeviceId, `kill ${closingSoftware.process_ids.join(" ")}`);
      setToast({ tone: "success", message: `已向设备下发关闭「${closingSoftware.name}」的指令。` });
    } catch {
      setToast({ tone: "danger", message: "关闭指令下发失败，请稍后重试。" });
    } finally {
      setClosingSoftware(null);
    }
  }

  if (softwareDeviceId) {
    return (
      <MonitorThemeProvider>
        <SoftwareList
          deviceName={softwareDeviceName}
          software={softwareList.data}
          loading={softwareList.loading}
          error={softwareList.error}
          onRetry={softwareList.reload}
          onBack={() => navigate("/devices")}
          onCloseSoftware={setClosingSoftware}
        />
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
        <CloseSoftwareModal
          software={closingSoftware}
          onClose={() => setClosingSoftware(null)}
          onConfirm={() => void closeSoftware()}
        />
      </MonitorThemeProvider>
    );
  }

  return (
    <MonitorThemeProvider>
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
                + 扫盘配置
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
          <Button
            variant="secondary"
            onClick={() => {
              setKeyword("");
              setStatus("");
              setPage(1);
              setQuery({ keyword: "", status: "" });
            }}
          >
            重置
          </Button>
        </MonitorFilterPanel>
        <DeviceTable
          devices={devices.data?.data ?? null}
          total={devices.data?.total ?? 0}
          page={page}
          loading={devices.loading}
          error={devices.error}
          canDelete={canDelete}
          onRetry={devices.reload}
          onPreviousPage={() => setPage((value) => Math.max(1, value - 1))}
          onNextPage={() => setPage((value) => value + 1)}
          onShowSoftware={(device) =>
            navigate(
              `/devices?software=${encodeURIComponent(device.id)}&device=${encodeURIComponent(device.name)}`
            )
          }
          onShowActivity={(device) =>
            navigate(`/device-activity?device=${encodeURIComponent(device.id)}`)
          }
          onRemove={removeDevice}
        />
        <ScanConfigModal
          open={configOpen}
          value={scanConfig}
          onChange={setScanConfig}
          onClose={() => setConfigOpen(false)}
          onSave={() => void saveConfig()}
        />
        <Modal
          open={deletingDevice !== null}
          title="删除终端"
          onClose={() => setDeletingDevice(null)}
        >
          <div className="hx-stack">
            <div>确认删除终端「{deletingDevice?.name}」？删除后无法恢复。</div>
            <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <Button variant="secondary" onClick={() => setDeletingDevice(null)}>
                取消
              </Button>
              <Button variant="secondary" onClick={() => void confirmRemoveDevice()}>
                删除
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    </MonitorThemeProvider>
  );
}
