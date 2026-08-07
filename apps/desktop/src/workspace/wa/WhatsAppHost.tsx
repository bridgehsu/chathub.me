import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@hx/ui";
import type { AuthUser, Role } from "../../api/types";
import { apiClient } from "../../api/apiClient";
import type { FingerprintConfig, FingerprintSnapshot, ProxyConfig, ProtocolConfig } from "../../api/sessionEnvApi";
import type { ArchiveTraceHint, ArchiveTraceStatus, FingerprintProbe, WaStatus } from "./types";
import {
  archiveApiBaseUrl,
  cls,
  confirmAction,
  fingerprintDigestKey,
  proxyDigestKey,
  wait,
  waitFrame,
  waPartitionFields
} from "./helpers";
import { WaExpandEdge } from "./WaExpandEdge";
import { WaTopBar } from "./WaTopBar";
import { WaToolsPanel } from "./WaToolsPanel";
import { WaFingerprintProbeModal } from "./WaFingerprintProbeModal";
import { WaProtocolModal } from "./WaProtocolModal";
import { useWaNativeView, useWaOpenLifecycle, useWaSafetyTools, useWaFingerprintCapture } from "./hooks";

/** 调试开关：true 仅导出本地环境包；false 上传到远端（协议号恢复依赖云端快照）。 */
const EXPORT_PARTITION_TO_LOCAL = false;

export interface WhatsAppHostProps {
  /** 区域是否应显示原生容器（有弹窗/抽屉/诊断覆盖时置 false，让 React 内容可见）。 */
  active: boolean;
  /** 聊天区全屏：隐藏壳层工具条，仅保留 WA 区域 + 顶部退出热区 */
  expanded?: boolean;
  onExitExpand?: () => void;
  role: Role;
  user: AuthUser;
  accountEnvId: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  /** 会话环境复制码：主进程据此选择稳定的本机登录分区。 */
  protocol?: ProtocolConfig;
  /** 本机 partition 绑定（创建/环境包恢复后固定；open 只认此字段）。 */
  partitionPersistKey?: string;
  backendOnline: boolean;
  onOpenTts: () => void;
  onOpenVoiceSample?: () => void;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
  onFingerprintSnapshot?: (snapshot: FingerprintSnapshot) => void;
  /** 从环境包导入指纹/代理后写回会话配置。 */
  onImportEnvConfig?: (cfg: { fingerprint?: FingerprintConfig; proxy?: ProxyConfig }) => void;
}

