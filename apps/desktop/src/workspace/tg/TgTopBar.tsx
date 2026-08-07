import { Button, Badge } from "@hx/ui";
import type { TgStatus, ArchiveTraceStatus } from "./types";
import { STATE_LABEL, STATE_TONE } from "./helpers";

export interface TgTopBarProps {
  status: TgStatus;
  archiveTrace: ArchiveTraceStatus | null;
  backendOnline: boolean;
  expanded: boolean;
  tgReady: boolean;
  protocolSyncing?: boolean;
  importBusy?: boolean;
  onExitExpand?: () => void;
  onReload: () => void;
  onViewProtocol: () => void;
  onImportBundle: () => void;
}

export const TgTopBar = ({
  status,
  archiveTrace,
  backendOnline,
  expanded,
  tgReady,
  protocolSyncing = false,
  importBusy = false,
  onExitExpand,
  onReload,
  onViewProtocol,
  onImportBundle
}: TgTopBarProps) => (
  <div className="hx-wa__bar">
    <Badge tone={STATE_TONE[status.state] || "neutral"}>{STATE_LABEL[status.state] || status.state}</Badge>
    <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
      归档 {archiveTrace?.enabled ? "开" : "关"}
    </Badge>
    <Button variant="secondary" disabled={!tgReady || protocolSyncing} onClick={onViewProtocol}>
      {protocolSyncing ? "同步中…" : "查看协议号"}
    </Button>
    <Button
      variant="ghost"
      disabled={!tgReady || importBusy || protocolSyncing}
      title="用本机环境包覆盖当前 Telegram 会话登录态"
      onClick={onImportBundle}
    >
      {importBusy ? "导入中…" : "导入环境包"}
    </Button>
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
