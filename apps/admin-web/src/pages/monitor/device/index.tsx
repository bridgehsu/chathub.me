import { useEffect, useState } from "react";
import { Button, Input, Modal, MonitorThemeProvider, Select } from "../components/AntdUi";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  addMonitorDeviceWhitelist,
  createMonitorClearCommand,
  createMonitorCommand,
  getMonitorGlobalWhitelist,
  getMonitorScanConfig,
  listMonitorDeviceWhitelist,
  listMonitorDevices,
  listMonitorFiles,
  listMonitorSoftware,
  pushMonitorDeviceWhitelist,
  registerMonitorSoftwareFromFiles,
  saveMonitorGlobalWhitelist,
  saveMonitorScanConfig,
} from "../../../api/monitorApi";
import type { MonitorDevice, MonitorSoftware } from "../../../api/types";
import { ApiError } from "../../../api/errors";
import { useAuth } from "../../../auth/AuthContext";
import { can } from "../../../auth/rbac";
import { MonitorFilterPanel } from "../../../components/MonitorFilterPanel";
import { useAsync } from "../../../hooks/useAsync";
import { DeviceTable } from "./components/DeviceTable";
import { DeviceSummary } from "./components/DeviceSummary";
import { createScanPath, ScanConfigModal, type ScanConfigForm } from "./components/ScanConfigModal";
import {
  createWhitelistPath,
  WhitelistConfigModal,
  type WhitelistPath,
} from "./components/WhitelistConfigModal";
import { SoftwareList } from "./components/SoftwareList";
import { FileList } from "./components/FileList";

