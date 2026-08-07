import { Button, Badge } from "@hx/ui";
import type { ProtocolConfig } from "../../api/sessionEnvApi";
import type { TgStatus, ArchiveTraceStatus } from "./types";
import { STATE_LABEL, STATE_TONE, SNAPSHOT_STATE_LABEL, snapshotBadgeTone } from "./helpers";

export interface TgTopBarProps {
  status: TgStatus;
  archiveTrace: ArchiveTraceStatus | null;
  backendOnline: boolean;
  expanded: boolean;
  protocol?: ProtocolConfig;
  protocolKey: string;
  partitionSnapshotState: string | null;
  partitionSnapshotError: string | null;
  tgReady: boolean;
  onExitExpand?: () => void;
  onReload: () => void;
  onExportSnapshot: () => void;
  onOpenProtocol: () => void;
}

export const TgTopBar = ({
  status,
  archiveTrace,
  backendOnline,
  expanded,
  protocol,
  protocolKey,
  partitionSnapshotState,
  partitionSnapshotError,
  tgReady,
  onExitExpand,
  onReload,
  onExportSnapshot,
  onOpenProtocol
}: TgTopBarProps) => (
  <div className="hx-wa__bar">
    <Badge tone={STATE_TONE[status.state] || "neutral"}>{STATE_LABEL[status.state] || status.state}</Badge>
    <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
      归档 {archiveTrace?.enabled ? "开" : "关"}
    </Badge>
    <span style={{ display: "inline-flex", gap: "var(--hx-space-1)", alignItems: "center" }}>
      <Badge tone={snapshotBadgeTone(partitionSnapshotState)}>
        {SNAPSHOT_STATE_LABEL[partitionSnapshotState || ""] || "可上传云端快照（协议号恢复用）"}
      </Badge>
      <Button variant="ghost" disabled={!tgReady} onClick={onExportSnapshot}>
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
    <div className="hx-wa__meta">
      Telegram · {status.urlHost || "web.telegram.org"}
      {archiveTrace?.enabled
        ? ` · 消息 ${archiveTrace.synced_message_count ?? 0} / 捕获 ${archiveTrace.captured_message_count ?? 0}`
        : null}
    </div>
    {!backendOnline ? <Badge tone="warning">后端离线</Badge> : null}
    <div className="hx-wa__spacer" />
    {expanded && onExitExpand ? (
      <Button variant="secondary" onClick={onExitExpand}>
        退出全屏
      </Button>
    ) : null}
    <Button variant="secondary" onClick={onReload}>
      重新加载
    </Button>
  </div>
);
