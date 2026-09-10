/**
 * Telegram Web 宿主（Phase 1–3）：登录分区、归档启动、Presence 随归档起。
 * 布局/CSS 与 WhatsAppHost 共用 `.hx-wa` / `.hx-wa__region`，否则占位高度为 0、原生视图不可见。
 */
import { t } from "../i18n/t";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Badge, Alert } from "@hx/ui";
import type { AuthUser } from "../api/types";
import { apiClient } from "../api/apiClient";
import type { FingerprintConfig, ProxyConfig } from "../api/sessionEnvApi";
import { resolveElectronApiBaseUrl } from "../api/resolveApiBaseUrl";
import { clampBoundsToVisualViewport } from "./nativeViewBounds";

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
  outbound_translation_enabled?: boolean;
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
  const [archiveRefreshing, setArchiveRefreshing] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [guard, setGuard] = useState<GuardStatus | null>(null);
  const [dlp, setDlp] = useState<DlpStatus | null>(null);
  // 登录后主进程自动开启脱敏；无独立 status IPC，仅展示静态状态
  const [redaction] = useState<RedactionStatus | null>(null);
  const tg = window.hx?.tg;

  const syncNativeBounds = useCallback(
    (force = false) => {
      if (!tg) return;
      if (!visibleRef.current) return;
      const el = regionRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const next = clampBoundsToVisualViewport({
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height
      });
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
      else setArchiveHint((traceResult as { error?: string }).error || t("归档启动失败"));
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
        <Alert tone="warning">{t("Telegram 桥未就绪（需 Electron 桌面端）")}</Alert>
      </div>
    );
  }

  return (
    <div className={["hx-wa", expanded ? "hx-wa--expanded" : ""].filter(Boolean).join(" ")}>
      <div className="hx-wa__bar">
        <Badge tone={STATE_TONE[status.state] || "neutral"}>{t(STATE_LABEL[status.state] || status.state)}</Badge>
        <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
          {t("归档")} {archiveTrace?.enabled ? t("开") : t("关")}
        </Badge>
        <div className="hx-wa__meta">
          Telegram · {status.urlHost || "web.telegram.org"}
          {archiveTrace?.enabled
            ? t(" · 消息 {synced} / 捕获 {captured}", {
                synced: archiveTrace.synced_message_count ?? 0,
                captured: archiveTrace.captured_message_count ?? 0
              })
            : null}
        </div>
        {!backendOnline ? <Badge tone="warning">{t("后端离线")}</Badge> : null}
        <div className="hx-wa__spacer" />
        {expanded && onExitExpand ? (
          <Button variant="secondary" onClick={onExitExpand}>
            {t("退出全屏")}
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
          {t("重新加载")}
        </Button>
      </div>
      {status.state === "error" ? (
        <Alert tone="danger">
          {status.errorDesc
            ? t("Telegram 加载失败：{detail}。可点「重新加载」或检查网络/代理。", { detail: status.errorDesc })
            : t("Telegram 加载失败。可点「重新加载」或检查网络/代理。")}
        </Alert>
      ) : null}
      {archiveHint ? <Alert tone="warning">{t(archiveHint)}</Alert> : null}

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
            {t("工具与安全")}
          </span>
          <span className="hx-wa__accordion-summary">
            <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
              {t("归档")} {archiveTrace?.enabled ? t("开") : t("关")}
            </Badge>
            <Badge tone={redaction?.enabled || redaction?.ok ? "success" : "neutral"}>{t("脱敏")}</Badge>
            <Badge tone={guard?.enabled ? "success" : "neutral"}>
              {t("发送保护")} {guard?.enabled ? t("开") : t("关")}
            </Badge>
            <Badge tone={dlp?.locked ? "danger" : dlp?.enabled ? "success" : "neutral"}>
              DLP {dlp?.locked ? t("锁定") : dlp?.enabled ? t("开") : t("关")}
            </Badge>
            <span className="hx-page-sub">{toolsOpen ? t("收起") : t("展开")}</span>
          </span>
        </button>

        {toolsOpen ? (
          <div className="hx-wa__accordion-panel">
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>{t("客户/群聊留痕归档")}</span>
              <Badge tone={archiveTrace?.enabled ? "success" : "neutral"}>
                {archiveTrace?.enabled ? t("已启动") : t("未启动")}
              </Badge>
              <Badge tone={archiveTrace?.installed ? "success" : "warning"}>
                {archiveTrace?.installed ? t("已注入") : t("等待会话")}
              </Badge>
              <Badge tone={(archiveTrace?.last_scan_bubble_count ?? 0) > 0 ? "success" : "warning"}>
                {t("扫描气泡 {count}", { count: archiveTrace?.last_scan_bubble_count ?? 0 })}
              </Badge>
              <Badge tone={(archiveTrace?.synced_message_count ?? 0) > 0 ? "success" : "neutral"}>
                {t("已同步 {count}", { count: archiveTrace?.synced_message_count ?? 0 })}
              </Badge>
              {archiveTrace?.last_error ? (
                <span title={archiveTrace.last_error}>
                  <Badge tone="danger">{t("同步异常")}</Badge>
                </span>
              ) : null}
              <div className="hx-wa__spacer" />
              <Button variant="ghost" disabled={archiveRefreshing} onClick={() => void refreshArchiveTrace()}>
                {archiveRefreshing ? t("刷新中…") : t("刷新归档状态")}
              </Button>
            </div>
            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>{t("可见脱敏（电话/邮箱）")}</span>
              <Badge tone="success">{t("登录后自动开启")}</Badge>
              {typeof redaction?.redacted_nodes === "number" ? (
                <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)" }}>
                  {t("已处理节点 {count}", { count: redaction.redacted_nodes })}
                </span>
              ) : null}
              <div className="hx-wa__spacer" />
              {guard?.enabled ? (
                <span className="hx-wa__send-guard-pill" title={t("发送保护实时状态")}>
                  {t("🛡 发送保护 开 · 拦截{count}", { count: guard.blocked_count ?? 0 })}
                </span>
              ) : (
                <span className="hx-wa__send-guard-pill hx-wa__send-guard-pill--off">{t("🛡 发送保护 关")}</span>
              )}
            </div>

            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                {t("发送保护 / 译发（敏感→🔒）")}
              </span>
              <Button
                variant="primary"
                onClick={() => {
                  if (
                    !window.confirm(
                      t(
                        "仅在【测试会话】启用发送保护：\n· 一级/二级 DLP 规则：拦截并替换为 🔒（含后台配置的关键词）\n· 三级规则：只报警，不拦截发送\n· 内置敏感类型（手机号/邮箱等）同样替换\n不要在真实客户会话使用。确认？"
                      )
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
                {t("启用")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.sendGuard?.disable?.().then(() => void refreshSafety());
                }}
              >
                {t("关闭")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.sendGuard?.refreshPolicies?.().then(() => void refreshSafety());
                }}
              >
                {t("刷新规则")}
              </Button>
              <Button variant="ghost" onClick={() => void refreshSafety()}>
                {t("刷新状态")}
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
                    {guard.enabled
                      ? t("已开启（{placeholder}）", { placeholder: guard.placeholder ?? "🔒" })
                      : t("未开启")}
                  </Badge>
                  <Badge tone={guard.outbound_translation_enabled ? "success" : "neutral"}>
                    {t("译发确认")} {guard.outbound_translation_enabled ? t("开") : t("关")}
                  </Badge>
                  <Badge tone={(guard.backend_policy_count ?? 0) > 0 ? "success" : "warning"}>
                    {t("规则 {count}", {
                      count:
                        typeof guard.policy_rule_count === "number" &&
                        typeof guard.backend_policy_count === "number" &&
                        guard.policy_rule_count !== guard.backend_policy_count
                          ? `${guard.policy_rule_count}/${guard.backend_policy_count}`
                          : (guard.policy_rule_count ?? guard.backend_policy_count ?? 0)
                    })}
                    {guard.backend_policy_configured === false ? t("（未登录/无 token）") : ""}
                  </Badge>
                  <span>{t("拦截 {count}", { count: guard.blocked_count ?? 0 })}</span>
                  <span>{t("队列 {count}", { count: guard.local_queue_total ?? 0 })}</span>
                </span>
              ) : null}
            </div>

            <div className="hx-wa__bar" style={{ borderTop: "none" }}>
              <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                {t("最近消息数字 DLP 锁定")}
              </span>
              <Button
                variant="primary"
                onClick={() => {
                  if (
                    !window.confirm(
                      t("仅在【测试会话】启用最近10条消息数字 DLP：检测到疑似敏感数字序列（手机号/银行卡/拆分号码等）将立即锁定会话、禁止输入与发送。不要在真实客户会话使用。确认？")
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
                {t("启用")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void tg.recentDlp?.disable?.().then(() => void refreshSafety());
                }}
              >
                {t("关闭")}
              </Button>
              <Button variant="ghost" onClick={() => void refreshSafety()}>
                {t("刷新状态")}
              </Button>
              {user?.role === "Admin" || user.role === "Manager" ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (
                      !window.confirm(
                        t("以 Admin 身份解锁当前会话。解锁会重扫最近10条，风险仍在将被拒绝并重新锁定。确认？")
                      )
                    ) {
                      return;
                    }
                    void tg.recentDlp?.unlock?.("Admin").then(() => void refreshSafety());
                  }}
                >
                  {t("解锁")}
                </Button>
              ) : (
                <Badge tone="warning">{t("当前角色不可解锁")}</Badge>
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
                    {dlp.locked ? t("已锁定") : dlp.enabled ? t("监控中") : t("未启用")}
                  </Badge>
                  <span>{t("锁定 {count}", { count: dlp.lock_count ?? 0 })}</span>
                  <span>{t("报警 {count}", { count: dlp.alert_count ?? 0 })}</span>
                  <span>{t("拦截输入 {count}", { count: dlp.blocked_input_count ?? 0 })}</span>
                  <span>{t("队列 {count}", { count: dlp.local_queue_total ?? 0 })}</span>
                </span>
              ) : null}
            </div>
            {dlp?.locked ? (
              <Alert tone="danger">
                {t("当前会话已被安全锁定：最近消息检测到疑似敏感数字序列。已暂停输入与发送，解锁请联系 Manager / Admin。")}
              </Alert>
            ) : null}
          </div>
        ) : null}
      </div>

      <div ref={regionRef} className="hx-wa__region" aria-label={t("Telegram Web 容器")}>
        {!active ? (
          <div className="hx-wa__placeholder">{t("Telegram 视图已隐藏（弹层打开中）")}</div>
        ) : status.state === "loading" || status.state === "disabled" ? (
          <div className="hx-wa__placeholder">{t("正在加载 Telegram Web…")}</div>
        ) : null}
      </div>
    </div>
  );
}