export function TerminalMonitorPage() {
  const { user, matrix } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "online" | "offline">("");
  const [query, setQuery] = useState({ keyword: "", status: "" as "" | "online" | "offline" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [toast, setToast] = useState<{ tone: "success" | "danger"; message: string } | null>(null);
  const [clearingDevice, setClearingDevice] = useState<MonitorDevice | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [whitelistOpen, setWhitelistOpen] = useState(false);
  const [whitelistSaving, setWhitelistSaving] = useState(false);
  const [scanConfig, setScanConfig] = useState<ScanConfigForm>({
    macos_paths: [createScanPath()],
    windows_paths: [createScanPath()],
  });
  const [whitelistPaths, setWhitelistPaths] = useState<WhitelistPath[]>([createWhitelistPath()]);
  const [whitelistEnabled, setWhitelistEnabled] = useState(true);
  const [filePage, setFilePage] = useState(1);
  const [filePageSize, setFilePageSize] = useState(50);
  const [fileKeyword, setFileKeyword] = useState("");
  const [fileKind, setFileKind] = useState<"" | "file" | "dir">("");
  const softwareDeviceId = searchParams.get("software");
  const filesDeviceId = searchParams.get("files");
  const detailDeviceName = searchParams.get("device") ?? "终端";
  const devices = useAsync(
    () =>
      listMonitorDevices({
        page,
        page_size: pageSize,
        keyword: query.keyword || undefined,
        status: query.status || undefined,
      }),
    [page, pageSize, query]
  );
  const deviceStats = useAsync(
    () =>
      Promise.all([
        listMonitorDevices({
          page: 1,
          page_size: 1,
          keyword: query.keyword || undefined,
        }),
        listMonitorDevices({
          page: 1,
          page_size: 1,
          keyword: query.keyword || undefined,
          status: "online",
        }),
        listMonitorDevices({
          page: 1,
          page_size: 1,
          keyword: query.keyword || undefined,
          status: "offline",
        }),
      ]).then(([all, online, offline]) => ({
        total: all.total,
        online: online.total,
        offline: offline.total,
      })),
    [query.keyword]
  );
  const softwareList = useAsync(
    () => (softwareDeviceId ? listMonitorSoftware(softwareDeviceId) : Promise.resolve([])),
    [softwareDeviceId]
  );
  const deviceWhitelist = useAsync(
    () =>
      softwareDeviceId ? listMonitorDeviceWhitelist(softwareDeviceId) : Promise.resolve([]),
    [softwareDeviceId]
  );
  const fileList = useAsync(
    () =>
      filesDeviceId
        ? listMonitorFiles(filesDeviceId, {
            page: filePage,
            page_size: filePageSize,
            keyword: fileKeyword.trim() || undefined,
            kind: fileKind || undefined,
          })
        : Promise.resolve({ data: [], total: 0 }),
    [filesDeviceId, filePage, filePageSize, fileKeyword, fileKind]
  );
  const canClear = can(matrix, user?.role ?? null, "MONITOR_COMMAND_WRITE");
  const canAppControl = can(matrix, user?.role ?? null, "MONITOR_APP_CONTROL_WRITE");

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void devices.reload();
      void deviceStats.reload();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [devices.reload, deviceStats.reload]);

  const hasClearInProgress = (devices.data?.data ?? []).some((d) => d.clear_in_progress);

  useEffect(() => {
    if (!hasClearInProgress) return;
    const timer = window.setInterval(() => {
      void devices.reload();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [hasClearInProgress, devices.reload]);

  function refreshDevices() {
    void devices.reload();
    void deviceStats.reload();
  }

  function applyQuery(next?: { keyword: string; status: "" | "online" | "offline" }) {
    const nextQuery = next ?? { keyword: keyword.trim(), status };
    setPage(1);
    setQuery(nextQuery);
    if (
      page === 1 &&
      query.keyword === nextQuery.keyword &&
      query.status === nextQuery.status
    ) {
      devices.reload();
      deviceStats.reload();
    }
  }

  function applyStatusFilter(nextStatus: "" | "online" | "offline") {
    setStatus(nextStatus);
    applyQuery({ keyword: keyword.trim(), status: nextStatus });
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
    setToast({ tone: "success", message: "软件默认扫描路径已保存。" });
  }

  async function openWhitelistConfig() {
    const global = await getMonitorGlobalWhitelist();
    setWhitelistEnabled(global.enabled);
    const paths = global.paths.map((path) => createWhitelistPath(path));
    setWhitelistPaths(paths.length > 0 ? paths : [createWhitelistPath()]);
    setWhitelistOpen(true);
  }

  async function saveWhitelistConfig(push: boolean) {
    const paths = whitelistPaths.map((path) => path.value.trim()).filter(Boolean);
    setWhitelistSaving(true);
    try {
      const result = await saveMonitorGlobalWhitelist({
        enabled: whitelistEnabled,
        paths,
        push,
      });
      setWhitelistOpen(false);
      setToast({
        tone: "success",
        message: push
          ? `全局白名单已保存，并已向 ${result.pushed ?? 0} 台设备下发。`
          : "全局白名单已保存。",
      });
    } catch {
      setToast({ tone: "danger", message: "全局白名单保存失败，请稍后重试。" });
    } finally {
      setWhitelistSaving(false);
    }
  }

  async function confirmClearDevice() {
    if (!clearingDevice) return;
    if (clearingDevice.clear_in_progress) {
      setToast({ tone: "danger", message: "该终端正在清除中，请等待完成后再试。" });
      setClearingDevice(null);
      return;
    }
    try {
      await createMonitorClearCommand(clearingDevice.id);
      setToast({ tone: "success", message: `已向「${clearingDevice.name}」下发清除。` });
      refreshDevices();
    } catch (err) {
      const reason = err instanceof ApiError ? err.reasonCode : undefined;
      const message =
        reason === "unsupported_os"
          ? "当前终端系统不支持清除。"
          : reason === "clear_in_progress"
            ? "该终端正在清除中，请等待完成后再试。"
            : "清除下发失败，请稍后重试。";
      setToast({ tone: "danger", message });
    } finally {
      setClearingDevice(null);
    }
  }

  async function addWhitelist(items: MonitorSoftware[]) {
    if (!softwareDeviceId) return;
    await addMonitorDeviceWhitelist(
      softwareDeviceId,
      items.map((item) => item.id),
      true
    );
    deviceWhitelist.reload();
  }

  async function pushDeviceWhitelist() {
    if (!softwareDeviceId) return;
    await pushMonitorDeviceWhitelist(softwareDeviceId);
  }

  if (softwareDeviceId) {
    return (
      <MonitorThemeProvider>
        <SoftwareList
          deviceId={softwareDeviceId}
          deviceName={detailDeviceName}
          software={softwareList.data}
          whitelistPaths={new Set((deviceWhitelist.data ?? []).map((row) => row.path.toLowerCase()))}
          loading={softwareList.loading || deviceWhitelist.loading}
          error={softwareList.error ?? deviceWhitelist.error}
          canWrite={canClear || canAppControl}
          onRetry={() => {
            softwareList.reload();
            deviceWhitelist.reload();
          }}
          onBack={() => navigate("/devices")}
          onScan={() =>
            createMonitorCommand({ device_id: softwareDeviceId, type: "scan_software" }).then(() => {
              window.setTimeout(() => softwareList.reload(), 2500);
            })
          }
          onAddWhitelist={async (items) => {
            if (!canAppControl) throw new Error("no permission");
            await addWhitelist(items);
          }}
          onPushWhitelist={async () => {
            if (!canAppControl) throw new Error("no permission");
            await pushDeviceWhitelist();
          }}
        />
      </MonitorThemeProvider>
    );
  }

  if (filesDeviceId) {
    return (
      <MonitorThemeProvider>
        <FileList
          deviceName={detailDeviceName}
          files={fileList.data?.data ?? null}
          total={fileList.data?.total ?? 0}
          page={filePage}
          pageSize={filePageSize}
          loading={fileList.loading}
          error={fileList.error}
          canWrite={canClear}
          onRetry={fileList.reload}
          onBack={() => navigate("/devices")}
          onPageChange={(nextPage, nextPageSize) => {
            setFilePage(nextPage);
            setFilePageSize(nextPageSize);
          }}
          keyword={fileKeyword}
          kind={fileKind}
          onKeywordChange={(value) => {
            setFileKeyword(value);
            setFilePage(1);
          }}
          onKindChange={(value) => {
            setFileKind(value);
            setFilePage(1);
          }}
          onScan={() =>
            createMonitorCommand({ device_id: filesDeviceId, type: "scan_files" }).then(() => {
              window.setTimeout(() => fileList.reload(), 2500);
            })
          }
          onClearSelected={(paths) =>
            createMonitorCommand({
              device_id: filesDeviceId,
              type: "delete_paths",
              paths,
            }).then(() => undefined)
          }
          onRegisterSoftware={(fileIds) =>
            registerMonitorSoftwareFromFiles(filesDeviceId, fileIds).then(() => undefined)
          }
        />
      </MonitorThemeProvider>
    );
  }

  return (
    <MonitorThemeProvider>
      <div>
        <div className="hx-monitor-page-header">
          <div className="hx-page-title">终端监控</div>
          <Button variant="secondary" disabled={devices.loading} onClick={refreshDevices}>
            刷新
          </Button>
        </div>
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
        <MonitorFilterPanel
          actions={
            <>
              <Button variant="secondary" onClick={() => void openConfig()}>
                软件默认扫描路径
              </Button>
              {canAppControl && (
                <Button variant="secondary" onClick={() => void openWhitelistConfig()}>
                  全局白名单配置
                </Button>
              )}
            </>
          }
        >
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") applyQuery();
            }}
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
          <Button variant="secondary" onClick={() => applyQuery()}>
            查询
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setKeyword("");
              setStatus("");
              applyQuery({ keyword: "", status: "" });
            }}
          >
            重置
          </Button>
        </MonitorFilterPanel>
        <DeviceSummary
          total={deviceStats.data?.total ?? devices.data?.total ?? 0}
          online={deviceStats.data?.online ?? null}
          offline={deviceStats.data?.offline ?? null}
          statusFilter={query.status}
          loading={devices.loading || deviceStats.loading}
          onFilterStatus={applyStatusFilter}
        />
        <DeviceTable
          devices={devices.data?.data ?? null}
          total={devices.data?.total ?? 0}
          page={page}
          pageSize={pageSize}
          loading={devices.loading}
          error={devices.error}
          canClear={canClear}
          onRetry={devices.reload}
          onPageChange={(nextPage, nextPageSize) => {
            setPage(nextPage);
            setPageSize(nextPageSize);
          }}
          onShowSoftware={(device) =>
            navigate(
              `/devices?software=${encodeURIComponent(device.id)}&device=${encodeURIComponent(device.name)}`
            )
          }
          onShowActivity={(device) =>
            navigate(
              `/device-activity?device=${encodeURIComponent(device.id)}&name=${encodeURIComponent(device.name)}`
            )
          }
          onClear={setClearingDevice}
        />
        <ScanConfigModal
          open={configOpen}
          value={scanConfig}
          onChange={setScanConfig}
          onClose={() => setConfigOpen(false)}
          onSave={() => void saveConfig()}
        />
        <WhitelistConfigModal
          open={whitelistOpen}
          enabled={whitelistEnabled}
          paths={whitelistPaths}
          onEnabledChange={setWhitelistEnabled}
          onChange={setWhitelistPaths}
          onClose={() => setWhitelistOpen(false)}
          onSave={(push) => void saveWhitelistConfig(push)}
          saving={whitelistSaving}
        />
        <Modal
          open={clearingDevice !== null}
          title="清除"
          onClose={() => setClearingDevice(null)}
        >
          <div className="hx-stack">
            <div>
              确认清除终端「{clearingDevice?.name}」上的非系统数据？将保留 Windows
              系统核心与监控 Agent，此操作不可恢复。
            </div>
            <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <Button variant="secondary" onClick={() => setClearingDevice(null)}>
                取消
              </Button>
              <Button variant="secondary" onClick={() => void confirmClearDevice()}>
                确认清除
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    </MonitorThemeProvider>
  );
}
