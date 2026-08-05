import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert } from "@hx/ui";
import type { AuthUser, Role } from "../../api/types";
import { desktopCapabilities } from "../../auth/rbac";
import { apiClient } from "../../api/apiClient";
import type { FingerprintConfig, FingerprintSnapshot, ProxyConfig, ProtocolConfig } from "../../api/sessionEnvApi";
import type {
  ArchiveTraceHint,
  ArchiveTraceStartResult,
  ArchiveTraceStatus,
  FingerprintProbe,
  WaStatus
} from "./types";
import {
  applyArchiveStartResult,
  archiveApiBaseUrl,
  cls,
  fingerprintDigestKey,
  proxyDigestKey,
  wait,
  waitFrame
} from "./helpers";
import { WaExpandEdge } from "./WaExpandEdge";
import { WaTopBar } from "./WaTopBar";
import { WaToolsPanel } from "./WaToolsPanel";
import { WaFingerprintProbeModal } from "./WaFingerprintProbeModal";
import { WaProtocolModal } from "./WaProtocolModal";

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
  backendOnline,
  onOpenTts,
  onOpenVoiceSample,
  onPermissionDenied,
  onFingerprintSnapshot
}: WhatsAppHostProps) => {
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
  const fingerprintKey = fingerprintDigestKey(fingerprint);
  const proxyKey = proxyDigestKey(proxy);
  const protocolKey = protocol?.protocol_code || "";
  const envId = (accountEnvId || "").trim() || "default";

  const protocolSyncPayload = (accessToken: string) => ({
    tenant_id: user.tenant_id,
    user_id: user.user_id,
    account_env_id: accountEnvId,
    access_token: accessToken,
    api_base_url: archiveApiBaseUrl(),
    protocol_account_id: protocolKey
  });

  const openEnvPayload = (accessToken?: string) => ({
    tenant_id: user.tenant_id,
    user_id: user.user_id,
    role: user.role,
    account_env_id: envId,
    access_token: accessToken || undefined,
    api_base_url: archiveApiBaseUrl(),
    protocol_account_id: protocolKey || undefined,
    fingerprint,
    proxy
  });

  useEffect(
    () =>
      wa?.onPartitionSnapshotStatus?.((value) => {
        setPartitionSnapshotState(value.state);
        setPartitionSnapshotError((value as { reason?: string }).reason || null);
      }),
    [wa]
  );

  useEffect(() => {
    if (!wa?.syncLoginState || !protocolKey) return;
    const token = apiClient.tokens.getAccess();
    if (!token) return;
    const sync = () => void wa.syncLoginState(protocolSyncPayload(token));
    const initial = window.setTimeout(sync, 8_000);
    const timer = window.setInterval(sync, 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [wa, user.tenant_id, user.user_id, accountEnvId, protocolKey]);

  const syncPartitionSnapshotNow = useCallback(
    async (mode: "manual" | "auto" = "manual") => {
      const token = apiClient.tokens.getAccess();
      if (!wa?.syncPartitionSnapshot || !protocolKey || !token) {
        if (mode === "manual") setPartitionSnapshotState("upload_failed");
        return;
      }
      setPartitionSnapshotState("uploading");
      try {
        const result = await wa.syncPartitionSnapshot(protocolSyncPayload(token));
        if (result?.ok) return;
        const error = result?.error || (mode === "manual" ? "snapshot_upload_failed" : "unknown_error");
        setPartitionSnapshotState("upload_failed");
        setPartitionSnapshotError(error);
        window.alert(`环境快照上传失败：${error}`);
      } catch {
        setPartitionSnapshotState("upload_failed");
        setPartitionSnapshotError("ipc_exception");
        window.alert("环境快照上传失败：IPC 调用异常");
      }
    },
    [wa, user.tenant_id, user.user_id, accountEnvId, protocolKey]
  );

  useEffect(() => {
    if (!wa?.syncPartitionSnapshot || !protocolKey) return;
    if (!apiClient.tokens.getAccess()) return;
    const sync = () => void syncPartitionSnapshotNow("auto");
    const initial = window.setTimeout(sync, 20_000);
    const timer = window.setInterval(sync, 5 * 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [wa, protocolKey, syncPartitionSnapshotNow]);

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

    void wa.openEnvironment(openEnvPayload(accessTokenForOpen)).then(async (res) => {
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
          if (visibleRef.current) syncNativeBounds(true);
        });
        window.setTimeout(() => {
          if (visibleRef.current) syncNativeBounds(true);
        }, 50);
        window.setTimeout(() => {
          if (visibleRef.current) syncNativeBounds(true);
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
        if (traceStatus?.installed && traceStatus?.enabled) {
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
    const offStale = window.hx?.auth?.onTokenStale?.(syncToken);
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
    if (
      !window.confirm(
        "仅在【测试会话】启用最近10条消息数字 DLP：检测到疑似敏感数字序列（手机号/银行卡/拆分号码等）将立即锁定会话、禁止输入与发送。不要在真实客户会话使用。确认？"
      )
    ) {
      return;
    }
    await wa.recentDlp.enable();
    await refreshDlp();
  };

  const disableDlp = async () => {
    if (!caps.canManageDlpRules) {
      await onPermissionDenied("DLP_DISABLE_DENIED");
      return;
    }
    if (!wa) return;
    await wa.recentDlp.disable();
    await refreshDlp();
  };

  const adminUnlockDlp = async () => {
    if (!caps.canAdminUnlock) {
      await onPermissionDenied("ADMIN_UNLOCK_DENIED");
      return;
    }
    if (!wa) return;
    if (
      !window.confirm(
        "以 Admin 身份解锁当前会话（dev-only）。解锁会重扫最近10条，风险仍在将被拒绝并重新锁定。确认？"
      )
    ) {
      return;
    }
    await wa.recentDlp.unlock("Admin");
    await refreshDlp();
  };

  const enableGuard = async () => {
    if (!wa) return;
    if (
      !window.confirm(
        "仅在【测试会话】启用发送保护：\n· 一级/二级 DLP 规则：拦截并替换为 🔒（含后台配置的关键词）\n· 三级规则：只报警，不拦截发送\n· 内置敏感类型（手机号/邮箱等）同样替换\n不要在真实客户会话使用。确认？"
      )
    ) {
      return;
    }
    await wa.sendGuard.enable();
    await refreshGuard();
  };

  const disableGuard = async () => {
    if (!caps.canDisableSendGuard) {
      await onPermissionDenied("SEND_GUARD_DISABLE_DENIED");
      return;
    }
    if (!wa) return;
    await wa.sendGuard.disable();
    await refreshGuard();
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
      await waitFrame();
      await wait(0);
      let result = await wa.probeFingerprint();
      // 页面刚导航/恢复时首次 executeJavaScript 可能暂不可用，自动短暂重试一次。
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
    if (!window.confirm("确认清除 WhatsApp 登录会话？清除后需重新扫码登录。")) return;
    const cleared = await wa.clearSession();
    // 清除后主进程会销毁 WebContents，需重新打开环境才能干净加载扫码页。
    if (!cleared || !(cleared as { cleared?: boolean }).cleared) return;
    setStatus({ state: "loading", urlHost: "", title: "" });
    const res = await wa.openEnvironment(openEnvPayload());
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
            onSyncSnapshot={() => void syncPartitionSnapshotNow("manual")}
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
            caps={caps}
            backendOnline={backendOnline}
            archiveTrace={archiveTrace}
            archiveHint={archiveHint}
            archiveRefreshing={archiveRefreshing}
            guard={guard}
            guardDiag={guardDiag}
            dlp={dlp}
            onRefreshArchive={() => void refreshArchiveTrace()}
            onEnableGuard={() => void enableGuard()}
            onDisableGuard={() => void disableGuard()}
            onRefreshGuardPolicies={() => void refreshGuardPolicies()}
            onRefreshGuard={() => void refreshGuard()}
            onRunGuardDiag={() => void runGuardDiag()}
            onClearGuardDiag={() => setGuardDiag(null)}
            onEnableDlp={() => void enableDlp()}
            onDisableDlp={() => void disableDlp()}
            onRefreshDlp={() => void refreshDlp()}
            onAdminUnlockDlp={() => void adminUnlockDlp()}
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
        onClose={() => setShowProtocolModal(false)}
        onCopy={copyProtocolCode}
      />
    </div>
  );
};
