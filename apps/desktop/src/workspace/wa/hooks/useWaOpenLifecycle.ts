import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { AuthUser } from "../../../api/types";
import { apiClient } from "../../../api/apiClient";
import { patchSessionEnvironment } from "../../../api/sessionEnvApi";
import { applyArchiveStartResult, archiveApiBaseUrl, scheduleBoundsRetries } from "../helpers";
import type { ArchiveTraceHint, ArchiveTraceStartResult, ArchiveTraceStatus, WaStatus } from "../types";

type WaBridge = NonNullable<Window["hx"]>["wa"];

export type WaOpenEnvPayload = {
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

/** 打开环境 + 归档轮询 + access token 同步。 */
export function useWaOpenLifecycle(opts: {
  wa: WaBridge | undefined;
  user: AuthUser;
  accountEnvId: string;
  envId: string;
  fingerprintKey: string;
  proxyKey: string;
  persistKey: string;
  getOpenEnvPayload: (accessToken?: string) => WaOpenEnvPayload;
  visibleRef: MutableRefObject<boolean>;
  syncNativeBounds: (force?: boolean) => void;
  resetBoundsCache: () => void;
  hideOffscreen: () => void;
  setStatus: Dispatch<SetStateAction<WaStatus>>;
  setArchiveTrace: Dispatch<SetStateAction<ArchiveTraceStatus | null>>;
  setArchiveHint: Dispatch<SetStateAction<ArchiveTraceHint | null>>;
}) {
  const {
    wa,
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
  } = opts;

  const getOpenEnvPayloadRef = useRef(getOpenEnvPayload);
  getOpenEnvPayloadRef.current = getOpenEnvPayload;

  useEffect(() => {
    if (!wa) return;
    let cancelled = false;
    setStatus({ state: "loading", urlHost: "", title: "" });
    setArchiveHint({ message: "正在打开环境并准备启动归档…" });

    const startArchive = async (reason: string) => {
      const accessToken = apiClient.tokens.getAccess();
      if (!accessToken) {
        if (!cancelled) setArchiveHint({ message: "未登录或缺少 access token，无法启动归档" });
        return null;
      }
      await window.hx?.auth?.syncAccessToken?.(accessToken, reason);
      const traceResult = (await wa.archiveTrace.start({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      })) as ArchiveTraceStartResult;
      if (!cancelled) applyArchiveStartResult(traceResult, setArchiveTrace, setArchiveHint);
      return traceResult;
    };

    const accessTokenForOpen = apiClient.tokens.getAccess() || "";
    if (accessTokenForOpen) {
      void window.hx?.auth?.syncAccessToken?.(accessTokenForOpen, "open_environment");
    }

    void wa.openEnvironment(getOpenEnvPayloadRef.current(accessTokenForOpen)).then(async (res) => {
      if (cancelled) return;
      if (!res.opened) {
        setStatus({ state: "error", urlHost: "", title: "" });
        setArchiveHint({ message: "WhatsApp 环境打开失败，归档无法启动" });
        return;
      }
      const nativeVisible = visibleRef.current;
      resetBoundsCache();
      wa.setVisible(nativeVisible);
      if (nativeVisible) {
        syncNativeBounds(true);
        requestAnimationFrame(() => {
          if (visibleRef.current) syncNativeBounds(true);
        });
        const clearRetries = scheduleBoundsRetries(
          () => syncNativeBounds(true),
          [50, 150],
          () => visibleRef.current
        );
        // openEnvironment then 链不持有 cleanup；短延迟后自行失效即可
        window.setTimeout(clearRetries, 400);
      } else {
        hideOffscreen();
      }
      setStatus(await wa.getStatus());
      await startArchive("archive_trace_start");

      // WebUI 打开成功：写入 account_envs.partition_random_key，并立即上传一次快照。
      const randomKey = persistKey
        .replace(/^persist:/, "")
        .replace(/^hx-(?:whatsapp|telegram)-/, "")
        .trim()
        .toLowerCase();
      if (/^[a-f0-9]{32}$/.test(randomKey) && accountEnvId) {
        void patchSessionEnvironment(accountEnvId, { partition_random_key: randomKey }).catch(() => undefined);
        const token = apiClient.tokens.getAccess() || accessTokenForOpen;
        if (wa.syncPartitionSnapshot && token) {
          void wa
            .syncPartitionSnapshot({
              tenant_id: user.tenant_id,
              user_id: user.user_id,
              account_env_id: accountEnvId,
              partition_persist_key: persistKey.replace(/^persist:/, ""),
              access_token: token,
              api_base_url: archiveApiBaseUrl(),
              platform: "wa"
            })
            .catch(() => undefined);
        }
      }
    });

    const poll = window.setInterval(() => {
      if (cancelled) return;
      void wa.archiveTrace.status().then(async (s) => {
        const traceStatus = (s as { status?: ArchiveTraceStatus }).status;
        if (traceStatus) setArchiveTrace(traceStatus);
        if (traceStatus?.installed && traceStatus?.enabled) {
          setArchiveHint(null);
          return;
        }
        await startArchive("archive_trace_poll");
      });
    }, 2000);

    const syncToken = () => {
      const token = apiClient.tokens.getAccess();
      if (token) void window.hx?.auth?.syncAccessToken?.(token, "periodic");
    };
    syncToken();
    const tokenPoll = window.setInterval(syncToken, 20_000);
    const offStale = window.hx?.auth?.onTokenStale?.(syncToken);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearInterval(tokenPoll);
      offStale?.();
    };
    // fingerprint / persistKey 通过 digest 触发；同内容不同引用不重复 openEnvironment
  }, [
    wa,
    user.tenant_id,
    user.user_id,
    user.role,
    accountEnvId,
    envId,
    fingerprintKey,
    proxyKey,
    persistKey,
    syncNativeBounds,
    resetBoundsCache,
    hideOffscreen,
    visibleRef,
    setStatus,
    setArchiveTrace,
    setArchiveHint
  ]);
}
