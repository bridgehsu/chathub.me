import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Badge, Alert, Modal } from "@hx/ui";
import type { AuthUser, Role } from "../api/types";
import { desktopCapabilities } from "../auth/rbac";
import { apiClient } from "../api/apiClient";
import type { FingerprintConfig, FingerprintSnapshot, ProxyConfig, ProtocolConfig } from "../api/sessionEnvApi";
import { resolveElectronApiBaseUrl } from "../api/resolveApiBaseUrl";

type FingerprintProbe = {
  ok: boolean;
  probed_at?: string;
  user_agent?: string;
  platform?: string;
  language?: string;
  languages?: string[];
  hardware_concurrency?: number | null;
  device_memory?: number | null;
  do_not_track?: string | null;
  webgl_vendor?: string | null;
  webgl_renderer?: string | null;
  webgpu?: string;
  speech_voices_count?: number | null;
  battery?: { charging: boolean | null; level: number | null } | null;
  screen?: { width: number; height: number; color_depth: number; device_pixel_ratio: number };
  timezone?: string;
  hx_webrtc_marker?: string | null;
  hx_privacy_marker?: string | null;
  client_rect_sample?: { width: number; height: number } | null;
  network?: {
    ip?: string | null;
    country?: string | null;
    region?: string | null;
    city?: string | null;
    org?: string | null;
    timezone?: string | null;
    fetch_error?: string;
  } | null;
  error?: string;
};
type WaStatus = {
  state: string;
  urlHost: string;
  title: string;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  fingerprint_runtime?: FingerprintRuntimeStatus | null;
};

type FingerprintRuntimeStatus = {
  applied_at: string;
  partition_hash: string;
  config_digest: string;
  enabled: boolean;
  ua_applied: string;
  bluetooth_policy: "block" | "allow";
  webrtc_policy: "disable" | "replace" | "passthrough";
  privacy_injection?: boolean;
  permission_handler: true;
  rebuild_required: boolean;
  last_error?: string;
};
type ArchiveTraceStatus = {
  enabled?: boolean;
  installed?: boolean;
  last_error?: string | null;
  captured_message_count?: number;
  synced_message_count?: number;
  synced_operation_count?: number;
  synced_group_count?: number;
  failed_sync_count?: number;
};
type ArchiveTraceHint = {
  deferred?: boolean;
  reason?: string;
  message?: string;
};

type ArchiveTraceStartResult = {
  ok?: boolean;
  deferred?: boolean;
  reason?: string;
  error?: string;
  missing?: string[];
  status?: ArchiveTraceStatus;
};

function applyArchiveStartResult(
  result: ArchiveTraceStartResult | null | undefined,
  setArchiveTrace: (s: ArchiveTraceStatus) => void,
  setArchiveHint: (h: ArchiveTraceHint | null) => void
): void {
  const next = result?.status;
  if (next) setArchiveTrace(next);
  const deferred = result?.deferred === true;
  const reason = String(result?.reason || "");
  const err = String(result?.error || "");
  const missing = Array.isArray(result?.missing) ? result!.missing! : [];
  if (next?.enabled && next?.installed) {
    // 成功注入后不弹提示，状态徽章已足够
    setArchiveHint(null);
    return;
  }
  if (err === "invalid_archive_trace_config" || missing.length > 0) {
    setArchiveHint({
      message: `启动失败：配置不完整${missing.length ? `（缺 ${missing.join(", ")}）` : ""}，请重新登录后再试`
    });
    return;
  }
  if (deferred || reason === "waiting_whatsapp_session") {
    setArchiveHint({
      deferred: true,
      reason: reason || "waiting_whatsapp_session",
      message: "已请求启动，等待 WhatsApp 会话就绪后会自动注入（请确认已登录且左侧聊天列表已出现）"
    });
    return;
  }
  if (err) {
    setArchiveHint({ message: `启动失败：${err}` });
    return;
  }
  if (!next?.enabled) {
    setArchiveHint({ message: "归档尚未启动，将自动重试" });
  }
}

const WEBRTC_LABEL: Record<string, string> = {
  disable: "WebRTC 禁用",
  replace: "WebRTC 替换",
  passthrough: "WebRTC 真实"
};

function formatAppliedAt(iso?: string): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "—";
  }
}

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
  backendOnline: boolean;
  onOpenTts: () => void;
  onOpenVoiceSample?: () => void;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
  onFingerprintSnapshot?: (snapshot: FingerprintSnapshot) => void;
}

/** WhatsApp WebContentsView 宿主（M2.1/M2.3/M2.4）：控制条 + 预留区域 + bounds/visible 同步 + 状态 + 只读诊断。
 * 红线：不改 DOM、不翻译、不脱敏、无发送；诊断为只读计数。 */
