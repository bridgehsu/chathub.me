import { Button, Badge } from "@hx/ui";
import type { Role } from "../../api/types";
import type { ProtocolConfig } from "../../api/sessionEnvApi";
import type { FingerprintRuntimeStatus, WaStatus } from "./types";
import {
  STATE_LABEL,
  STATE_TONE,
  SNAPSHOT_STATE_LABEL,
  WEBRTC_LABEL,
  formatAppliedAt,
  snapshotBadgeTone
} from "./helpers";

export interface WaTopBarProps {
  status: WaStatus;
  role: Role;
  protocol?: ProtocolConfig;
  protocolKey: string;
  partitionSnapshotState: string | null;
  partitionSnapshotError: string | null;
  probeLoading: boolean;
  probeReady: boolean;
  showDiag: boolean;
  waReady: boolean;
  onExportSnapshot: () => void;
  onOpenProtocol: () => void;
  onReload: () => void;
  onProbe: () => void;
  onToggleDiag: () => void;
  onOpenDevTools: () => void;
  onClearSession: () => void;
}

export const WaTopBar = ({
  status,
  role,
  protocol,
  protocolKey,
  partitionSnapshotState,
  partitionSnapshotError,
  probeLoading,
  probeReady,
  showDiag,
  waReady,
  onExportSnapshot,
  onOpenProtocol,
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
      <span style={{ display: "inline-flex", gap: "var(--hx-space-1)", alignItems: "center" }}>
        <Badge tone={snapshotBadgeTone(partitionSnapshotState)}>
          {SNAPSHOT_STATE_LABEL[partitionSnapshotState || ""] || "可上传云端快照（协议号恢复用）"}
        </Badge>
        <Button variant="ghost" disabled={!waReady} onClick={onExportSnapshot}>
          上传快照
        </Button>
        {partitionSnapshotState?.includes("failed") && partitionSnapshotError ? (
          <span style={{ color: "var(--hx-color-danger)", fontSize: "var(--hx-fs-12)" }}>
            {partitionSnapshotError}
          </span>
        ) : null}
      </span>
      {protocolKey ? (
        <span
          className="hx-wa__protocol-button"
          role="button"
          tabIndex={0}
          title="点击查看并复制协议号，可在新会话中复制该环境与本机登录态"
          style={{ cursor: "pointer" }}
          onClick={onOpenProtocol}
          onKeyDown={(e) => e.key === "Enter" && onOpenProtocol()}
        >
          <Badge tone={protocol?.enabled ? "success" : "info"}>
            {protocol?.enabled ? "协议号 复用" : "协议号"}
          </Badge>
        </span>
      ) : null}
      {fpRuntime ? (
        <>
          <Badge tone={fpRuntime.enabled ? "success" : "neutral"}>
            指纹 {fpRuntime.enabled ? "开" : "关"}
          </Badge>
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
        {fpRuntime?.last_error ? (
          <span style={{ color: "var(--hx-danger, #c0392b)" }}>
            指纹错误 <b>{fpRuntime.last_error}</b>
          </span>
        ) : null}
      </div>
      <div className="hx-wa__spacer" />
      <Button variant="secondary" onClick={onReload}>
        重新加载
      </Button>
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
