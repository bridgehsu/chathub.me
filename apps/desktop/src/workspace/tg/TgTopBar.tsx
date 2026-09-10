import { t } from "../../i18n/t";
import { useLocale } from "../../i18n/I18nContext";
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
  useLocale();
  const displayState = useDebouncedStatusState(status.state);
  return (
  <div className="hx-wa__bar">
    <Badge tone={STATE_TONE[displayState] || "neutral"}>{t(STATE_LABEL[displayState] || displayState)}</Badge>
    <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
      {t("归档")} {archiveTrace?.enabled ? t("开") : t("关")}
    </Badge>
    <Button variant="secondary" disabled={!tgReady || protocolSyncing} onClick={onViewProtocol}>
      {protocolSyncing ? t("同步中…") : t("查看协议号")}
    </Button>
    {isDevOpen() ? (
      <Button
        variant="ghost"
        disabled={!tgReady || exportBusy || protocolSyncing}
        title={t("导出当前 Telegram 会话环境包（指纹 + Partition）到本机")}
        onClick={onExportBundle}
      >
        {exportBusy ? t("导出中…") : t("导出环境包")}
      </Button>
    ) : null}
    {archiveTrace?.enabled ? (
      <div className="hx-wa__meta">
        {t("消息 {synced} / 捕获 {captured}", {
          synced: archiveTrace.synced_message_count ?? 0,
          captured: archiveTrace.captured_message_count ?? 0
        })}
      </div>
    ) : null}
    {!backendOnline ? <Badge tone="warning">{t("后端离线")}</Badge> : null}
    <div className="hx-wa__spacer" />
    {expanded && onExitExpand ? (
      <Button variant="secondary" onClick={onExitExpand}>
        {t("退出全屏")}
      </Button>
    ) : null}
    {isDevToolsOpen() && onOpenDevTools ? (
      <Button variant="ghost" disabled={!tgReady} onClick={onOpenDevTools} title={t("打开 Telegram Web DevTools")}>
        DevTools
      </Button>
    ) : null}
    <Button variant="secondary" onClick={onReload}>
      {t("重新加载")}
    </Button>
  </div>
  );
};
