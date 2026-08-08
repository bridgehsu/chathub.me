import { Button, Badge } from "@hx/ui";
import type { Role } from "../../api/types";
import { isDevOpen, isFptOpen } from "../../config/desktopUiConfig";
import type { FingerprintRuntimeStatus, WaStatus } from "./types";
import { STATE_LABEL, STATE_TONE, WEBRTC_LABEL, formatAppliedAt } from "./helpers";

export interface WaTopBarProps {
  status: WaStatus;
  role: Role;
  probeLoading: boolean;
  probeReady: boolean;
  showDiag: boolean;
  waReady: boolean;
  /** 正在上传云端快照并准备展示协议号 */
  protocolSyncing?: boolean;
  exportBusy?: boolean;
  onViewProtocol: () => void;
  /** 导出当前会话环境包（指纹 + Partition）到本机 */
  onExportBundle: () => void;
  onReload: () => void;
  onProbe: () => void;
  onToggleDiag: () => void;
  onOpenDevTools: () => void;
  onClearSession: () => void;
}

export const WaTopBar = ({
  status,
  role,
  probeLoading,
  probeReady,
  showDiag,
  waReady,
  protocolSyncing = false,
  exportBusy = false,
  onViewProtocol,
  onExportBundle,
  onReload,
  onProbe,
  onToggleDiag,
  onOpenDevTools,
  onClearSession
}: WaTopBarProps) => {
  const fpRuntime: FingerprintRuntimeStatus | null | undefined = status.fingerprint_runtime;

  return (
    <div className="hx-wa__bar">
      <Badge tone={STATE_TONE[status.state] ?? "neutral"}>{STATE_LABEL[status.state] ?? status.state}</Badge>
      <Badge tone={role === "Admin" ? "success" : role === "Manager" ? "info" : "neutral"}>{role}</Badge>
      <Button variant="secondary" disabled={!waReady || protocolSyncing} onClick={onViewProtocol}>
        {protocolSyncing ? "同步中…" : "查看协议号"}
      </Button>
      {isDevOpen() ? (
        <Button
          variant="ghost"
          disabled={!waReady || exportBusy || protocolSyncing}
          title="导出当前会话环境包（指纹 + Partition）到本机"
          onClick={onExportBundle}
        >
          {exportBusy ? "导出中…" : "导出环境包"}
        </Button>
      ) : null}
      {fpRuntime ? (
        <>
          {isFptOpen() ? (
            <Badge tone={fpRuntime.enabled ? "success" : "neutral"}>
              指纹 {fpRuntime.enabled ? "开" : "关"}
            </Badge>
          ) : null}
          <Badge tone={fpRuntime.webrtc_policy === "passthrough" ? "neutral" : "info"}>
            {WEBRTC_LABEL[fpRuntime.webrtc_policy] ?? fpRuntime.webrtc_policy}
          </Badge>
          <Badge tone={fpRuntime.bluetooth_policy === "block" ? "info" : "neutral"}>
            蓝牙 {fpRuntime.bluetooth_policy === "block" ? "隐私" : "允许"}
          </Badge>
          <Badge tone={fpRuntime.last_error ? "danger" : "neutral"}>
            应用 {formatAppliedAt(fpRuntime.applied_at)}
          </Badge>
        </>
      ) : null}
      <div className="hx-wa__meta">
        <span>
          URL <b>{status.urlHost || "—"}</b>
        </span>
        <span>
          标题 <b>{status.title || "—"}</b>
        </span>
        {isFptOpen() && fpRuntime?.last_error ? (
          <span style={{ color: "var(--hx-danger, #c0392b)" }}>
            指纹错误 <b>{fpRuntime.last_error}</b>
          </span>
        ) : null}
      </div>
      <div className="hx-wa__spacer" />
      <Button variant="secondary" onClick={onReload}>
        重新加载
      </Button>
      {isFptOpen() ? (
        <Button
          variant="secondary"
          onClick={onProbe}
          disabled={!probeReady}
          title={
            !waReady
              ? "WhatsApp 桥未就绪"
              : status.state === "disabled" || status.state === "error"
                ? "请先成功加载 WhatsApp 后再检测"
                : probeLoading
                  ? "检测中…"
                  : "检测当前环境实际指纹"
          }
        >
          {probeLoading ? "检测中…" : "指纹检测"}
        </Button>
      ) : null}
      <Button variant={showDiag ? "primary" : "ghost"} onClick={onToggleDiag}>
        {showDiag ? "关闭诊断" : "运行诊断"}
      </Button>
      <Button variant="ghost" onClick={onOpenDevTools}>
        DevTools
      </Button>
      <Button variant="ghost" onClick={onClearSession}>
        清除会话
      </Button>
    </div>
  );
};
