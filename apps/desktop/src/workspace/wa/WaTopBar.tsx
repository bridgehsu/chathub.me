import { t } from "../../i18n/t";
import { Button, Badge } from "@hx/ui";
import type { Role } from "../../api/types";
import { isDevOpen, isDevToolsOpen, isDiagOpen, isFptOpen, isFptProbeOpen } from "../../config/desktopUiConfig";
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
      <Badge tone={STATE_TONE[status.state] ?? "neutral"}>{t(STATE_LABEL[status.state] ?? status.state)}</Badge>
      <Badge tone={role === "Admin" ? "success" : role === "Manager" ? "info" : "neutral"}>{role}</Badge>
      <Button variant="secondary" disabled={!waReady || protocolSyncing} onClick={onViewProtocol}>
        {protocolSyncing ? t("同步中…") : t("查看协议号")}
      </Button>
      {isDevOpen() ? (
        <Button
          variant="ghost"
          disabled={!waReady || exportBusy || protocolSyncing}
          title={t("导出当前会话环境包（指纹 + Partition）到本机")}
          onClick={onExportBundle}
        >
          {exportBusy ? t("导出中…") : t("导出环境包")}
        </Button>
      ) : null}
      {fpRuntime ? (
        <>
          {isFptOpen() ? (
            <Badge tone={fpRuntime.enabled ? "success" : "neutral"}>
              {t("指纹")} {fpRuntime.enabled ? t("开") : t("关")}
            </Badge>
          ) : null}
          <Badge tone={fpRuntime.webrtc_policy === "passthrough" ? "neutral" : "info"}>
            {t(WEBRTC_LABEL[fpRuntime.webrtc_policy] ?? fpRuntime.webrtc_policy)}
          </Badge>
          <Badge tone={fpRuntime.bluetooth_policy === "block" ? "info" : "neutral"}>
            {t("蓝牙")} {fpRuntime.bluetooth_policy === "block" ? t("隐私") : t("允许")}
          </Badge>
          <Badge tone={fpRuntime.last_error ? "danger" : "neutral"}>
            {t("应用")} {formatAppliedAt(fpRuntime.applied_at)}
          </Badge>
        </>
      ) : null}
      {isFptOpen() && fpRuntime?.last_error ? (
        <div className="hx-wa__meta">
          <span style={{ color: "var(--hx-danger, #c0392b)" }}>
            {t("指纹错误")} <b>{fpRuntime.last_error}</b>
          </span>
        </div>
      ) : null}
      <div className="hx-wa__spacer" />
      <Button variant="secondary" onClick={onReload}>
        {t("重新加载")}
      </Button>
      {isFptProbeOpen() ? (
        <Button
          variant="secondary"
          onClick={onProbe}
          disabled={!probeReady}
          title={
            !waReady
              ? t("WhatsApp 桥未就绪")
              : status.state === "disabled" || status.state === "error"
                ? t("请先成功加载 WhatsApp 后再检测")
                : probeLoading
                  ? t("检测中…")
                  : t("检测当前环境实际指纹")
          }
        >
          {probeLoading ? t("检测中…") : t("指纹检测")}
        </Button>
      ) : null}
      {isDiagOpen() ? (
        <Button variant={showDiag ? "primary" : "ghost"} onClick={onToggleDiag}>
          {showDiag ? t("关闭诊断") : t("运行诊断")}
        </Button>
      ) : null}
      {isDevToolsOpen() ? (
        <Button variant="ghost" onClick={onOpenDevTools}>
          DevTools
        </Button>
      ) : null}
      <Button variant="ghost" onClick={onClearSession}>
        {t("清除会话")}
      </Button>
    </div>
  );
};
