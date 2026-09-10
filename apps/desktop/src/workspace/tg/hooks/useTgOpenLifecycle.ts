import { t } from "../../../i18n/t";
import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { AuthUser } from "../../../api/types";
import { apiClient } from "../../../api/apiClient";
import { patchSessionEnvironment } from "../../../api/sessionEnvApi";
import { isAccountEnvCached, showArchiveSyncToast } from "../../archiveHintUx";
import { applyTgArchiveStartResult, archiveApiBaseUrl, scheduleBoundsRetries } from "../helpers";
import type { ArchiveTraceHint, ArchiveTraceStartResult, ArchiveTraceStatus, TgStatus } from "../types";

type TgBridge = NonNullable<Window["hx"]>["tg"];

export type TgOpenEnvPayload = {
  tenant_id: string;
  user_id: string;
  role?: string;
  account_env_id?: string;
  access_token?: string;
  api_base_url?: string;
  partition_persist_key?: string;
  fingerprint?: object;
  proxy?: object;
};

/** 打开环境 + 归档轮询 + Presence；打开成功后写 partition_random_key（不上传快照）。 */
export function useTgOpenLifecycle(opts: {
  tg: TgBridge | undefined;
  user: AuthUser;
  accountEnvId: string;
  envId: string;
  fingerprintKey: string;
  proxyKey: string;
  persistKey: string;
  getOpenEnvPayload: (accessToken?: string) => TgOpenEnvPayload;
  visibleRef: MutableRefObject<boolean>;
  syncNativeBounds: (force?: boolean) => void;
  resetBoundsCache: () => void;
  hideOffscreen: () => void;
  setStatus: Dispatch<SetStateAction<TgStatus>>;
  setArchiveTrace: Dispatch<SetStateAction<ArchiveTraceStatus | null>>;
  setArchiveHint: Dispatch<SetStateAction<ArchiveTraceHint | null>>;
  refreshSafety: () => Promise<void>;
}) {
  const {
    tg,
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
    refreshSafety
  } = opts;

  const getOpenEnvPayloadRef = useRef(getOpenEnvPayload);
  getOpenEnvPayloadRef.current = getOpenEnvPayload;
  const refreshSafetyRef = useRef(refreshSafety);
  refreshSafetyRef.current = refreshSafety;

  useEffect(() => {
    if (!tg || !accountEnvId) return;
    if (!persistKey) {
      setStatus({ state: "error", urlHost: "", title: "", errorDesc: "missing_partition_persist_key" });
      setArchiveHint({ message: t("缺少本机 partition 绑定，请重新创建 Telegram 会话") });
      return;
    }
    let cancelled = false;
    let emptyScanRescanned = false;
    void tg.translation?.clearToast?.();
    void window.hx?.wa?.translation?.clearToast?.();

    const startArchive = async (reason: string, quiet = false) => {
      // 弹层/抽屉期间故意隐藏原生层：此时 tg_view_not_ready 是预期，绝不能抬成 crashed 去 open 盖住 React 弹窗（TTS 等）
      if (!visibleRef.current) return;
      const accessToken = apiClient.tokens.getAccess();
      if (!accessToken || !tg.archiveTrace) {
        if (!cancelled && !quiet) setArchiveHint({ message: t("未登录或归档桥不可用") });
        return;
      }
      await window.hx?.auth?.syncAccessToken?.(accessToken, reason);
      void tg.presence?.start?.({
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      });
      const traceResult = (await tg.archiveTrace.start({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      })) as ArchiveTraceStartResult;
      if (!cancelled) applyTgArchiveStartResult(traceResult, setArchiveTrace, setArchiveHint, { quiet });
      if (
        !cancelled &&
        visibleRef.current &&
        !traceResult?.ok &&
        String(traceResult?.error || "").includes("tg_view_not_ready")
      ) {
        setStatus((s) => ({ ...s, state: "crashed" }));
      }
    };

    void (async () => {
      const likelyWarm = await isAccountEnvCached(tg, envId);
      if (!likelyWarm) {
        setStatus({ state: "loading", urlHost: "", title: "" });
        showArchiveSyncToast("telegram");
      } else {
        setArchiveHint(null);
      }

      const accessTokenForOpen = apiClient.tokens.getAccess() || "";
      if (accessTokenForOpen) {
        void window.hx?.auth?.syncAccessToken?.(accessTokenForOpen, "tg_open_environment");
      }

      window.hx?.wa?.setVisible?.(false);
      const opened = await tg.openEnvironment(getOpenEnvPayloadRef.current(accessTokenForOpen));
      if (cancelled) return;
      const warmSwitch = opened.reused === true || likelyWarm;

      if (!opened.opened) {
        setStatus((s) => ({ ...s, state: "error", errorDesc: opened.error || "open_failed" }));
        setArchiveHint({ message: t("Telegram 环境打开失败，归档无法启动") });
        return;
      }

      resetBoundsCache();
      tg.setVisible(visibleRef.current);
      if (visibleRef.current) {
        syncNativeBounds(true);
        requestAnimationFrame(() => {
          if (visibleRef.current) syncNativeBounds(true);
        });
        const clearRetries = scheduleBoundsRetries(
          () => syncNativeBounds(true),
          warmSwitch ? [80] : [200, 800],
          () => visibleRef.current
        );
        window.setTimeout(clearRetries, warmSwitch ? 200 : 900);
      } else {
        hideOffscreen();
      }
      setStatus(await tg.getStatus());
      await startArchive("tg_archive_trace_start", warmSwitch);
      void refreshSafetyRef.current();

      const randomKey = persistKey
        .replace(/^persist:/, "")
        .replace(/^hx-(?:whatsapp|telegram)-/, "")
        .trim()
        .toLowerCase();
      if (/^[a-f0-9]{32}$/.test(randomKey) && accountEnvId) {
        void patchSessionEnvironment(accountEnvId, { partition_random_key: randomKey }).catch(() => undefined);
      }
    })();

    const off = tg.onStatus((s) => {
      if (!cancelled) setStatus(s);
    });

    const poll = window.setInterval(() => {
      if (cancelled || !tg.archiveTrace) return;
      if (!visibleRef.current) return;
      void tg.archiveTrace.status().then(async (s) => {
        if (cancelled || !visibleRef.current || !s || typeof s !== "object") return;
        const st = s as ArchiveTraceStatus;
        setArchiveTrace(st);
        if (!st.enabled) {
          await startArchive("tg_archive_trace_poll", false);
        } else if (
          !emptyScanRescanned &&
          st.installed &&
          (st.last_scan_bubble_count ?? 0) === 0 &&
          (st.synced_message_count ?? 0) === 0 &&
          (st.captured_message_count ?? 0) === 0
        ) {
          emptyScanRescanned = true;
          await startArchive("tg_archive_trace_rescan", false);
        }
      });
      if (visibleRef.current) void refreshSafetyRef.current();
    }, 8000);

    const syncToken = () => {
      const token = apiClient.tokens.getAccess();
      if (token) void window.hx?.auth?.syncAccessToken?.(token, "tg_periodic");
    };
    syncToken();
    const tokenPoll = window.setInterval(syncToken, 20_000);
    const offStale = window.hx?.auth?.onTokenStale?.(syncToken);

    return () => {
      cancelled = true;
      off();
      window.clearInterval(poll);
      window.clearInterval(tokenPoll);
      offStale?.();
    };
  }, [
    tg,
    accountEnvId,
    envId,
    user.tenant_id,
    user.user_id,
    user.role,
    fingerprintKey,
    proxyKey,
    persistKey,
    visibleRef,
    syncNativeBounds,
    resetBoundsCache,
    hideOffscreen,
    setStatus,
    setArchiveTrace,
    setArchiveHint
  ]);
}