/** WhatsApp WebContentsView 宿主：控制条 + 区域 bounds/visible 同步 + 状态/诊断（只读）。 */
export const WhatsAppHost = ({
  active,
  expanded = false,
  onExitExpand,
  role,
  user,
  accountEnvId,
  fingerprint,
  proxy,
  protocol,
  partitionPersistKey,
  backendOnline,
  onOpenTts,
  onOpenVoiceSample,
  onPermissionDenied,
  onFingerprintSnapshot,
  onImportEnvConfig
}: WhatsAppHostProps) => {
  const regionRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<WaStatus>({ state: "loading", urlHost: "", title: "" });
  const [diag, setDiag] = useState<unknown>(null);
  const [archiveTrace, setArchiveTrace] = useState<ArchiveTraceStatus | null>(null);
  const [archiveHint, setArchiveHint] = useState<ArchiveTraceHint | null>(null);
  const [showDiag, setShowDiag] = useState(
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("diag")
  );
  const [toolsOpen, setToolsOpen] = useState(false);
  const [expandEdgeHot, setExpandEdgeHot] = useState(false);
  const [showExpandTip, setShowExpandTip] = useState(false);
  const [probeOpen, setProbeOpen] = useState(false);
  const [probeLoading, setProbeLoading] = useState(false);
  const [probe, setProbe] = useState<FingerprintProbe | null>(null);
  const [showProtocolModal, setShowProtocolModal] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [partitionSnapshotState, setPartitionSnapshotState] = useState<string | null>(null);
  const [partitionSnapshotError, setPartitionSnapshotError] = useState<string | null>(null);

  const wa = typeof window !== "undefined" ? window.hx?.wa : undefined;
  // WebContentsView 是原生层，会盖住 React 弹窗；抽屉/诊断等覆盖层打开时必须隐藏它。
  const nativeViewVisible = active && !showDiag && !probeOpen && !showProtocolModal;

  const fingerprintKey = fingerprintDigestKey(fingerprint);
  const proxyKey = proxyDigestKey(proxy);
  const protocolKey = protocol?.protocol_code || "";
  const persistKey = (partitionPersistKey || "").replace(/^persist:/, "").trim();
  const envId = (accountEnvId || "").trim();
  const partitionFields = useMemo(() => waPartitionFields(persistKey), [persistKey]);

  const { visibleRef, syncNativeBounds, resetBoundsCache, hideOffscreen } = useWaNativeView({
    wa,
    regionRef,
    nativeViewVisible,
    accountEnvId,
    toolsOpen,
    expanded,
    expandEdgeHot,
    showExpandTip
  });

  const getOpenEnvPayload = useCallback(
    (accessToken?: string) => ({
      tenant_id: user.tenant_id,
      user_id: user.user_id,
      role: user.role,
      account_env_id: envId,
      access_token: accessToken || undefined,
      api_base_url: archiveApiBaseUrl(),
      ...partitionFields,
      fingerprint,
      proxy
    }),
    [user.tenant_id, user.user_id, user.role, envId, partitionFields, fingerprint, proxy]
  );

  useWaOpenLifecycle({
    wa: envId ? wa : undefined,
    user,
    accountEnvId,
    envId,
    fingerprintKey,
    proxyKey,
    persistKey,
    getOpenEnvPayload,
    visibleRef,
    syncNativeBounds,
    resetBoundsCache,
    hideOffscreen,
    setStatus,
    setArchiveTrace,
    setArchiveHint
  });

  const safety = useWaSafetyTools({
    wa,
    role,
    tenantId: user.tenant_id,
    userId: user.user_id,
    userRole: user.role,
    envId,
    toolsOpen,
    onPermissionDenied,
    setArchiveTrace,
    setArchiveHint
  });

  useWaFingerprintCapture({ wa, fingerprint, onFingerprintSnapshot });

  useEffect(
    () =>
      wa?.onPartitionSnapshotStatus?.((value) => {
        setPartitionSnapshotState(value.state);
        setPartitionSnapshotError((value as { reason?: string }).reason || null);
      }),
    [wa]
  );

  useEffect(() => {
    if (!expanded) {
      setShowExpandTip(false);
      setExpandEdgeHot(false);
      return;
    }
    setShowExpandTip(true);
    const t = window.setTimeout(() => setShowExpandTip(false), 3600);
    return () => window.clearTimeout(t);
  }, [expanded]);

  useEffect(() => {
    if (!wa) return;
    void wa.getStatus().then(setStatus);
    return wa.onStatus(setStatus);
  }, [wa]);

  useEffect(() => {
    if (showDiag && wa && diag === null) void wa.runDiagnostic().then(setDiag);
  }, [showDiag, wa, diag]);

  const snapshotPayload = useMemo(
    () => ({
      tenant_id: user.tenant_id,
      user_id: user.user_id,
      account_env_id: accountEnvId,
      ...partitionFields,
      fingerprint: fingerprint || undefined,
      proxy: proxy || undefined,
      session_name: accountEnvId,
      platform: "wa" as const
    }),
    [user.tenant_id, user.user_id, accountEnvId, partitionFields, fingerprint, proxy]
  );

  const uploadPartitionSnapshot = useCallback(async () => {
    if (!wa?.syncPartitionSnapshot) throw new Error("desktop_bridge_unavailable");
    const result = await wa.syncPartitionSnapshot({
      ...snapshotPayload,
      access_token: apiClient.tokens.getAccess() || undefined,
      api_base_url: archiveApiBaseUrl()
    });
    if (!result?.ok) throw new Error(result?.error || "remote_upload_failed");
    setPartitionSnapshotState("synced");
    // 上传前会关 WA 视图以保证 IndexedDB 完整，此处重新打开以恢复界面。
    await wa.openEnvironment(getOpenEnvPayload(apiClient.tokens.getAccess() || undefined));
    window.alert("环境快照已上传到远端");
  }, [wa, snapshotPayload, getOpenEnvPayload]);

  const exportPartitionSnapshotLocal = useCallback(async () => {
    if (!wa?.exportPartitionSnapshot) throw new Error("desktop_bridge_unavailable");
    const result = await wa.exportPartitionSnapshot(snapshotPayload);
    if (!result?.ok) throw new Error("error" in result ? result.error : "export_failed");
    if ("canceled" in result && result.canceled) {
      setPartitionSnapshotState(null);
      return;
    }
    setPartitionSnapshotState("exported");
    const savedPath = "path" in result ? result.path : "";
    if (savedPath) window.alert(`环境包已导出（含指纹配置）到：\n${savedPath}`);
    await wa.openEnvironment(getOpenEnvPayload(apiClient.tokens.getAccess() || undefined));
  }, [wa, snapshotPayload, getOpenEnvPayload]);

  /** 本地导出或远端上传的单一入口，由代码调试开关决定。 */
  const exportPartitionSnapshotNow = useCallback(async () => {
    setPartitionSnapshotState("exporting");
    setPartitionSnapshotError(null);
    try {
      await (EXPORT_PARTITION_TO_LOCAL ? exportPartitionSnapshotLocal() : uploadPartitionSnapshot());
    } catch (error) {
      const reason = error instanceof Error ? error.message : "ipc_exception";
      const uploading = !EXPORT_PARTITION_TO_LOCAL;
      setPartitionSnapshotState(uploading ? "upload_failed" : "export_failed");
      setPartitionSnapshotError(reason);
      window.alert(`${uploading ? "环境快照上传" : "环境导出"}失败：${reason}`);
    }
  }, [exportPartitionSnapshotLocal, uploadPartitionSnapshot]);

  const importPartitionSnapshotNow = useCallback(async () => {
    if (!wa?.importPartitionSnapshot) {
      window.alert("环境导入失败：桌面桥不可用");
      return;
    }
    setImportBusy(true);
    setPartitionSnapshotState("importing");
    setPartitionSnapshotError(null);
    try {
      const result = await wa.importPartitionSnapshot({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        account_env_id: accountEnvId,
        ...partitionFields
      });
      if (!result?.ok) {
        const error = result && "error" in result ? result.error : "import_failed";
        setPartitionSnapshotState("import_failed");
        setPartitionSnapshotError(error);
        window.alert(`环境导入失败：${error}`);
        return;
      }
      if ("canceled" in result && result.canceled) {
        setPartitionSnapshotState(null);
        return;
      }
      setPartitionSnapshotState("imported");
      setShowProtocolModal(false);
      const format = "format" in result ? result.format : "partition-only";
      const importedFp =
        "fingerprint" in result && result.fingerprint && typeof result.fingerprint === "object"
          ? (result.fingerprint as unknown as FingerprintConfig)
          : undefined;
      const importedProxy =
        "proxy" in result && result.proxy && typeof result.proxy === "object"
          ? (result.proxy as unknown as ProxyConfig)
          : undefined;
      if (importedFp || importedProxy) {
        onImportEnvConfig?.({ fingerprint: importedFp, proxy: importedProxy });
      }
      window.alert(
        format === "env-bundle" && (importedFp || importedProxy)
          ? "已导入环境包（指纹/代理已写入当前会话，登录分区已覆盖）。"
          : "已导入登录分区。"
      );
      const token = apiClient.tokens.getAccess() || undefined;
      await wa.openEnvironment({
        ...getOpenEnvPayload(token),
        fingerprint: importedFp || fingerprint,
        proxy: importedProxy || proxy
      });
    } catch {
      setPartitionSnapshotState("import_failed");
      setPartitionSnapshotError("ipc_exception");
      window.alert("环境导入失败：IPC 调用异常");
    } finally {
      setImportBusy(false);
    }
  }, [wa, user.tenant_id, user.user_id, accountEnvId, partitionFields, fingerprint, proxy, getOpenEnvPayload, onImportEnvConfig]);

  const runDiagnostic = async () => {
    if (!wa) return;
    setShowDiag(true);
    setDiag(await wa.runDiagnostic());
  };

  const runFingerprintProbe = async () => {
    if (!wa?.probeFingerprint) return;
    setProbeOpen(true);
    setProbeLoading(true);
    setProbe(null);
    try {
      await waitFrame();
      await wait(0);
      let result = await wa.probeFingerprint();
      if (result?.ok === false) {
        await wait(180);
        result = await wa.probeFingerprint();
      }
      setProbe(result);
    } catch (e) {
      setProbe({ ok: false, error: String(e) });
    } finally {
      setProbeLoading(false);
    }
  };

  const clearSession = async () => {
    if (!wa) return;
    if (!confirmAction("确认清除 WhatsApp 登录会话？清除后需重新扫码登录。")) return;
    const cleared = await wa.clearSession();
    if (!cleared || !(cleared as { cleared?: boolean }).cleared) return;
    setStatus({ state: "loading", urlHost: "", title: "" });
    const res = await wa.openEnvironment(getOpenEnvPayload());
    if (!res.opened) {
      setStatus({ state: "error", urlHost: "", title: "" });
      return;
    }
    wa.setVisible(visibleRef.current);
    if (visibleRef.current) {
      syncNativeBounds();
      requestAnimationFrame(() => syncNativeBounds());
    }
    setStatus(await wa.getStatus());
  };

  const reloadWa = () => {
    if (!wa) return;
    setStatus((s) => ({ ...s, state: "loading" }));
    wa.reload();
    window.setTimeout(() => void wa.getStatus().then(setStatus), 400);
  };

  const copyProtocolCode = () => {
    if (!protocol?.protocol_code) return;
    void navigator.clipboard.writeText(protocol.protocol_code).then(() => window.alert("协议号已复制到剪贴板"));
  };

  const probeReady = Boolean(wa) && !probeLoading && status.state !== "disabled" && status.state !== "error";

  return (
    <div className={cls("hx-wa", expanded && "hx-wa--expanded")}>
      {expanded ? (
        <WaExpandEdge
          expandEdgeHot={expandEdgeHot}
          showExpandTip={showExpandTip}
          onHotChange={setExpandEdgeHot}
          onExitExpand={onExitExpand}
        />
      ) : null}
      {!expanded ? (
        <>
          <WaTopBar
            status={status}
            role={role}
            protocol={protocol}
            protocolKey={protocolKey}
            partitionSnapshotState={partitionSnapshotState}
            partitionSnapshotError={partitionSnapshotError}
            probeLoading={probeLoading}
            probeReady={probeReady}
            showDiag={showDiag}
            waReady={Boolean(wa)}
            onExportSnapshot={() => void exportPartitionSnapshotNow()}
            onOpenProtocol={() => setShowProtocolModal(true)}
            onReload={reloadWa}
            onProbe={() => void runFingerprintProbe()}
            onToggleDiag={() => (showDiag ? setShowDiag(false) : void runDiagnostic())}
            onOpenDevTools={() => wa?.openDevTools()}
            onClearSession={() => void clearSession()}
          />
          <WaToolsPanel
            toolsOpen={toolsOpen}
            onToggleTools={() => setToolsOpen((v) => !v)}
            caps={safety.caps}
            backendOnline={backendOnline}
            archiveTrace={archiveTrace}
            archiveHint={archiveHint}
            archiveRefreshing={safety.archiveRefreshing}
            guard={safety.guard}
            guardDiag={safety.guardDiag}
            dlp={safety.dlp}
            onRefreshArchive={() => void safety.refreshArchiveTrace()}
            onEnableGuard={() => void safety.enableGuard()}
            onDisableGuard={() => void safety.disableGuard()}
            onRefreshGuardPolicies={() => void safety.refreshGuardPolicies()}
            onRefreshGuard={() => void safety.refreshGuard()}
            onRunGuardDiag={() => void safety.runGuardDiag()}
            onClearGuardDiag={safety.clearGuardDiag}
            onEnableDlp={() => void safety.enableDlp()}
            onDisableDlp={() => void safety.disableDlp()}
            onRefreshDlp={() => void safety.refreshDlp()}
            onAdminUnlockDlp={() => void safety.adminUnlockDlp()}
            onOpenTts={onOpenTts}
            onOpenVoiceSample={onOpenVoiceSample}
          />
          {status.state === "error" ? (
            <Alert tone="danger">
              无法打开 WhatsApp Web
              {status.errorDesc ? `（${status.errorDesc}${status.errorCode != null ? ` / ${status.errorCode}` : ""}）` : ""}
              。当前网络访问 web.whatsapp.com 失败
              {status.proxyConfigured
                ? "；已配置 HX_WA_PROXY，请确认代理可用后点「重新加载」。"
                : "；代理功能开发中，侧栏固定显示「代理 off」。请在 apps/desktop/.env.development.local 设置 HX_WA_PROXY（如 socks5://127.0.0.1:7890）后重启桌面端。"}
            </Alert>
          ) : null}
        </>
      ) : null}
      <div className="hx-wa__region" ref={regionRef}>
        {showDiag ? (
          <div className="hx-wa__diag">
            <Alert tone="info">只读 DOM 诊断采样（不修改 DOM / 不取正文 / 无发送）。字段仅含计数与状态。</Alert>
            <pre className="hx-wa__diag-json">{diag ? JSON.stringify(diag, null, 2) : "运行中…"}</pre>
          </div>
        ) : (
          <div className="hx-wa__placeholder">
            WhatsApp Web 容器（WebContentsView）— 由主进程加载与管理。
            <br />未显示时请检查网络或点「重新加载」。
          </div>
        )}
      </div>
      <WaFingerprintProbeModal
        open={probeOpen}
        loading={probeLoading}
        probe={probe}
        fingerprint={fingerprint}
        onClose={() => setProbeOpen(false)}
        onRetry={() => void runFingerprintProbe()}
      />
      <WaProtocolModal
        open={showProtocolModal}
        protocol={protocol}
        importBusy={importBusy}
        onClose={() => setShowProtocolModal(false)}
        onCopy={copyProtocolCode}
        onImport={() => void importPartitionSnapshotNow()}
      />
    </div>
  );
};
