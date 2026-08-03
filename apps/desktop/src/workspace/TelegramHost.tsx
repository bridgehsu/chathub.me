/**
 * Telegram Web 宿主（Phase 1–3）：登录分区、归档启动、Presence 随归档起。
 * 布局/CSS 与 WhatsAppHost 共用 `.hx-wa` / `.hx-wa__region`，否则占位高度为 0、原生视图不可见。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Badge, Alert } from "@hx/ui";
import type { AuthUser } from "../api/types";
import { apiClient } from "../api/apiClient";
import type { FingerprintConfig, ProxyConfig } from "../api/sessionEnvApi";
import { resolveElectronApiBaseUrl } from "../api/resolveApiBaseUrl";

type TgStatus = {
  state: string;
  urlHost: string;
  title: string;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  platform?: string;
};

type ArchiveTraceStatus = {
  enabled?: boolean;
  installed?: boolean;
  last_error?: string | null;
  captured_message_count?: number;
  synced_message_count?: number;
  synced_operation_count?: number;
  failed_sync_count?: number;
};

const STATE_LABEL: Record<string, string> = {
  disabled: "未启用",
  loading: "加载中",
  loaded: "已加载",
  error: "网络/加载错误",
  crashed: "页面崩溃"
};
const STATE_TONE: Record<string, "neutral" | "info" | "success" | "warning" | "danger"> = {
  disabled: "neutral",
  loading: "info",
  loaded: "success",
  error: "danger",
  crashed: "danger"
};

function archiveApiBaseUrl(): string {
  return resolveElectronApiBaseUrl();
}

export interface TelegramHostProps {
  active: boolean;
  expanded?: boolean;
  onExitExpand?: () => void;
  user: AuthUser;
  accountEnvId: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  backendOnline: boolean;
}

export function TelegramHost({
  active,
  expanded = false,
  onExitExpand,
  user,
  accountEnvId,
  fingerprint,
  proxy,
  backendOnline
}: TelegramHostProps) {
  const regionRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(active);
  const lastBoundsRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const [status, setStatus] = useState<TgStatus>({ state: "disabled", urlHost: "", title: "" });
  const [archiveTrace, setArchiveTrace] = useState<ArchiveTraceStatus | null>(null);
  const [archiveHint, setArchiveHint] = useState<string | null>(null);
  const tg = window.hx?.tg;

  const syncNativeBounds = useCallback(
    (force = false) => {
      if (!tg) return;
      if (!visibleRef.current) return;
      const el = regionRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const next = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.max(0, Math.round(r.width)),
        height: Math.max(0, Math.round(r.height))
      };
      if (next.width < 32 || next.height < 32) return;
      const prev = lastBoundsRef.current;
      if (
        !force &&
        prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height
      ) {
        return;
      }
      lastBoundsRef.current = next;
      tg.setBounds(next);
    },
    [tg]
  );

  useLayoutEffect(() => {
    visibleRef.current = active;
  }, [active]);

  const fingerprintKey = fingerprint
    ? `${fingerprint.enabled}|${fingerprint.os}|${fingerprint.user_agent}|${fingerprint.webrtc}|${fingerprint.bluetooth}`
    : "none";
  const proxyKey = proxy
    ? `${proxy.enabled}|${proxy.type}|${proxy.host}|${proxy.port}|${proxy.username || ""}`
    : "off";

  useEffect(() => {
    if (!tg || !accountEnvId) return;
    let cancelled = false;

    const startArchive = async (reason: string) => {
      const accessToken = apiClient.tokens.getAccess();
      if (!accessToken || !tg.archiveTrace) {
        if (!cancelled) setArchiveHint("未登录或归档桥不可用");
        return;
      }
      const envId = (accountEnvId || "").trim() || "default";
      await window.hx?.auth?.syncAccessToken?.(accessToken, reason);
      // 接管心跳与归档解耦：先上报 TG 在线，再尝试归档
      void tg.presence?.start?.({
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      });
      const traceResult = await tg.archiveTrace.start({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      });
      if (cancelled) return;
      const st = (traceResult as { status?: ArchiveTraceStatus }).status;
      if (st) setArchiveTrace(st);
      if ((traceResult as { ok?: boolean }).ok) setArchiveHint(null);
      else setArchiveHint((traceResult as { error?: string }).error || "归档启动失败");
    };

    void (async () => {
      // 切到 TG 前先藏 WA，避免叠层
      window.hx?.wa?.setVisible?.(false);
      const opened = await tg.openEnvironment({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: accountEnvId,
        access_token: apiClient.tokens.getAccess() || undefined,
        api_base_url: resolveElectronApiBaseUrl(),
        fingerprint: fingerprint as object | undefined,
        proxy: proxy as object | undefined
      });
      if (cancelled) return;
      if (!opened.opened) {
        setStatus((s) => ({ ...s, state: "error", errorDesc: opened.error || "open_failed" }));
        setArchiveHint("Telegram 环境打开失败，归档无法启动");
        return;
      }
      lastBoundsRef.current = null;
      tg.setVisible(visibleRef.current);
      if (!visibleRef.current) {
        tg.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      } else {
        syncNativeBounds(true);
        requestAnimationFrame(() => {
          if (!visibleRef.current) return;
          syncNativeBounds(true);
        });
        window.setTimeout(() => {
          if (!visibleRef.current) return;
          syncNativeBounds(true);
        }, 50);
        window.setTimeout(() => {
          if (!visibleRef.current) return;
          syncNativeBounds(true);
        }, 150);
      }
      setStatus(await tg.getStatus());
      await startArchive("tg_archive_trace_start");
    })();

    const poll = window.setInterval(() => {
      if (cancelled || !tg.archiveTrace) return;
      void tg.archiveTrace.status().then(async (s) => {
        const st = (s as { status?: ArchiveTraceStatus }).status;
        if (st) setArchiveTrace(st);
        if (st?.enabled && st?.installed) {
          setArchiveHint(null);
          return;
        }
        await startArchive("tg_archive_trace_poll");
      });
    }, 2000);

    const syncToken = () => {
      const token = apiClient.tokens.getAccess();
      if (token) void window.hx?.auth?.syncAccessToken?.(token, "periodic");
    };
    syncToken();
    const tokenPoll = window.setInterval(syncToken, 20_000);

    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearInterval(tokenPoll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fingerprint/proxy 用摘要键
  }, [tg, user.tenant_id, user.user_id, user.role, accountEnvId, fingerprintKey, proxyKey, syncNativeBounds]);

  useEffect(() => {
    if (!tg) return;
    return tg.onStatus((s) => setStatus(s));
  }, [tg]);

  useEffect(() => {
    if (!tg) return;
    tg.setVisible(active);
    if (!active) {
      lastBoundsRef.current = null;
      tg.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
    } else {
      syncNativeBounds(true);
      requestAnimationFrame(() => syncNativeBounds(true));
    }
  }, [active, tg, syncNativeBounds]);

  useEffect(() => {
    if (!active || !tg) return;
    const el = regionRef.current;
    if (!el) return;
    const onResize = () => syncNativeBounds();
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    window.addEventListener("resize", onResize);
    syncNativeBounds(true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [active, tg, syncNativeBounds]);

  if (!tg) {
    return (
      <div className="hx-wa hx-wa--empty">
        <Alert tone="warning">Telegram 桥未就绪（需 Electron 桌面端）</Alert>
      </div>
    );
  }

  return (
    <div className={["hx-wa", expanded ? "hx-wa--expanded" : ""].filter(Boolean).join(" ")}>
      <div className="hx-wa__bar">
        <Badge tone={STATE_TONE[status.state] || "neutral"}>{STATE_LABEL[status.state] || status.state}</Badge>
        <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
          归档 {archiveTrace?.enabled ? "开" : "关"}
        </Badge>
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
        <Button
          variant="secondary"
          onClick={() => {
            tg.reload();
            void tg.getStatus().then(setStatus);
            window.setTimeout(() => syncNativeBounds(true), 200);
          }}
        >
          重新加载
        </Button>
      </div>
      {status.state === "error" ? (
        <Alert tone="danger">
          Telegram 加载失败{status.errorDesc ? `：${status.errorDesc}` : ""}。可点「重新加载」或检查网络/代理。
        </Alert>
      ) : null}
      {archiveHint ? <Alert tone="warning">{archiveHint}</Alert> : null}
      <div ref={regionRef} className="hx-wa__region" aria-label="Telegram Web 容器">
        {!active ? (
          <div className="hx-wa__placeholder">Telegram 视图已隐藏（弹层打开中）</div>
        ) : status.state === "loading" || status.state === "disabled" ? (
          <div className="hx-wa__placeholder">正在加载 Telegram Web…</div>
        ) : null}
      </div>
      <p className="hx-wa__meta" style={{ padding: "6px 12px", margin: 0 }}>
        Phase 3：入站译 · 译发/拦截 · 归档 · Presence/接管遮罩 · 媒体点译 · 素材/TTS 发 TG
      </p>
    </div>
  );
}
