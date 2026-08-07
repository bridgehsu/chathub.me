import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@hx/ui";
import type { AuthUser } from "../../api/types";
import { apiClient } from "../../api/apiClient";
import type { FingerprintConfig, ProxyConfig, ProtocolConfig } from "../../api/sessionEnvApi";
import type { ArchiveTraceHint, ArchiveTraceStatus, TgStatus } from "./types";
import {
  archiveApiBaseUrl,
  cls,
  fingerprintDigestKey,
  proxyDigestKey,
  tgPartitionFields
} from "./helpers";
import { TgTopBar } from "./TgTopBar";
import { TgToolsPanel } from "./TgToolsPanel";
import { TgProtocolModal } from "./TgProtocolModal";
import { useTgNativeView, useTgOpenLifecycle, useTgSafetyTools } from "./hooks";
import { partitionRandomKeyFromPersistName } from "../launchSession";

/** 调试开关：true 导出本地环境包；false 上传当前 partition 到远端快照。 */
const EXPORT_PARTITION_TO_LOCAL = false;

export interface TelegramHostProps {
  /** 区域是否应显示原生容器（有弹窗/抽屉时置 false）。 */
  active: boolean;
  /** 聊天区全屏 */
  expanded?: boolean;
  onExitExpand?: () => void;
  user: AuthUser;
  accountEnvId: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
  /** 本机 partition 绑定（创建/环境包恢复后固定；open 只认此字段）。 */
  partitionPersistKey?: string;
  backendOnline: boolean;
  onOpenTts: () => void;
  onOpenVoiceSample?: () => void;
  /** 从环境包导入指纹/代理后写回会话配置。 */
  onImportEnvConfig?: (cfg: { fingerprint?: FingerprintConfig; proxy?: ProxyConfig }) => void;
}

/**
 * Telegram WebContentsView 宿主：控制条 + bounds/visible + 工具面板。
 * 产品逻辑对齐 WhatsAppHost（协议号 / 环境包 / 打开写 key / 自动上传）。
 */
