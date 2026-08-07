import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@hx/ui";
import type { AuthUser } from "../../api/types";
import { apiClient } from "../../api/apiClient";
import { resolveBackendPartitionRandomKey } from "../../api/sessionEnvApi";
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
import type { ProtocolModalPhase } from "../wa/WaProtocolModal";
import { useTgNativeView, useTgOpenLifecycle, useTgSafetyTools } from "./hooks";
import { persistNameFromPartitionRandomKey } from "../launchSession";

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
  protocol: _protocol,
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
  const [protocolModalPhase, setProtocolModalPhase] = useState<ProtocolModalPhase>("uploading");
  const [backendProtocolCode, setBackendProtocolCode] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [, setPartitionSnapshotState] = useState<string | null>(null);
  const [partitionSnapshotError, setPartitionSnapshotError] = useState<string | null>(null);

  const tg = typeof window !== "undefined" ? window.hx?.tg : undefined;
  // 与历史行为一致：手风琴展开仍可见原生层；仅 active=false（壳层弹层）时隐藏。
  const viewVisible = active && !showProtocolModal;

  const fingerprintKey = fingerprintDigestKey(fingerprint);
  const proxyKey = proxyDigestKey(proxy);
  const persistKey = (partitionPersistKey || "").replace(/^persist:/, "").trim();
  const envId = (accountEnvId || "").trim();
  const partitionFields = useMemo(() => tgPartitionFields(persistKey), [persistKey]);
  const protocolSyncing = showProtocolModal && protocolModalPhase === "uploading";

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

  /** 回到 TG 会话：强制确保原生视图存在且可见（主题切换/抽屉/崩溃后兜底，防白屏） */
  const ensureNativeView = useCallback(() => {
    const ensure = tg?.ensure;
    const open = tg?.openEnvironment;
    const token = apiClient.tokens.getAccess() || undefined;
    const payload = getOpenEnvPayload(token);
    const p = ensure
      ? ensure(payload).catch(() => open?.(payload).catch(() => undefined))
      : open?.(payload).catch(() => undefined);
    void Promise.resolve(p).then(() => {
      tg?.setVisible?.(true);
      resetBoundsCache();
      syncNativeBounds(true);
      window.setTimeout(() => {
        tg?.setVisible?.(true);
        syncNativeBounds(true);
      }, 200);
      window.setTimeout(() => {
        tg?.setVisible?.(true);
        syncNativeBounds(true);
      }, 800);
    });
  }, [tg, getOpenEnvPayload, resetBoundsCache, syncNativeBounds]);

  // 主题切换后：强制重新露出并校准 bounds（提升到顶层，避免 toolsOpen 变化时丢失监听）
  useLayoutEffect(() => {
    if (!tg || !viewVisible) return;
    const onTheme = () => {
      tg.setVisible(true);
      resetBoundsCache();
      syncNativeBounds(true);
      window.setTimeout(() => {
        if (viewVisible) syncNativeBounds(true);
      }, 250);
      window.setTimeout(() => {
        if (viewVisible) syncNativeBounds(true);
      }, 1000);
    };
    window.addEventListener("hx-ui-theme-changed", onTheme);
    return () => window.removeEventListener("hx-ui-theme-changed", onTheme);
  }, [tg, viewVisible, syncNativeBounds, resetBoundsCache]);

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

  // 只要有会话、当前要显示：周期性确认原生视图真的活着且可见（崩溃/主题切换后自动救回）
  useEffect(() => {
    if (!tg || !envId || !persistKey || !viewVisible) return;
    const tick = () => {
      // 用户正在重新加载/重建时不插一杠，避免「正在重新加载…」被 ensure 覆盖成“未启用”
      if (archiveHint?.message?.includes("正在重新加载")) return;
      void tg.getStatus().then((s) => {
        if (!s || typeof s !== "object") return;
        const st = (s as { state?: string }).state;
        if (st === "crashed" || st === "disabled") {
          ensureNativeView();
          return;
        }
        // 状态看似正常也可能停在 -10000（主题/抽屉竞态）：强制露出 + 重校 bounds
        if (st === "loaded" || st === "loading" || st === "error") {
          tg.setVisible(true);
          syncNativeBounds(true);
        }
      });
    };
    tick();
    const timer = window.setInterval(tick, 4000);
    return () => window.clearInterval(timer);
  }, [tg, envId, persistKey, viewVisible, ensureNativeView, syncNativeBounds, archiveHint?.message]);

  // 主题切换等导致 guest crash 后：自动 openEnvironment 重建（纯 reload 无效）
  useEffect(() => {
    if (!tg || !envId || !persistKey) return;
    if (status.state !== "crashed") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (cancelled) return;
        setStatus((s) => ({ ...s, state: "loading" }));
        setArchiveHint({ message: "Telegram 视图异常，正在自动重建…" });
        const token = apiClient.tokens.getAccess() || undefined;
        const opened = await tg.openEnvironment(getOpenEnvPayload(token));
        if (cancelled) return;
        if (opened?.opened) {
          resetBoundsCache();
          if (viewVisible) {
            tg.setVisible(true);
            syncNativeBounds(true);
          }
          setStatus(await tg.getStatus());
          setArchiveHint(null);
          void safety.refreshSafety();
        } else {
          setStatus((s) => ({ ...s, state: "error", errorDesc: opened?.error || "open_failed" }));
          setArchiveHint({
            message: `自动重建失败：${opened?.error || "open_failed"}。请点「重新加载」。`
          });
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // 仅在 crashed 时尝试重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tg, envId, persistKey, status.state, viewVisible]);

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

  /** 查看协议号：以后端 partition_random_key 为准上传并展示。 */
  const viewProtocolCode = useCallback(async () => {
    if (!tg?.syncPartitionSnapshot) {
      setShowProtocolModal(true);
      setProtocolModalPhase("error");
      setPartitionSnapshotError("desktop_bridge_unavailable");
      return;
    }
    setShowProtocolModal(true);
    setProtocolModalPhase("uploading");
    setPartitionSnapshotState("uploading");
    setPartitionSnapshotError(null);
    setBackendProtocolCode("");
    try {
      const backendKey = await resolveBackendPartitionRandomKey(accountEnvId, persistKey);
      setBackendProtocolCode(backendKey);
      const result = await tg.syncPartitionSnapshot({
        ...snapshotPayload,
        partition_persist_key: persistNameFromPartitionRandomKey(backendKey, "telegram"),
        access_token: apiClient.tokens.getAccess() || undefined,
        api_base_url: archiveApiBaseUrl()
      });
      if (!result?.ok) throw new Error(result?.error || "remote_upload_failed");
      setPartitionSnapshotState("synced");
      setProtocolModalPhase("success");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "ipc_exception";
      setPartitionSnapshotState("upload_failed");
      setPartitionSnapshotError(reason);
      setProtocolModalPhase("error");
    } finally {
      try {
        await tg.openEnvironment(getOpenEnvPayload(apiClient.tokens.getAccess() || undefined));
      } catch {
        /* reopen best-effort */
      }
    }
  }, [tg, accountEnvId, persistKey, snapshotPayload, getOpenEnvPayload]);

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
      setStatus((s) => ({ ...s, state: "loading" }));
      setArchiveHint({ message: "正在重新加载 Telegram…" });
      tg.setVisible(true);
      resetBoundsCache();
      syncNativeBounds(true);

      // 先取状态：若已 crashed / disabled，直接 ensure 重建，不再走 reload
      const cur = await tg.getStatus().catch(() => null);
      const curState = cur && typeof cur === "object" ? (cur as { state?: string }).state : undefined;
      if (curState === "crashed" || curState === "disabled") {
        ensureNativeView();
        window.setTimeout(() => void tg.getStatus().then(setStatus), 600);
        return;
      }

      let out = await tg.reload();
      // 视图已被销毁（主题切换 / render-process-gone）：必须重建
      if (!out?.ok) {
        const token = apiClient.tokens.getAccess() || undefined;
        const ensureFn = tg.ensure;
        const opened = ensureFn
          ? await ensureFn(getOpenEnvPayload(token)).catch(() => undefined)
          : await tg.openEnvironment(getOpenEnvPayload(token));
        const ok = ensureFn
          ? Boolean((opened as { ok?: boolean } | undefined)?.ok)
          : Boolean((opened as { opened?: boolean } | undefined)?.opened);
        if (ok) {
          out = { ok: true };
          resetBoundsCache();
          tg.setVisible(true);
          syncNativeBounds(true);
          setArchiveHint(null);
        } else {
          const err = (opened as { error?: string } | undefined)?.error || "open_failed";
          setStatus((s) => ({ ...s, state: "error", errorDesc: err }));
          setArchiveHint({
            message: `Telegram 视图已失效，重建失败：${err}。请切换会话后再试。`
          });
        }
      }
      void tg.getStatus().then(setStatus);
      window.setTimeout(() => {
        tg.setVisible(true);
        resetBoundsCache();
        syncNativeBounds(true);
        void tg.getStatus().then(setStatus);
        void safety.refreshSafety();
        void safety.refreshArchiveTrace();
      }, 400);
      if (out && typeof out === "object" && (out as { ok?: boolean }).ok === false) {
        setArchiveHint({
          message: "重新加载失败：Telegram 视图未就绪。请切换到其它会话再切回来，或点击重新加载重试。"
        });
      } else if (out?.ok) {
        setArchiveHint(null);
      }
    })();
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
            tgReady={Boolean(tg)}
            protocolSyncing={protocolSyncing}
            importBusy={importBusy}
            onExitExpand={onExitExpand}
            onReload={reloadTg}
            onViewProtocol={() => void viewProtocolCode()}
            onImportBundle={() => void importPartitionSnapshotNow()}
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
          tgReady={Boolean(tg)}
          protocolSyncing={protocolSyncing}
          importBusy={importBusy}
          onExitExpand={onExitExpand}
          onReload={reloadTg}
          onViewProtocol={() => void viewProtocolCode()}
          onImportBundle={() => void importPartitionSnapshotNow()}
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
        phase={protocolModalPhase}
        protocolCode={backendProtocolCode}
        error={partitionSnapshotError}
        onClose={() => setShowProtocolModal(false)}
        onRetry={() => void viewProtocolCode()}
      />
    </div>
  );
};
