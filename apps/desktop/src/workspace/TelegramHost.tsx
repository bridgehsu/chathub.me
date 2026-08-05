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
  last_scan_peer?: string | null;
  last_scan_bubble_count?: number;
  last_scan_queued?: number;
  last_scan_at?: string | null;
};

type GuardStatus = {
  enabled?: boolean;
  button_mounted?: boolean;
  blocked_count?: number;
  placeholder?: string;
  backend_policy_count?: number;
  backend_policy_configured?: boolean;
  policy_rule_count?: number;
  policy_keyword_rule_count?: number;
  local_queue_total?: number;
  pending_alert_count?: number;
};

type DlpStatus = {
  enabled?: boolean;
  locked?: boolean;
  lock_count?: number;
  alert_count?: number;
  blocked_input_count?: number;
  local_queue_total?: number;
};

type RedactionStatus = {
  ok?: boolean;
  enabled?: boolean;
  redacted_nodes?: number;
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
  onOpenTts: () => void;
  onOpenVoiceSample?: () => void;
}

export function TelegramHost({
  active,
  expanded = false,
  onExitExpand,
  user,
  accountEnvId,
  fingerprint,
  proxy,
  backendOnline,
  onOpenTts,
  onOpenVoiceSample
}: TelegramHostProps) {
  const regionRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(active);
  const lastBoundsRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const [status, setStatus] = useState<TgStatus>({ state: "disabled", urlHost: "", title: "" });
  const [archiveTrace, setArchiveTrace] = useState<ArchiveTraceStatus | null>(null);
  const [archiveHint, setArchiveHint] = useState<string | null>(null);
  const [archiveRefreshing, setArchiveRefreshing] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [guard, setGuard] = useState<GuardStatus | null>(null);
  const [dlp, setDlp] = useState<DlpStatus | null>(null);
  const [redaction, setRedaction] = useState<RedactionStatus | null>(null);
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

  const refreshSafety = useCallback(async () => {
    if (!tg) return;
    try {
      const [g, d] = await Promise.all([
        tg.sendGuard?.status?.() ?? Promise.resolve(null),
        tg.recentDlp?.status?.() ?? Promise.resolve(null)
      ]);
      if (g && typeof g === "object") setGuard(g as GuardStatus);
      if (d && typeof d === "object") setDlp(d as DlpStatus);
    } catch {
      /* ignore */
    }
  }, [tg]);

  const refreshArchiveTrace = useCallback(async () => {
    if (!tg?.archiveTrace) return;
    setArchiveRefreshing(true);
    try {
      const s = await tg.archiveTrace.status();
      if (s && typeof s === "object") setArchiveTrace(s as ArchiveTraceStatus);
    } finally {
      setArchiveRefreshing(false);
    }
  }, [tg]);

  useEffect(() => {
    if (!tg || !accountEnvId) return;
    let cancelled = false;
    let emptyScanRescanned = false;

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
        // 打开/硬刷后连续校正 bounds，避免原生层停在错误坐标（叠到平台栏）
        window.requestAnimationFrame(() => syncNativeBounds(true));
        window.setTimeout(() => syncNativeBounds(true), 200);
        window.setTimeout(() => syncNativeBounds(true), 800);
      }
      await startArchive("tg_archive_trace_start");
      void refreshSafety();
    })();

    const off = tg.onStatus((s) => {
      if (!cancelled) setStatus(s);
    });
    void tg.getStatus().then((s) => {
      if (!cancelled) setStatus(s);
    });

    const poll = window.setInterval(() => {
      if (cancelled || !tg.archiveTrace) return;
      void tg.archiveTrace.status().then(async (s) => {
        if (cancelled || !s || typeof s !== "object") return;
        setArchiveTrace(s as ArchiveTraceStatus);
        const st = s as ArchiveTraceStatus;
        if (!st.enabled) {
          await startArchive("tg_archive_trace_poll");
        } else if (
          !emptyScanRescanned &&
          st.installed &&
          (st.last_scan_bubble_count ?? 0) === 0 &&
          (st.synced_message_count ?? 0) === 0 &&
          (st.captured_message_count ?? 0) === 0
        ) {
          // 已注入但从未扫到气泡：强制重装一次（覆盖旧版 v2/v3）
          emptyScanRescanned = true;
          await startArchive("tg_archive_trace_rescan");
        }
      });
      void refreshSafety();
    }, 8000);

    return () => {
      cancelled = true;
      off();
      window.clearInterval(poll);
    };
  }, [tg, accountEnvId, user.tenant_id, user.user_id, user.role, fingerprintKey, proxyKey, syncNativeBounds, refreshSafety]);

  useEffect(() => {
    if (!active || !tg) return;
    tg.setVisible(true);
    syncNativeBounds(true);
    return () => {
      tg.setVisible(false);
    };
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
            void (async () => {
              // 先确保原生层可见并贴回区域，再硬刷新（软 reload 对黑屏常无效）
              setToolsOpen(false);
              tg.setVisible(true);
              lastBoundsRef.current = null;
              syncNativeBounds(true);
              const out = await tg.reload();
              void tg.getStatus().then(setStatus);
              window.setTimeout(() => {
                tg.setVisible(true);
                lastBoundsRef.current = null;
                syncNativeBounds(true);
                void tg.getStatus().then(setStatus);
              }, 400);
              if (out && typeof out === "object" && (out as { ok?: boolean }).ok === false) {
                setArchiveHint("重新加载失败：Telegram 视图未就绪，请切换环境后重试");
              }
            })();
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

      <div className="hx-wa__accordion">
        <button
          type="button"
          className="hx-wa__accordion-trigger"
          aria-expanded={toolsOpen}
          onClick={() => {
            setToolsOpen((v) => !v);
            void refreshSafety();
            void refreshArchiveTrace();
            // 展开/收起后区域高度变化，强制重贴原生 bounds
            window.requestAnimationFrame(() => {
              lastBoundsRef.current = null;
              syncNativeBounds(true);
            });
          }}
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
            <Badge tone={redaction?.enabled || redaction?.ok ? "success" : "neutral"}>脱敏</Badge>
            <Badge tone={guard?.enabled ? "success" : "neutral"}>
              发送保护 {guard?.enabled ? "开" : "关"}
            </Badge>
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
              <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
                {archiveTrace?.enabled ? "已启动" : "未启动"}
              </Badge>
              <Badge tone={archiveTrace?.installed ? "success" : "warning"}>
                {archiveTrace?.installed ? "已注入" : "等待会话"}
              </Badge>
              <Badge tone={(archiveTrace?.last_scan_bubble_count ?? 0) > 0 ? "success" : "warning"}>
                扫描气泡 {archiveTrace?.last_scan_bubble_count ?? 0}
              </Badge>
              <Badge tone={(archiveTrace?.synced_message_count ?? 0) > 0 ? "success" : "neutral"}>
                已同步 {archiveTrace?.synced_message_count ?? 0}
              </Badge>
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
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>可见脱敏（电话/邮箱）</span>
              <Badge tone="success">登录后自动开启</Badge>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.redaction?.enable?.().then((r) => {
                    if (r && typeof r === "object") setRedaction(r as RedactionStatus);
                  });
                }}
              >
                重新启用
              </Button>
              <div className="hx-wa__spacer" />
              {typeof redaction?.redacted_nodes === "number" ? (
                <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)" }}>
                  已处理节点 {redaction.redacted_nodes}
                </span>
              ) : null}
            </div>

            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                发送保护 / 译发（敏感→🔒）
              </span>
              <Button
                variant="primary"
                onClick={() => {
                  if (
                    !window.confirm(
                      "仅在【测试会话】启用发送保护：\n· 一级/二级 DLP 规则：拦截并替换为 🔒（含后台配置的关键词）\n· 三级规则：只报警，不拦截发送\n· 内置敏感类型（手机号/邮箱等）同样替换\n不要在真实客户会话使用。确认？"
                    )
                  ) {
                    return;
                  }
                  void tg.sendGuard?.enable?.().then((r) => {
                    if (r && typeof r === "object") setGuard(r as GuardStatus);
                    void refreshSafety();
                  });
                }}
              >
                启用
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.sendGuard?.disable?.().then(() => void refreshSafety());
                }}
              >
                关闭
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.sendGuard?.refreshPolicies?.().then(() => void refreshSafety());
                }}
              >
                刷新规则
              </Button>
              <Button variant="ghost" onClick={() => void refreshSafety()}>
                刷新状态
              </Button>
              <div className="hx-wa__spacer" />
              {guard ? (
                <span
                  style={{
                    fontSize: "var(--hx-fs-12)",
                    color: "var(--hx-text-secondary)",
                    display: "flex",
                    gap: "var(--hx-space-2)",
                    alignItems: "center"
                  }}
                >
                  <Badge tone={guard.enabled ? "success" : "neutral"}>
                    {guard.enabled ? `已开启（${guard.placeholder ?? "🔒"}）` : "未开启"}
                  </Badge>
                  <Badge tone={guard.button_mounted ? "success" : "warning"}>
                    译发按钮 {guard.button_mounted ? "已挂" : "未挂"}
                  </Badge>
                  <Badge tone={(guard.backend_policy_count ?? 0) > 0 ? "success" : "warning"}>
                    规则 {guard.policy_rule_count ?? guard.backend_policy_count ?? 0}
                    {typeof guard.policy_rule_count === "number" &&
                    typeof guard.backend_policy_count === "number" &&
                    guard.policy_rule_count !== guard.backend_policy_count
                      ? `/${guard.backend_policy_count}`
                      : ""}
                    {guard.backend_policy_configured === false ? "（未登录/无 token）" : ""}
                  </Badge>
                  <span>拦截 {guard.blocked_count ?? 0}</span>
                  <span>队列 {guard.local_queue_total ?? 0}</span>
                </span>
              ) : null}
            </div>

            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                最近消息数字 DLP 锁定
              </span>
              <Button
                variant="primary"
                onClick={() => {
                  if (
                    !window.confirm(
                      "仅在【测试会话】启用最近10条消息数字 DLP：检测到疑似敏感数字序列（手机号/银行卡/拆分号码等）将立即锁定会话、禁止输入与发送。不要在真实客户会话使用。确认？"
                    )
                  ) {
                    return;
                  }
                  void tg.recentDlp?.enable?.().then((r) => {
                    if (r && typeof r === "object") setDlp(r as DlpStatus);
                    void refreshSafety();
                  });
                }}
              >
                启用
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.recentDlp?.disable?.().then(() => void refreshSafety());
                }}
              >
                关闭
              </Button>
              <Button variant="ghost" onClick={() => void refreshSafety()}>
                刷新状态
              </Button>
              {user?.role === "Admin" || user.role === "Manager" ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (
                      !window.confirm(
                        "以 Admin 身份解锁当前会话。解锁会重扫最近10条，风险仍在将被拒绝并重新锁定。确认？"
                      )
                    ) {
                      return;
                    }
                    void tg.recentDlp?.unlock?.("Admin").then(() => void refreshSafety());
                  }}
                >
                  解锁
                </Button>
              ) : (
                <Badge tone="warning">当前角色不可解锁</Badge>
              )}
              <div className="hx-wa__spacer" />
              {dlp ? (
                <span
                  style={{
                    fontSize: "var(--hx-fs-12)",
                    color: "var(--hx-text-secondary)",
                    display: "flex",
                    gap: "var(--hx-space-2)",
                    alignItems: "center"
                  }}
                >
                  <Badge tone={dlp.locked ? "danger" : dlp.enabled ? "success" : "neutral"}>
                    {dlp.locked ? "已锁定" : dlp.enabled ? "监控中" : "未启用"}
                  </Badge>
                  <span>锁定 {dlp.lock_count ?? 0}</span>
                  <span>报警 {dlp.alert_count ?? 0}</span>
                  <span>拦截输入 {dlp.blocked_input_count ?? 0}</span>
                  <span>队列 {dlp.local_queue_total ?? 0}</span>
                </span>
              ) : null}
            </div>
            {dlp?.locked ? (
              <Alert tone="danger">
                当前会话已被安全锁定：最近消息检测到疑似敏感数字序列。已暂停输入与发送，解锁请联系 Manager / Admin。
              </Alert>
            ) : null}

            <div className="hx-wa__tts-bar">
              <Button variant="primary" disabled={!backendOnline} onClick={onOpenTts}>
                文字转语音
              </Button>
              {onOpenVoiceSample ? (
                <Button variant="secondary" disabled={!backendOnline} onClick={onOpenVoiceSample}>
                  录制我的声音
                </Button>
              ) : null}
              <span className="hx-page-sub">
                {backendOnline
                  ? "合成后以音频附件发到当前 Telegram 会话"
                  : "后端离线，暂不可用"}
              </span>
              <div className="hx-wa__spacer" />
              {guard?.enabled ? (
                <span className="hx-wa__send-guard-pill" title="发送保护实时状态">
                  🛡 发送保护 开 · 拦截{guard.blocked_count ?? 0}
                </span>
              ) : (
                <span className="hx-wa__send-guard-pill hx-wa__send-guard-pill--off">🛡 发送保护 关</span>
              )}
            </div>

            <div style={{ padding: "8px 12px 12px" }}>
              <Alert tone="info">
                TG 已对齐 WhatsApp：后台 DLP 规则热刷新、发送保护报警（/dlp/alerts）、最近消息锁定审计、Admin
                解锁确认；另含文字转语音与宽屏布局。登录后自动注入发送保护 / 脱敏 / 数字 DLP。文件/视频消息不提供点译与译文条。
              </Alert>
            </div>
          </div>
        ) : null}
      </div>

      <div ref={regionRef} className="hx-wa__region" aria-label="Telegram Web 容器">
        {!active ? (
          <div className="hx-wa__placeholder">Telegram 视图已隐藏（弹层打开中）</div>
        ) : status.state === "loading" || status.state === "disabled" ? (
          <div className="hx-wa__placeholder">正在加载 Telegram Web…</div>
        ) : null}
      </div>
    </div>
  );
}