export const TelegramHost = ({
  active,
  expanded = false,
  onExitExpand,
  user,
  accountEnvId,
  fingerprint,
  proxy,
  protocol,
  partitionPersistKey,
  backendOnline,
  onOpenTts,
  onOpenVoiceSample,
  onImportEnvConfig
}: TelegramHostProps) => {
  const regionRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<TgStatus>({ state: "loading", urlHost: "", title: "" });
  const [archiveTrace, setArchiveTrace] = useState<ArchiveTraceStatus | null>(null);
  const [archiveHint, setArchiveHint] = useState<ArchiveTraceHint | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showProtocolModal, setShowProtocolModal] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [partitionSnapshotState, setPartitionSnapshotState] = useState<string | null>(null);
  const [partitionSnapshotError, setPartitionSnapshotError] = useState<string | null>(null);

  const tg = typeof window !== "undefined" ? window.hx?.tg : undefined;
  // 与历史行为一致：手风琴展开仍可见原生层；仅 active=false（壳层弹层）时隐藏。
  const viewVisible = active && !showProtocolModal;

  const fingerprintKey = fingerprintDigestKey(fingerprint);
  const proxyKey = proxyDigestKey(proxy);
  const persistKey = (partitionPersistKey || "").replace(/^persist:/, "").trim();
  const protocolCodeFromPersist = partitionRandomKeyFromPersistName(persistKey) || "";
  const protocolKey = protocolCodeFromPersist || protocol?.protocol_code || "";
  const displayProtocol: ProtocolConfig = {
    enabled: protocol?.enabled === true || Boolean(protocolCodeFromPersist),
    protocol_code: protocolKey
  };
  const envId = (accountEnvId || "").trim();
  const partitionFields = useMemo(() => tgPartitionFields(persistKey), [persistKey]);

  const { visibleRef, syncNativeBounds, resetBoundsCache, hideOffscreen } = useTgNativeView({
    tg,
    regionRef,
    nativeViewVisible: viewVisible,
    accountEnvId,
    toolsOpen,
    expanded
  });

  const safety = useTgSafetyTools({
    tg,
    userRole: user.role,
    toolsOpen,
    setArchiveTrace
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
      fingerprint: fingerprint as object | undefined,
      proxy: proxy as object | undefined
    }),
    [user.tenant_id, user.user_id, user.role, envId, partitionFields, fingerprint, proxy]
  );

  useTgOpenLifecycle({
    tg: envId ? tg : undefined,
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
    setArchiveHint,
    refreshSafety: safety.refreshSafety
  });

  useEffect(
    () =>
      tg?.onPartitionSnapshotStatus?.((value) => {
        setPartitionSnapshotState(value.state);
        setPartitionSnapshotError(value.reason || null);
      }),
    [tg]
  );

  useEffect(() => {
    if (!tg) return;
    void tg.getStatus().then(setStatus);
    return tg.onStatus(setStatus);
  }, [tg]);

  const snapshotPayload = useMemo(
    () => ({
      tenant_id: user.tenant_id,
      user_id: user.user_id,
      account_env_id: accountEnvId,
      ...partitionFields,
      fingerprint: fingerprint || undefined,
      proxy: proxy || undefined,
      session_name: accountEnvId,
      platform: "tg" as const
    }),
    [user.tenant_id, user.user_id, accountEnvId, partitionFields, fingerprint, proxy]
  );

  const uploadPartitionSnapshot = useCallback(async () => {
    if (!tg?.syncPartitionSnapshot) throw new Error("desktop_bridge_unavailable");
    const result = await tg.syncPartitionSnapshot({
      ...snapshotPayload,
      access_token: apiClient.tokens.getAccess() || undefined,
      api_base_url: archiveApiBaseUrl()
    });
    if (!result?.ok) throw new Error(result?.error || "remote_upload_failed");
    setPartitionSnapshotState("synced");
    // 上传前会销毁 TG 视图以保证 LevelDB 完整，此处重新打开以恢复界面。
    await tg.openEnvironment(getOpenEnvPayload(apiClient.tokens.getAccess() || undefined));
    window.alert("Telegram 环境快照已上传到远端");
  }, [tg, snapshotPayload, getOpenEnvPayload]);

  const exportPartitionSnapshotLocal = useCallback(async () => {
    if (!tg?.exportPartitionSnapshot) throw new Error("desktop_bridge_unavailable");
    const result = await tg.exportPartitionSnapshot(snapshotPayload);
    if (!result?.ok) throw new Error("error" in result ? result.error : "export_failed");
    if ("canceled" in result && result.canceled) {
      setPartitionSnapshotState(null);
      return;
    }
    setPartitionSnapshotState("exported");
    const savedPath = "path" in result ? result.path : "";
    if (savedPath) window.alert(`Telegram 环境包已导出（含指纹配置）到：\n${savedPath}`);
    await tg.openEnvironment(getOpenEnvPayload(apiClient.tokens.getAccess() || undefined));
  }, [tg, snapshotPayload, getOpenEnvPayload]);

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
      window.alert(`${uploading ? "Telegram 环境快照上传" : "Telegram 环境导出"}失败：${reason}`);
    }
  }, [exportPartitionSnapshotLocal, uploadPartitionSnapshot]);

  const importPartitionSnapshotNow = useCallback(async () => {
    if (!tg?.importPartitionSnapshot) {
      window.alert("环境导入失败：桌面桥不可用");
      return;
    }
    setImportBusy(true);
    setPartitionSnapshotState("importing");
    setPartitionSnapshotError(null);
    try {
      const result = await tg.importPartitionSnapshot({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        account_env_id: accountEnvId,
        ...partitionFields
      });
      if (!result?.ok) {
        const error = result && "error" in result ? result.error : "import_failed";
        setPartitionSnapshotState("import_failed");
        setPartitionSnapshotError(error);
        window.alert(`Telegram 环境导入失败：${error}`);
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
          ? "已导入 Telegram 环境包（指纹/代理已写入当前会话，登录分区已覆盖）。"
          : "已导入 Telegram 登录分区。"
      );
      const token = apiClient.tokens.getAccess() || undefined;
      await tg.openEnvironment({
        ...getOpenEnvPayload(token),
        fingerprint: importedFp || fingerprint,
        proxy: importedProxy || proxy
      });
    } catch {
      setPartitionSnapshotState("import_failed");
      setPartitionSnapshotError("ipc_exception");
      window.alert("Telegram 环境导入失败：IPC 调用异常");
    } finally {
      setImportBusy(false);
    }
  }, [
    tg,
    user.tenant_id,
    user.user_id,
    accountEnvId,
    partitionFields,
    fingerprint,
    proxy,
    getOpenEnvPayload,
    onImportEnvConfig
  ]);

  const reloadTg = () => {
    if (!tg) return;
    void (async () => {
      setToolsOpen(false);
      tg.setVisible(true);
      resetBoundsCache();
      syncNativeBounds(true);
      const out = await tg.reload();
      void tg.getStatus().then(setStatus);
      window.setTimeout(() => {
        tg.setVisible(true);
        resetBoundsCache();
        syncNativeBounds(true);
        void tg.getStatus().then(setStatus);
      }, 400);
      if (out && typeof out === "object" && (out as { ok?: boolean }).ok === false) {
        setArchiveHint({ message: "重新加载失败：Telegram 视图未就绪，请切换环境后重试" });
      }
    })();
  };

  const copyProtocolCode = () => {
    if (!protocolKey) return;
    void navigator.clipboard.writeText(protocolKey).then(() => window.alert("协议号已复制到剪贴板"));
  };

  if (!tg) {
    return (
      <div className="hx-wa hx-wa--empty">
        <Alert tone="warning">Telegram 桥未就绪（需 Electron 桌面端）</Alert>
      </div>
    );
  }

  return (
    <div className={cls("hx-wa", expanded && "hx-wa--expanded")}>
      {!expanded ? (
        <>
          <TgTopBar
            status={status}
            archiveTrace={archiveTrace}
            backendOnline={backendOnline}
            expanded={expanded}
            protocol={displayProtocol}
            protocolKey={protocolKey}
            partitionSnapshotState={partitionSnapshotState}
            partitionSnapshotError={partitionSnapshotError}
            tgReady={Boolean(tg)}
            onExitExpand={onExitExpand}
            onReload={reloadTg}
            onExportSnapshot={() => void exportPartitionSnapshotNow()}
            onOpenProtocol={() => setShowProtocolModal(true)}
          />
          {status.state === "error" ? (
            <Alert tone="danger">
              Telegram 加载失败{status.errorDesc ? `：${status.errorDesc}` : ""}。可点「重新加载」或检查网络/代理。
            </Alert>
          ) : null}
          {archiveHint?.message && !toolsOpen ? <Alert tone="warning">{archiveHint.message}</Alert> : null}
          <TgToolsPanel
            toolsOpen={toolsOpen}
            onToggleTools={() => {
              setToolsOpen((v) => !v);
              void safety.refreshSafety();
              void safety.refreshArchiveTrace();
            }}
            backendOnline={backendOnline}
            archiveTrace={archiveTrace}
            archiveHint={archiveHint}
            archiveRefreshing={safety.archiveRefreshing}
            guard={safety.guard}
            dlp={safety.dlp}
            redaction={safety.redaction}
            canAdminUnlock={safety.canAdminUnlock}
            onRefreshArchive={() => void safety.refreshArchiveTrace()}
            onEnableGuard={() => void safety.enableGuard()}
            onDisableGuard={() => void safety.disableGuard()}
            onRefreshGuardPolicies={() => void safety.refreshGuardPolicies()}
            onRefreshSafety={() => void safety.refreshSafety()}
            onEnableDlp={() => void safety.enableDlp()}
            onDisableDlp={() => void safety.disableDlp()}
            onAdminUnlockDlp={() => void safety.adminUnlockDlp()}
            onOpenTts={onOpenTts}
            onOpenVoiceSample={onOpenVoiceSample}
          />
        </>
      ) : (
        <TgTopBar
          status={status}
          archiveTrace={archiveTrace}
          backendOnline={backendOnline}
          expanded={expanded}
          protocol={displayProtocol}
          protocolKey={protocolKey}
          partitionSnapshotState={partitionSnapshotState}
          partitionSnapshotError={partitionSnapshotError}
          tgReady={Boolean(tg)}
          onExitExpand={onExitExpand}
          onReload={reloadTg}
          onExportSnapshot={() => void exportPartitionSnapshotNow()}
          onOpenProtocol={() => setShowProtocolModal(true)}
        />
      )}

      <div ref={regionRef} className="hx-wa__region" aria-label="Telegram Web 容器">
        {!active ? (
          <div className="hx-wa__placeholder">Telegram 视图已隐藏（弹层打开中）</div>
        ) : status.state === "loading" || status.state === "disabled" ? (
          <div className="hx-wa__placeholder">正在加载 Telegram Web…</div>
        ) : null}
      </div>

      <TgProtocolModal
        open={showProtocolModal}
        protocol={displayProtocol}
        importBusy={importBusy}
        onClose={() => setShowProtocolModal(false)}
        onCopy={copyProtocolCode}
        onImport={() => void importPartitionSnapshotNow()}
      />
    </div>
  );
};
