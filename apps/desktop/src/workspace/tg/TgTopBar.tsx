import { Button, Badge } from "@hx/ui";
import { isDevOpen, isDevToolsOpen } from "../../config/desktopUiConfig";
import type { TgStatus, ArchiveTraceStatus } from "./types";
import { STATE_LABEL, STATE_TONE } from "./helpers";
import { useDebouncedStatusState } from "./useDebouncedStatusState";

export interface TgTopBarProps {
  status: TgStatus;
  archiveTrace: ArchiveTraceStatus | null;
  backendOnline: boolean;
  expanded: boolean;
  tgReady: boolean;
  protocolSyncing?: boolean;
  exportBusy?: boolean;
  onExitExpand?: () => void;
  onReload: () => void;
  onViewProtocol: () => void;
  onExportBundle: () => void;
  onOpenDevTools?: () => void;
}

export const TgTopBar = ({
  status,
  archiveTrace,
  backendOnline,
  expanded,
  tgReady,
  protocolSyncing = false,
  exportBusy = false,
  onExitExpand,
  onReload,
  onViewProtocol,
  onExportBundle,
  onOpenDevTools
}: TgTopBarProps) => {
  const displayState = useDebouncedStatusState(status.state);
  return (
  <div className="hx-wa__bar">
    <Badge tone={STATE_TONE[displayState] || "neutral"}>{STATE_LABEL[displayState] || displayState}</Badge>
    <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
      归档 {archiveTrace?.enabled ? "开" : "关"}
    </Badge>
    <Button variant="secondary" disabled={!tgReady || protocolSyncing} onClick={onViewProtocol}>
      {protocolSyncing ? "同步中…" : "查看协议号"}
    </Button>
    {isDevOpen() ? (
      <Button
        variant="ghost"
        disabled={!tgReady || exportBusy || protocolSyncing}
        title="导出当前 Telegram 会话环境包（指纹 + Partition）到本机"
        onClick={onExportBundle}
      >
        {exportBusy ? "导出中…" : "导出环境包"}
      </Button>
    ) : null}
    {archiveTrace?.enabled ? (
      <div className="hx-wa__meta">
        消息 {archiveTrace.synced_message_count ?? 0} / 捕获 {archiveTrace.captured_message_count ?? 0}
      </div>
    ) : null}
    {!backendOnline ? <Badge tone="warning">后端离线</Badge> : null}
    <div className="hx-wa__spacer" />
    {expanded && onExitExpand ? (
      <Button variant="secondary" onClick={onExitExpand}>
        退出全屏
      </Button>
    ) : null}
    {isDevToolsOpen() && onOpenDevTools ? (
      <Button variant="ghost" disabled={!tgReady} onClick={onOpenDevTools} title="打开 Telegram Web DevTools">
        DevTools
      </Button>
    ) : null}
    <Button variant="secondary" onClick={onReload}>
      重新加载
    </Button>
  </div>
  );
};