export function WhatsAppHost({
  active,
  expanded = false,
  onExitExpand,
  role,
  user,
  accountEnvId,
  fingerprint,
  proxy,
  protocol,
  backendOnline,
  onOpenTts,
  onOpenVoiceSample,
  onPermissionDenied,
  onFingerprintSnapshot
}: WhatsAppHostProps) {
  const caps = desktopCapabilities(role);
  const regionRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<WaStatus>({ state: "loading", urlHost: "", title: "" });
  const [diag, setDiag] = useState<unknown>(null);
  const [archiveTrace, setArchiveTrace] = useState<ArchiveTraceStatus | null>(null);
  const [archiveHint, setArchiveHint] = useState<ArchiveTraceHint | null>(null);
  const [archiveRefreshing, setArchiveRefreshing] = useState(false);
  const [showDiag, setShowDiag] = useState(
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("diag")
  );
  /** 工具条手风琴：默认收起，给 WhatsApp 更大可视区域 */
  const [toolsOpen, setToolsOpen] = useState(false);
  const [expandEdgeHot, setExpandEdgeHot] = useState(false);
  const [showExpandTip, setShowExpandTip] = useState(false);
  const [probeOpen, setProbeOpen] = useState(false);
  const [probeLoading, setProbeLoading] = useState(false);
  const [probe, setProbe] = useState<FingerprintProbe | null>(null);
  const snapshotCaptureRef = useRef<string | null>(null);
  const wa = typeof window !== "undefined" ? window.hx?.wa : undefined;

  const [showProtocolModal, setShowProtocolModal] = useState(false);
  const [partitionSnapshotState, setPartitionSnapshotState] = useState<string | null>(null);
  const [partitionSnapshotError, setPartitionSnapshotError] = useState<string | null>(null);
  const [guard, setGuard] = useState<SendGuardStatus | null>(null);
  const [guardDiag, setGuardDiag] = useState<unknown>(null);
  // WebContentsView 是原生层，会盖住 React 弹窗；抽屉/诊断等覆盖层打开时必须隐藏它。
  // 工具手风琴只压缩 region 高度，保持 WA 可见，靠 bounds 同步避免白块。
  const nativeViewVisible = active && !showDiag && !probeOpen && !showProtocolModal;
  const visibleRef = useRef(nativeViewVisible);
  visibleRef.current = nativeViewVisible;
  const lastBoundsRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const syncNativeBounds = useCallback((force = false) => {
    if (!wa) return;
    // 抽屉/弹层隐藏期间禁止写正尺寸 bounds，否则会把 WA 再次撑出来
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
      !force
      && prev
      && prev.x === next.x
      && prev.y === next.y
      && prev.width === next.width
      && prev.height === next.height
    ) {
      return;
    }
    lastBoundsRef.current = next;
    wa.setBounds(next);
  }, [wa]);

  // 仅用 ref 读最新可见性，避免把 active/覆盖层状态放进 openEnvironment 依赖：
  // 否则抽屉/内聊开关会反复 activate（主进程强制 setVisible(true)），盖住 React，也干扰「重新加载」。
  // 用稳定摘要作依赖，避免 fingerprint 对象引用变化反复 openEnvironment / 重建视图
  const fingerprintKey = fingerprint
    ? [
        fingerprint.enabled === false ? "0" : "1",
        fingerprint.os || "",
        fingerprint.user_agent || "",
        fingerprint.bluetooth || "",
        fingerprint.webrtc || "",
        fingerprint.cpu_cores || "",
        fingerprint.memory || "",
        fingerprint.webgl_metadata || "",
        fingerprint.webgpu || "",
        fingerprint.webgl_image || "",
        fingerprint.speech_voices || "",
        fingerprint.battery || "",
        fingerprint.do_not_track || "",
        fingerprint.client_rects || "",
        fingerprint.port_scan_protection || "",
        fingerprint.allowed_port_range || "",
        JSON.stringify(fingerprint.snapshot || {})
      ].join("|")
    : "";
  const proxyKey = proxy
    ? [proxy.enabled ? "1" : "0", proxy.type || "", proxy.host || "", proxy.port || "", proxy.username || ""].join("|")
    : "";
  const protocolKey = protocol?.protocol_code || "";

  useEffect(() => wa?.onPartitionSnapshotStatus?.((value) => { setPartitionSnapshotState(value.state); setPartitionSnapshotError((value as { reason?: string }).reason || null); }), [wa]);

  useEffect(() => {
    if (!wa?.syncLoginState || !protocolKey) return;
    const token = apiClient.tokens.getAccess();
    if (!token) return;
    const sync = () => void wa.syncLoginState({
      tenant_id: user.tenant_id, user_id: user.user_id, account_env_id: accountEnvId,
      access_token: token, api_base_url: archiveApiBaseUrl(), protocol_account_id: protocolKey
    });
    const initial = window.setTimeout(sync, 8_000);
    const timer = window.setInterval(sync, 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [wa, user.tenant_id, user.user_id, accountEnvId, protocolKey]);

  const syncPartitionSnapshotNow = useCallback(() => {
    const token = apiClient.tokens.getAccess();
    if (!wa?.syncPartitionSnapshot || !protocolKey || !token) { setPartitionSnapshotState("upload_failed"); return; }
    setPartitionSnapshotState("uploading");
    void wa.syncPartitionSnapshot({ tenant_id: user.tenant_id, user_id: user.user_id, account_env_id: accountEnvId, access_token: token, api_base_url: archiveApiBaseUrl(), protocol_account_id: protocolKey })
      .then((result) => { if (!result?.ok) { const error = result?.error || "snapshot_upload_failed"; setPartitionSnapshotState("upload_failed"); setPartitionSnapshotError(error); window.alert(`环境快照上传失败：${error}`); } })
      .catch(() => { setPartitionSnapshotState("upload_failed"); setPartitionSnapshotError("ipc_exception"); window.alert("环境快照上传失败：IPC 调用异常"); });
  }, [wa, user.tenant_id, user.user_id, accountEnvId, protocolKey]);

  useEffect(() => {
    if (!wa?.syncPartitionSnapshot || !protocolKey) return;
    const token = apiClient.tokens.getAccess(); if (!token) return;
    const sync = () => {
      setPartitionSnapshotState("uploading");
      void wa.syncPartitionSnapshot({ tenant_id: user.tenant_id, user_id: user.user_id, account_env_id: accountEnvId, access_token: token, api_base_url: archiveApiBaseUrl(), protocol_account_id: protocolKey })
      .then((result) => { if (!result?.ok) { setPartitionSnapshotState("upload_failed"); window.alert(`环境快照上传失败：${result?.error || "unknown_error"}`); } })
      .catch(() => { setPartitionSnapshotState("upload_failed"); window.alert("环境快照上传失败：IPC 调用异常"); });
    };
    const initial = window.setTimeout(sync, 20_000); const timer = window.setInterval(sync, 5 * 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [wa, user.tenant_id, user.user_id, accountEnvId, protocolKey]);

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
      const envId = (accountEnvId || "").trim() || "default";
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
    const envIdForOpen = (accountEnvId || "").trim() || "default";
    if (accessTokenForOpen) {
      void window.hx?.auth?.syncAccessToken?.(accessTokenForOpen, "open_environment");
    }

    const protocolCode = protocol?.protocol_code || "";
    void wa.openEnvironment({
      tenant_id: user.tenant_id,
      user_id: user.user_id,
      role: user.role,
      account_env_id: envIdForOpen,
      access_token: accessTokenForOpen || undefined,
      api_base_url: archiveApiBaseUrl(),
      protocol_account_id: protocolCode || undefined,
      fingerprint,
      proxy
    }).then(async (res) => {
      if (cancelled) return;
      if (!res.opened) {
        setStatus({ state: "error", urlHost: "", title: "" });
        setArchiveHint({ message: "WhatsApp 环境打开失败，归档无法启动" });
        return;
      }
      const nativeVisible = visibleRef.current;
      // 切环境后区域尺寸常不变，必须 force 写 bounds，否则新 view 仍停在屏幕外
      lastBoundsRef.current = null;
      wa.setVisible(nativeVisible);
      if (nativeVisible) {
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
      } else {
        // 交给主进程 hide（offscreen）；勿写正尺寸
        wa.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      }
      setStatus(await wa.getStatus());
      await startArchive("archive_trace_start");
    });
    // 登录 deferred / 页面 reload / 自动登录竞态后主进程会异步再 start，轮询把「已启动/已注入」刷到 UI；
    // 若仍未注入则主动再调 start（覆盖退出再登、默认环境漏注入）。
    const poll = window.setInterval(() => {
      if (cancelled) return;
      void wa.archiveTrace.status().then(async (s) => {
        const traceStatus = (s as { status?: ArchiveTraceStatus }).status;
        if (traceStatus) setArchiveTrace(traceStatus);
        const installed = Boolean(traceStatus?.installed && traceStatus?.enabled);
        if (installed) {
          setArchiveHint(null);
          return;
        }
        await startArchive("archive_trace_poll");
      });
    }, 2000);
    // 主进程心跳用静态 token，定时同步渲染进程当前 access，避免 401 失效
    const syncToken = () => {
      const token = apiClient.tokens.getAccess();
      if (token) void window.hx?.auth?.syncAccessToken?.(token, "periodic");
    };
    syncToken();
    const tokenPoll = window.setInterval(syncToken, 20_000);
    const offStale = window.hx?.auth?.onTokenStale?.(() => {
      syncToken();
    });
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearInterval(tokenPoll);
      offStale?.();
    };
    // fingerprint/protocol 仅通过 fingerprintKey/protocolKey 触发；同内容不同引用不重复 openEnvironment
  }, [wa, user.tenant_id, user.user_id, user.role, accountEnvId, fingerprintKey, proxyKey, protocolKey, syncNativeBounds]);

  const refreshGuard = async () => {
    if (!wa) return;
    const s = await wa.sendGuard.status();
    if (s && !("error" in s)) setGuard(s as SendGuardStatus);
  };
  const runGuardDiag = async () => {
    if (!wa) return;
    if (guardDiag != null) {
      setGuardDiag(null);
      return;
    }
    setGuardDiag(await wa.sendGuard.diag());
  };

  const [dlp, setDlp] = useState<RecentDlpStatus | null>(null);
  const refreshDlp = async () => {
    if (!wa) return;
    const s = await wa.recentDlp.status();
    if (s && !("error" in s)) setDlp(s as RecentDlpStatus);
  };
  const refreshArchiveTrace = async () => {
    if (!wa) return;
    setArchiveRefreshing(true);
    try {
      const accessToken = apiClient.tokens.getAccess();
      if (!accessToken) {
        const s = await wa.archiveTrace.status();
        const traceStatus = (s as { status?: ArchiveTraceStatus }).status;
        if (traceStatus) setArchiveTrace(traceStatus);
        setArchiveHint({ message: "未登录或缺少 access token，无法启动归档" });
        return;
      }
      const envId = (accountEnvId || "").trim() || "default";
      await window.hx?.auth?.syncAccessToken?.(accessToken, "archive_trace_refresh");
      const retry = (await wa.archiveTrace.start({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: envId,
        access_token: accessToken,
        api_base_url: archiveApiBaseUrl()
      })) as ArchiveTraceStartResult;
      applyArchiveStartResult(retry, setArchiveTrace, setArchiveHint);
    } finally {
      setArchiveRefreshing(false);
    }
  };
  const enableDlp = async () => {
    if (!wa) return;
    if (!window.confirm("仅在【测试会话】启用最近10条消息数字 DLP：检测到疑似敏感数字序列（手机号/银行卡/拆分号码等）将立即锁定会话、禁止输入与发送。不要在真实客户会话使用。确认？")) return;
    await wa.recentDlp.enable();
    await refreshDlp();
  };
  const disableDlp = async () => {
    if (!caps.canManageDlpRules) { await onPermissionDenied("DLP_DISABLE_DENIED"); return; }
    if (!wa) return; await wa.recentDlp.disable(); await refreshDlp();
  };
  const adminUnlockDlp = async () => {
    if (!caps.canAdminUnlock) { await onPermissionDenied("ADMIN_UNLOCK_DENIED"); return; }
    if (!wa) return;
    if (!window.confirm("以 Admin 身份解锁当前会话（dev-only）。解锁会重扫最近10条，风险仍在将被拒绝并重新锁定。确认？")) return;
    await wa.recentDlp.unlock("Admin");
    await refreshDlp();
  };
  const enableGuard = async () => {
    if (!wa) return;
    if (!window.confirm("仅在【测试会话】启用发送保护：\n· 一级/二级 DLP 规则：拦截并替换为 🔒（含后台配置的关键词）\n· 三级规则：只报警，不拦截发送\n· 内置敏感类型（手机号/邮箱等）同样替换\n不要在真实客户会话使用。确认？")) return;
    await wa.sendGuard.enable();
    await refreshGuard();
  };
  const disableGuard = async () => {
    if (!caps.canDisableSendGuard) { await onPermissionDenied("SEND_GUARD_DISABLE_DENIED"); return; }
    if (!wa) return; await wa.sendGuard.disable(); await refreshGuard();
  };
  const refreshGuardPolicies = async () => {
    if (!wa) return;
    await wa.sendGuard.refreshPolicies();
    await refreshGuard();
  };

  // 切会话环境：强制重同步 bounds（尺寸未变时也要写到新 WebContentsView）
  useLayoutEffect(() => {
    if (!wa || !nativeViewVisible) return;
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    const t = window.setTimeout(() => syncNativeBounds(true), 80);
    return () => window.clearTimeout(t);
  }, [accountEnvId, wa, nativeViewVisible, syncNativeBounds]);

  // 容器位置/可见性同步：显示 React 覆盖层时隐藏原生容器，让弹窗/面板可见。
  // useLayoutEffect：在浏览器绘制前同步，避免 Mac 上先画出一层「幽灵」WebContentsView。
  useLayoutEffect(() => {
    if (!wa) return;
    wa.setVisible(nativeViewVisible);
    if (!nativeViewVisible) {
      // 同步塌缩 bounds，避免仅 setVisible 时 Electron 仍按旧矩形合成
      lastBoundsRef.current = null;
      wa.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      return;
    }
    syncNativeBounds(true);
    const onWinResize = () => syncNativeBounds();
    const ro = new ResizeObserver(() => {
      syncNativeBounds();
    });
    if (regionRef.current) ro.observe(regionRef.current);
    window.addEventListener("resize", onWinResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onWinResize);
    };
  }, [wa, nativeViewVisible, accountEnvId, syncNativeBounds]);

  // 手风琴展开/收起：只改高度；布局前对齐一次 + 短延迟再对齐，避免多次晚到 resize 造成白块
  useLayoutEffect(() => {
    if (!wa || !nativeViewVisible) return;
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    const raf = requestAnimationFrame(() => {
      if (visibleRef.current) syncNativeBounds(true);
    });
    const t = window.setTimeout(() => {
      if (visibleRef.current) syncNativeBounds(true);
    }, 100);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [toolsOpen, expanded, expandEdgeHot, showExpandTip, wa, nativeViewVisible, syncNativeBounds]);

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

  // 新建/重建环境：页面加载后自动保存实际生效的只读指纹快照。
  useEffect(() => {
    const snapshot = fingerprint?.snapshot;
    if (!wa?.probeFingerprint || !snapshot || snapshot.status !== "pending") return;
    if (snapshotCaptureRef.current === snapshot.instance_id) return;
    snapshotCaptureRef.current = snapshot.instance_id;
    let cancelled = false;
    let timer: number | null = null;
    const finish = (next: FingerprintSnapshot) => {
      if (cancelled) return;
      onFingerprintSnapshot?.(next);
    };
    const capture = async (attempt: number) => {
      try {
        const result = await wa.probeFingerprint();
        if (cancelled) return;
        const probe = result as FingerprintProbe;
        if (!probe.ok) {
          if (attempt < 5) {
            timer = window.setTimeout(() => void capture(attempt + 1), 500);
            return;
          }
          finish({ ...snapshot, status: "failed", captured_at: new Date().toISOString(), error: probe.error || "probe_failed" });
          return;
        }
        const mismatch = (fingerprint.cpu_cores !== "system_default" && probe.hardware_concurrency !== fingerprint.cpu_cores)
          || (fingerprint.memory !== "system_default" && probe.device_memory !== fingerprint.memory)
          || (fingerprint.webgpu === "disabled" && probe.webgpu !== "absent");
        finish({
          ...snapshot, status: mismatch ? "mismatch" : "verified", captured_at: probe.probed_at || new Date().toISOString(),
          user_agent: probe.user_agent, platform: probe.platform, language: probe.language, languages: probe.languages, timezone: probe.timezone,
          hardware_concurrency: probe.hardware_concurrency, device_memory: probe.device_memory, webgl_vendor: probe.webgl_vendor,
          webgl_renderer: probe.webgl_renderer, webgpu: probe.webgpu === "present" || probe.webgpu === "absent" || probe.webgpu === "unknown" ? probe.webgpu : "unknown", do_not_track: probe.do_not_track, speech_voices_count: probe.speech_voices_count, battery: probe.battery, client_rect_sample: probe.client_rect_sample, screen: probe.screen
        });
      } catch (error) {
        if (cancelled) return;
        if (attempt < 5) {
          timer = window.setTimeout(() => void capture(attempt + 1), 500);
          return;
        }
        finish({ ...snapshot, status: "failed", captured_at: new Date().toISOString(), error: String(error).slice(0, 128) });
      }
    };
    timer = window.setTimeout(() => void capture(0), 600);
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      if (snapshotCaptureRef.current === snapshot.instance_id) snapshotCaptureRef.current = null;
    };
  }, [wa, fingerprint, onFingerprintSnapshot]);

  // 工具面板展开时轮询发送保护状态（药丸迁到 React 栏后需刷新计数）
  useEffect(() => {
    if (!wa || !toolsOpen) return;
    void refreshGuard();
    const t = window.setInterval(() => {
      void refreshGuard();
    }, 2000);
    return () => window.clearInterval(t);
  }, [wa, toolsOpen]);

  // ?diag：进入即自动运行一次只读诊断（便于截图）。
  useEffect(() => {
    if (showDiag && wa && diag === null) void wa.runDiagnostic().then(setDiag);
  }, [showDiag, wa, diag]);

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
      // 先让弹窗提交到 DOM，并等原生 WebContentsView 收起；否则首次点击可能与页面执行脚本竞争。
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      let result = await wa.probeFingerprint();
      // 页面刚导航/恢复时首次 executeJavaScript 可能暂不可用，自动短暂重试一次。
      if (result?.ok === false) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 180));
        result = await wa.probeFingerprint();
      }
      setProbe(result);
    } catch (e) {
      setProbe({ ok: false, error: String(e) });
    } finally {
      setProbeLoading(false);
    }
  };

  const hardwareExpectation = (setting: number | "system_default" | undefined, unit: string) => {
    return setting === "system_default" ? "系统默认值" : setting == null ? "—" : `手动选择 ${setting} ${unit}`;
  };
  const hardwareConsistency = (setting: number | "system_default" | undefined, actual: number | null | undefined) => {
    if (setting === "system_default") return "系统默认值（无需比对）";
    if (setting == null) return "未配置";
    return actual === setting ? "一致" : `不一致：期望 ${setting}，实际 ${actual ?? "—"}`;
  };

  const clearSession = async () => {
    if (!wa) return;
    if (!window.confirm("确认清除 WhatsApp 登录会话？清除后需重新扫码登录。")) return;
    const cleared = await wa.clearSession();
    // 清除后主进程会销毁 WebContents，需重新打开环境才能干净加载扫码页。
    if (cleared && (cleared as { cleared?: boolean }).cleared) {
      setStatus({ state: "loading", urlHost: "", title: "" });
      const res = await wa.openEnvironment({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: accountEnvId,
        protocol_account_id: protocol?.protocol_code || undefined,
        fingerprint,
        proxy
      });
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
    }
  };

  return (
    <div className={["hx-wa", expanded ? "hx-wa--expanded" : ""].filter(Boolean).join(" ")}>
      {expanded ? (
        <div
          className={[
            "hx-wa__expand-edge",
            expandEdgeHot ? "hx-wa__expand-edge--open" : "",
            showExpandTip ? "hx-wa__expand-edge--tip" : ""
          ]
            .filter(Boolean)
            .join(" ")}
          onMouseEnter={() => setExpandEdgeHot(true)}
          onMouseLeave={() => setExpandEdgeHot(false)}
        >
          {showExpandTip ? (
            <div className="hx-wa__expand-tip" role="status">
              若要退出全屏模式，请按 <span className="hx-wa__expand-tip__key">Esc</span>
            </div>
          ) : null}
          {expandEdgeHot && !showExpandTip ? (
            <button
              type="button"
              className="hx-wa__expand-close"
              title="退出全屏（Esc）"
              aria-label="退出全屏"
              onClick={() => onExitExpand?.()}
            >
              ×
            </button>
          ) : null}
        </div>
      ) : null}
      {!expanded ? (
      <>
      <div className="hx-wa__bar">
        <Badge tone={STATE_TONE[status.state] ?? "neutral"}>{STATE_LABEL[status.state] ?? status.state}</Badge>
        <Badge tone={role === "Admin" ? "success" : role === "Manager" ? "info" : "neutral"}>{role}</Badge>
        {protocolKey ? (
          <span style={{ display: "inline-flex", gap: "var(--hx-space-1)", alignItems: "center" }}><Badge tone={partitionSnapshotState?.includes("failed") ? "danger" : partitionSnapshotState === "synced" || partitionSnapshotState === "restored" ? "success" : "info"}>{{ uploading: "环境快照上传中", synced: "环境快照已同步", upload_failed: "环境快照上传失败", downloading: "环境快照下载中", restoring: "正在恢复环境", restored: "环境已恢复", restore_failed: "环境恢复失败" }[partitionSnapshotState || "pending"] || "环境快照待同步"}</Badge><Button variant="ghost" onClick={syncPartitionSnapshotNow}>立即同步</Button>{partitionSnapshotState?.includes("failed") && partitionSnapshotError ? <span style={{ color: "var(--hx-color-danger)", fontSize: "var(--hx-fs-12)" }}>{partitionSnapshotError}</span> : null}</span>
        ) : null}
        <span
          role="button"
          tabIndex={0}
          title="点击查看并复制协议号，可在新会话中复制该环境与本机登录态"
          style={{ cursor: "pointer" }}
          onClick={() => setShowProtocolModal(true)}
          onKeyDown={(e) => e.key === "Enter" && setShowProtocolModal(true)}
        >
          <Badge tone={protocol?.enabled ? "success" : "info"}>
            {protocol?.enabled ? "协议号 复用" : "协议号"}
          </Badge>
        </span>
        {status.fingerprint_runtime ? (
          <>
            <Badge tone={status.fingerprint_runtime.enabled ? "success" : "neutral"}>
              指纹 {status.fingerprint_runtime.enabled ? "开" : "关"}
            </Badge>
            <Badge tone={status.fingerprint_runtime.webrtc_policy === "passthrough" ? "neutral" : "info"}>
              {WEBRTC_LABEL[status.fingerprint_runtime.webrtc_policy] ?? status.fingerprint_runtime.webrtc_policy}
            </Badge>
            <Badge tone={status.fingerprint_runtime.bluetooth_policy === "block" ? "info" : "neutral"}>
              蓝牙 {status.fingerprint_runtime.bluetooth_policy === "block" ? "隐私" : "允许"}
            </Badge>
            <Badge tone={status.fingerprint_runtime.last_error ? "danger" : "neutral"}>
              应用 {formatAppliedAt(status.fingerprint_runtime.applied_at)}
            </Badge>
          </>
        ) : null}
        <div className="hx-wa__meta">
          <span>URL <b>{status.urlHost || "—"}</b></span>
          <span>标题 <b>{status.title || "—"}</b></span>
          {status.fingerprint_runtime?.last_error ? (
            <span style={{ color: "var(--hx-danger, #c0392b)" }}>
              指纹错误 <b>{status.fingerprint_runtime.last_error}</b>
            </span>
          ) : null}
        </div>
        <div className="hx-wa__spacer" />
        <Button
          variant="secondary"
          onClick={() => {
            if (!wa) return;
            setStatus((s) => ({ ...s, state: "loading" }));
            wa.reload();
            window.setTimeout(() => {
              void wa.getStatus().then(setStatus);
            }, 400);
          }}
        >
          重新加载
        </Button>
        <Button
          variant="secondary"
          onClick={() => void runFingerprintProbe()}
          disabled={!wa || probeLoading || status.state === "disabled" || status.state === "error"}
          title={
            !wa
              ? "WhatsApp 桥未就绪"
              : status.state === "disabled" || status.state === "error"
                ? "请先成功加载 WhatsApp 后再检测"
                : probeLoading
                  ? "检测中…"
                  : "检测当前环境实际指纹"
          }
        >
          {probeLoading ? "检测中…" : "指纹检测"}
        </Button>
        <Button variant={showDiag ? "primary" : "ghost"} onClick={showDiag ? () => setShowDiag(false) : runDiagnostic}>
          {showDiag ? "关闭诊断" : "运行诊断"}
        </Button>
        <Button variant="ghost" onClick={() => wa?.openDevTools()}>DevTools</Button>
        <Button variant="ghost" onClick={clearSession}>清除会话</Button>
      </div>

      <div className="hx-wa__accordion">
        <button
          type="button"
          className="hx-wa__accordion-trigger"
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen((v) => !v)}
        >
          <span className="hx-wa__accordion-title">
            <span className="hx-wa__accordion-chevron" aria-hidden>
              {toolsOpen ? "▼" : "▶"}
            </span>
            工具与安全
          </span>
          <span className="hx-wa__accordion-summary">
            <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
              归档 {archiveTrace?.enabled ? "开" : "关"}
            </Badge>
            <Badge tone="success">脱敏</Badge>
            <Badge tone={guard?.enabled ? "success" : "neutral"}>发送保护 {guard?.enabled ? "开" : "关"}</Badge>
            <Badge tone={dlp?.locked ? "danger" : dlp?.enabled ? "success" : "neutral"}>
              DLP {dlp?.locked ? "锁定" : dlp?.enabled ? "开" : "关"}
            </Badge>
            <span className="hx-page-sub">{toolsOpen ? "收起" : "展开"}</span>
          </span>
        </button>

        {toolsOpen ? (
          <div className="hx-wa__accordion-panel">
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>客户/群聊留痕归档</span>
              <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>{archiveTrace?.enabled ? "已启动" : "未启动"}</Badge>
              <Badge tone={archiveTrace?.installed ? "success" : "warning"}>
                {archiveTrace?.installed
                  ? "已注入"
                  : archiveHint?.deferred
                    ? "等待 WhatsApp 会话"
                    : "等待 WhatsApp Store"}
              </Badge>
              {/* 暂时隐藏归档计数：消息/操作/群/失败
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)" }}>
                消息 {archiveTrace?.synced_message_count ?? 0} / 操作 {archiveTrace?.synced_operation_count ?? 0} / 群 {archiveTrace?.synced_group_count ?? 0} / 失败 {archiveTrace?.failed_sync_count ?? 0}
              </span>
              */}
              {archiveTrace?.last_error ? (
                <span title={archiveTrace.last_error}>
                  <Badge tone="danger">同步异常</Badge>
                </span>
              ) : null}
              <div className="hx-wa__spacer" />
              <Button variant="ghost" disabled={archiveRefreshing} onClick={() => void refreshArchiveTrace()}>
                {archiveRefreshing ? "刷新中…" : "刷新归档状态"}
              </Button>
            </div>
            {archiveHint?.message ? (
              <div style={{ padding: "0 var(--hx-space-3) var(--hx-space-2)" }}>
                <Alert tone={archiveTrace?.enabled && archiveTrace?.installed ? "success" : "warning"}>{archiveHint.message}</Alert>
              </div>
            ) : null}
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>Visible Privacy Redaction</span>
              <Badge tone="success">默认开启</Badge>
              {caps.canDisableVisibleRedaction ? (
                <Button variant="ghost" disabled title="MVP4.8 保持强制开启，后续通过受控策略调整">关闭脱敏(dev disabled)</Button>
              ) : (
                <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)" }}>当前角色不可关闭隐私脱敏</span>
              )}
            </div>
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>发送保护（一级/二级→🔒，三级仅报警）</span>
              <Button variant="primary" onClick={enableGuard}>启用</Button>
              {caps.canDisableSendGuard ? (
                <Button variant="ghost" onClick={disableGuard}>关闭</Button>
              ) : (
                <Badge tone="warning">当前角色不可关闭 Send Guard</Badge>
              )}
              <Button variant="ghost" onClick={() => void refreshGuardPolicies()}>刷新规则</Button>
              <Button variant="ghost" onClick={refreshGuard}>刷新状态</Button>
              <Button variant={guardDiag != null ? "primary" : "ghost"} onClick={() => void runGuardDiag()}>
                {guardDiag != null ? "关闭诊断" : "诊断"}
              </Button>
              <div className="hx-wa__spacer" />
              {guard && (
                <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)", display: "flex", gap: "var(--hx-space-2)", alignItems: "center" }}>
                  <Badge tone={guard.enabled ? "success" : "neutral"}>{guard.enabled ? `已开启（${guard.placeholder ?? "🔒"}）` : "未开启"}</Badge>
                  <Badge tone={(guard.backend_policy_count ?? 0) > 0 ? "success" : "warning"}>
                    规则 {guard.backend_policy_count ?? 0}
                    {(guard.policy_keyword_rule_count ?? 0) > 0 ? `（词 ${guard.policy_keyword_rule_count}）` : ""}
                    {guard.backend_policy_configured === false ? "（未登录/无 token）" : ""}
                  </Badge>
                  <span>拦截 {guard.blocked_count ?? 0}</span>
                  <span>占位符已发 {guard.placeholder_sent_count ?? 0}</span>
                  <span>未发 {guard.blocked_no_send_count ?? 0}</span>
                  <Badge tone={(guard.post_send_leak_count ?? 0) > 0 ? "danger" : "neutral"}>泄漏 {guard.post_send_leak_count ?? 0}</Badge>
                  <Badge tone={guard.backend_alert_status === "synced" ? "success" : "warning"}>后台报警 {guard.backend_alert_status === "synced" ? "已同步" : "待同步"}</Badge>
                </span>
              )}
            </div>
            {guard && (guard.blocked_count ?? 0) > 0 && (
              <Alert tone="warning">已拦截敏感信息，原文未发送，已替换为安全占位符 {guard.placeholder ?? "🔒"}。发送保护已开启，敏感信息禁止外发。</Alert>
            )}
            {guard && (guard.post_send_leak_count ?? 0) > 0 && (
              <Alert tone="danger">检测到疑似已发送敏感信息，请管理员处理（HX 不自动撤回/删除）。</Alert>
            )}
            {guardDiag != null && (
              <div className="hx-wa__diag" style={{ position: "relative", inset: "auto", maxHeight: 220 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <Alert tone="info">发送保护三层诊断（只读，无原文）：layer1 命中 / layer2 时序 / layer3 读取。</Alert>
                  <Button variant="ghost" onClick={() => setGuardDiag(null)}>
                    收起
                  </Button>
                </div>
                <pre className="hx-wa__diag-json">{JSON.stringify(guardDiag, null, 2)}</pre>
              </div>
            )}
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>最近10条数字 DLP 锁定（仅测试会话）</span>
              <Button variant="primary" onClick={enableDlp}>启用</Button>
              {caps.canManageDlpRules ? <Button variant="ghost" onClick={disableDlp}>关闭</Button> : <Badge tone="warning">DLP 只读</Badge>}
              <Button variant="ghost" onClick={refreshDlp}>刷新状态</Button>
              {caps.canAdminUnlock ? <Button variant="ghost" onClick={adminUnlockDlp}>Admin解锁(dev)</Button> : <Badge tone="warning">当前角色不可 Admin Unlock</Badge>}
              <div className="hx-wa__spacer" />
              {dlp && (
                <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)", display: "flex", gap: "var(--hx-space-2)", alignItems: "center" }}>
                  <Badge tone={dlp.locked ? "danger" : dlp.enabled ? "success" : "neutral"}>{dlp.locked ? "已锁定" : dlp.enabled ? "监控中" : "未启用"}</Badge>
                  <span>锁定 {dlp.lock_count ?? 0}</span>
                  <span>报警 {dlp.alert_count ?? 0}</span>
                  <span>去重 {dlp.dedup_skipped_count ?? 0}</span>
                  <Badge tone={dlp.backend_alert_status === "synced" ? "success" : "warning"}>后台 {dlp.backend_alert_status === "synced" ? "已同步" : "待同步"}</Badge>
                </span>
              )}
            </div>
            {dlp && dlp.locked && (
              <Alert tone="danger">当前会话已被安全锁定：最近 10 条消息检测到疑似敏感数字序列（{(dlp.lock_risk_types ?? []).join(" / ") || "数字序列疑似"}）。已暂停输入与发送，解锁请联系 Manager / Admin。</Alert>
            )}
            <div className="hx-wa__tts-bar">
              <Button variant="primary" disabled={!backendOnline} onClick={onOpenTts}>
                文字转语音
              </Button>
              {onOpenVoiceSample && (
                <Button variant="secondary" disabled={!backendOnline} onClick={onOpenVoiceSample}>
                  录制我的声音
                </Button>
              )}
              <span className="hx-page-sub">采样后自动创建仅您可用的专属语音模板</span>
              <div className="hx-wa__spacer" />
              {guard?.enabled ? (
                <span className="hx-wa__send-guard-pill" title="发送保护实时状态">
                  🛡 发送保护 开 · 输入消毒{guard.input_sanitized_count ?? 0}
                  {" · "}手势{guard.send_gesture_count ?? 0}
                  {" · "}拦截{guard.blocked_count ?? 0}
                  {" · "}占位符已发{guard.placeholder_sent_count ?? 0}
                </span>
              ) : (
                <span className="hx-wa__send-guard-pill hx-wa__send-guard-pill--off">🛡 发送保护 关</span>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {status.state === "error" && (
        <Alert tone="danger">
          无法打开 WhatsApp Web
          {status.errorDesc ? `（${status.errorDesc}${status.errorCode != null ? ` / ${status.errorCode}` : ""}）` : ""}
          。当前网络访问 web.whatsapp.com 失败
          {status.proxyConfigured
            ? "；已配置 HX_WA_PROXY，请确认代理可用后点「重新加载」。"
            : "；代理功能开发中，侧栏固定显示「代理 off」。请在 apps/desktop/.env.development.local 设置 HX_WA_PROXY（如 socks5://127.0.0.1:7890）后重启桌面端。"}
        </Alert>
      )}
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

      <Modal
        open={probeOpen}
        title="指纹检测"
        onClose={() => setProbeOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => void runFingerprintProbe()} disabled={probeLoading}>
              {probeLoading ? "检测中…" : "重新检测"}
            </Button>
            <Button variant="primary" onClick={() => setProbeOpen(false)}>
              关闭
            </Button>
          </>
        }
      >
        <Alert tone="info">读取当前 WA 页面实际看到的浏览器身份字段，用于验证指纹策略是否生效。不采集聊天正文。</Alert>
        {probeLoading ? (
          <div style={{ marginTop: "var(--hx-space-3)" }}>检测中…</div>
        ) : probe?.ok === false ? (
          <div style={{ marginTop: "var(--hx-space-3)" }}>
            <Alert tone="danger">检测失败：{probe.error || "unknown"}</Alert>
          </div>
        ) : probe ? (
          <div className="hx-fp-probe" style={{ marginTop: "var(--hx-space-3)" }}>
            <table className="hx-fp-probe__table">
              <tbody>
                {(
                  [
                    ["检测时间", probe.probed_at],
                    ["User Agent", probe.user_agent],
                    ["Platform", probe.platform],
                    ["Language", probe.language],
                    ["Languages", (probe.languages || []).join(", ")],
                    ["CPU 内核", probe.hardware_concurrency],
                    ["CPU 配置", hardwareExpectation(fingerprint?.cpu_cores, "核")],
                    ["CPU 一致性", hardwareConsistency(fingerprint?.cpu_cores, probe.hardware_concurrency)],
                    ["内存 GB", probe.device_memory],
                    ["内存配置", hardwareExpectation(fingerprint?.memory, "GB")],
                    ["内存一致性", hardwareConsistency(fingerprint?.memory, probe.device_memory)],
                    ["Do Not Track", probe.do_not_track],
                    ["WebGL Vendor", probe.webgl_vendor],
                    ["WebGL Renderer", probe.webgl_renderer],
                    ["WebGPU", probe.webgpu],
                    ["SpeechVoices 数量", probe.speech_voices_count],
                    [
                      "电池",
                      probe.battery
                        ? `charging=${String(probe.battery.charging)} level=${String(probe.battery.level)}`
                        : "—"
                    ],
                    [
                      "屏幕",
                      probe.screen
                        ? `${probe.screen.width}x${probe.screen.height} @${probe.screen.device_pixel_ratio} dpr`
                        : "—"
                    ],
                    ["时区", probe.timezone],
                    ["HX WebRTC 标记", probe.hx_webrtc_marker],
                    ["HX Privacy 标记", probe.hx_privacy_marker],
                    [
                      "ClientRect 样例",
                      probe.client_rect_sample
                        ? `${probe.client_rect_sample.width}x${probe.client_rect_sample.height}`
                        : "—"
                    ],
                    [
                      "出口 IP",
                      probe.network?.fetch_error
                        ? `获取失败: ${probe.network.fetch_error}`
                        : (probe.network?.ip ?? "—")
                    ],
                    [
                      "IP 归属",
                      probe.network && !probe.network.fetch_error
                        ? [probe.network.city, probe.network.region, probe.network.country]
                            .filter(Boolean)
                            .join(", ") || "—"
                        : "—"
                    ],
                    ["IP 运营商", probe.network?.org ?? "—"]
                  ] as Array<[string, unknown]>
                ).map(([label, value]) => (
                  <tr key={label}>
                    <th>{label}</th>
                    <td>{value == null || value === "" ? "—" : String(value)}</td>
                  </tr>
                ))}
                {(() => {
                  const ipTz = probe.network?.timezone ?? null;
                  const browserTz = probe.timezone ?? null;
                  const match = ipTz && browserTz && ipTz === browserTz;
                  const mismatch = ipTz && browserTz && ipTz !== browserTz;
                  return (
                    <>
                      <tr>
                        <th>IP 时区</th>
                        <td>{ipTz ?? "—"}</td>
                      </tr>
                      <tr>
                        <th>时区一致性</th>
                        <td style={{ color: match ? "var(--hx-color-success, #16a34a)" : mismatch ? "var(--hx-color-danger, #dc2626)" : undefined }}>
                          {match
                            ? `一致 (${browserTz})`
                            : mismatch
                            ? `不一致：浏览器 ${browserTz}，IP ${ipTz}`
                            : "—"}
                        </td>
                      </tr>
                    </>
                  );
                })()}
              </tbody>
            </table>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={showProtocolModal}
        title="协议号"
        onClose={() => setShowProtocolModal(false)}
        footer={
          <Button variant="primary" onClick={() => setShowProtocolModal(false)}>
            关闭
          </Button>
        }
      >
        <Alert tone="info">
          将下方 32 位协议号复制到新建会话的「协议号登录」Tab。新会话会复制本环境的指纹、代理，并在本机复用相同登录分区。
        </Alert>
        <div style={{ marginTop: "var(--hx-space-3)", display: "flex", flexDirection: "column", gap: "var(--hx-space-2)" }}>
          <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>本会话协议号</span>
          <div style={{ display: "flex", gap: "var(--hx-space-2)", alignItems: "center" }}>
            <code style={{ flex: 1, padding: "var(--hx-space-2)", background: "rgba(255,255,255,0.08)", borderRadius: 4, fontSize: "var(--hx-fs-12)", wordBreak: "break-all", color: "inherit" }}>
              {protocol?.protocol_code || "暂不可用：请重新创建该环境"}
            </code>
            <Button variant="secondary" disabled={!protocol?.protocol_code} onClick={() => {
              if (!protocol?.protocol_code) return;
              void navigator.clipboard.writeText(protocol.protocol_code).then(() => window.alert("协议号已复制到剪贴板"));
            }}>复制</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
