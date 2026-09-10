import { t } from "../../i18n/t";
import { Button, Badge, Alert } from "@hx/ui";
import { desktopCapabilities } from "../../auth/rbac";
import type { ArchiveTraceHint, ArchiveTraceStatus } from "./types";

type Caps = ReturnType<typeof desktopCapabilities>;

export interface WaToolsPanelProps {
  toolsOpen: boolean;
  onToggleTools: () => void;
  caps: Caps;
  archiveTrace: ArchiveTraceStatus | null;
  archiveHint: ArchiveTraceHint | null;
  archiveRefreshing: boolean;
  guard: SendGuardStatus | null;
  guardDiag: unknown;
  dlp: RecentDlpStatus | null;
  onRefreshArchive: () => void;
  onEnableGuard: () => void;
  onDisableGuard: () => void;
  onRefreshGuardPolicies: () => void;
  onRefreshGuard: () => void;
  onRunGuardDiag: () => void;
  onClearGuardDiag: () => void;
  onEnableDlp: () => void;
  onDisableDlp: () => void;
  onRefreshDlp: () => void;
  onAdminUnlockDlp: () => void;
}

export const WaToolsPanel = ({
  toolsOpen,
  onToggleTools,
  caps,
  archiveTrace,
  archiveHint,
  archiveRefreshing,
  guard,
  guardDiag,
  dlp,
  onRefreshArchive,
  onEnableGuard,
  onDisableGuard,
  onRefreshGuardPolicies,
  onRefreshGuard,
  onRunGuardDiag,
  onClearGuardDiag,
  onEnableDlp,
  onDisableDlp,
  onRefreshDlp,
  onAdminUnlockDlp
}: WaToolsPanelProps) => (
  <div className="hx-wa__accordion">
    <button type="button" className="hx-wa__accordion-trigger" aria-expanded={toolsOpen} onClick={onToggleTools}>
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
        <Badge tone="success">{t("脱敏")}</Badge>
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
            {archiveTrace?.installed
              ? t("已注入")
              : archiveHint?.deferred
                ? t("等待 WhatsApp 会话")
                : t("等待 WhatsApp Store")}
          </Badge>
          {archiveTrace?.last_error ? (
            <span title={archiveTrace.last_error}>
              <Badge tone="danger">{t("同步异常")}</Badge>
            </span>
          ) : null}
          <div className="hx-wa__spacer" />
          <Button variant="ghost" disabled={archiveRefreshing} onClick={onRefreshArchive}>
            {archiveRefreshing ? t("刷新中…") : t("刷新归档状态")}
          </Button>
        </div>
        {archiveHint?.message ? (
          <div style={{ padding: "0 var(--hx-space-3) var(--hx-space-2)" }}>
            <Alert tone={archiveTrace?.enabled && archiveTrace?.installed ? "success" : "warning"}>
              {t(archiveHint.message)}
            </Alert>
          </div>
        ) : null}
        <div className="hx-wa__bar" style={{ borderTop: "none" }}>
          <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>Visible Privacy Redaction</span>
          <Badge tone="success">{t("默认开启")}</Badge>
          {caps.canDisableVisibleRedaction ? (
            <Button variant="ghost" disabled title={t("MVP4.8 保持强制开启，后续通过受控策略调整")}>
              {t("关闭脱敏(dev disabled)")}
            </Button>
          ) : (
            <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-secondary)" }}>
              {t("当前角色不可关闭隐私脱敏")}
            </span>
          )}
          <div className="hx-wa__spacer" />
          {guard?.enabled ? (
            <span className="hx-wa__send-guard-pill" title={t("发送保护实时状态")}>
              {t("🛡 发送保护 开 · 输入消毒{sanitized} · 手势{gesture} · 拦截{blocked} · 占位符已发{sent}", {
                sanitized: guard.input_sanitized_count ?? 0,
                gesture: guard.send_gesture_count ?? 0,
                blocked: guard.blocked_count ?? 0,
                sent: guard.placeholder_sent_count ?? 0
              })}
            </span>
          ) : (
            <span className="hx-wa__send-guard-pill hx-wa__send-guard-pill--off">{t("🛡 发送保护 关")}</span>
          )}
        </div>
        <div className="hx-wa__bar" style={{ borderTop: "none" }}>
          <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
            {t("发送保护（一级/二级→🔒，三级仅报警）")}
          </span>
          <Button variant="primary" onClick={onEnableGuard}>
            {t("启用")}
          </Button>
          {caps.canDisableSendGuard ? (
            <Button variant="ghost" onClick={onDisableGuard}>
              {t("关闭")}
            </Button>
          ) : (
            <Badge tone="warning">{t("当前角色不可关闭 Send Guard")}</Badge>
          )}
          <Button variant="ghost" onClick={onRefreshGuardPolicies}>
            {t("刷新规则")}
          </Button>
          <Button variant="ghost" onClick={onRefreshGuard}>
            {t("刷新状态")}
          </Button>
          <Button variant={guardDiag != null ? "primary" : "ghost"} onClick={onRunGuardDiag}>
            {guardDiag != null ? t("关闭诊断") : t("诊断")}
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
              <Badge tone={(guard.backend_policy_count ?? 0) > 0 ? "success" : "warning"}>
                {t("规则 {count}", { count: guard.backend_policy_count ?? 0 })}
                {(guard.policy_keyword_rule_count ?? 0) > 0
                  ? t("（词 {count}）", { count: guard.policy_keyword_rule_count ?? 0 })
                  : ""}
                {guard.backend_policy_configured === false ? t("（未登录/无 token）") : ""}
              </Badge>
              <span>{t("拦截 {count}", { count: guard.blocked_count ?? 0 })}</span>
              <span>{t("占位符已发 {count}", { count: guard.placeholder_sent_count ?? 0 })}</span>
              <span>{t("未发 {count}", { count: guard.blocked_no_send_count ?? 0 })}</span>
              <Badge tone={(guard.post_send_leak_count ?? 0) > 0 ? "danger" : "neutral"}>
                {t("泄漏 {count}", { count: guard.post_send_leak_count ?? 0 })}
              </Badge>
              <Badge tone={guard.backend_alert_status === "synced" ? "success" : "warning"}>
                {t("后台报警")} {guard.backend_alert_status === "synced" ? t("已同步") : t("待同步")}
              </Badge>
            </span>
          ) : null}
        </div>
        {guard && (guard.blocked_count ?? 0) > 0 ? (
          <Alert tone="warning">
            {t("已拦截敏感信息，原文未发送，已替换为安全占位符 {placeholder}。发送保护已开启，敏感信息禁止外发。", {
              placeholder: guard.placeholder ?? "🔒"
            })}
          </Alert>
        ) : null}
        {guard && (guard.post_send_leak_count ?? 0) > 0 ? (
          <Alert tone="danger">{t("检测到疑似已发送敏感信息，请管理员处理（HX 不自动撤回/删除）。")}</Alert>
        ) : null}
        {guardDiag != null ? (
          <div className="hx-wa__diag" style={{ position: "relative", inset: "auto", maxHeight: 220 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Alert tone="info">{t("发送保护三层诊断（只读，无原文）：layer1 命中 / layer2 时序 / layer3 读取。")}</Alert>
              <Button variant="ghost" onClick={onClearGuardDiag}>
                {t("收起")}
              </Button>
            </div>
            <pre className="hx-wa__diag-json">{JSON.stringify(guardDiag, null, 2)}</pre>
          </div>
        ) : null}
        <div className="hx-wa__bar" style={{ borderTop: "none" }}>
          <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
            {t("最近10条数字 DLP 锁定（仅测试会话）")}
          </span>
          <Button variant="primary" onClick={onEnableDlp}>
            {t("启用")}
          </Button>
          {caps.canManageDlpRules ? (
            <Button variant="ghost" onClick={onDisableDlp}>
              {t("关闭")}
            </Button>
          ) : (
            <Badge tone="warning">{t("DLP 只读")}</Badge>
          )}
          <Button variant="ghost" onClick={onRefreshDlp}>
            {t("刷新状态")}
          </Button>
          {caps.canAdminUnlock ? (
            <Button variant="ghost" onClick={onAdminUnlockDlp}>
              {t("Admin解锁(dev)")}
            </Button>
          ) : (
            <Badge tone="warning">{t("当前角色不可 Admin Unlock")}</Badge>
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
              <span>{t("去重 {count}", { count: dlp.dedup_skipped_count ?? 0 })}</span>
              <Badge tone={dlp.backend_alert_status === "synced" ? "success" : "warning"}>
                {t("后台")} {dlp.backend_alert_status === "synced" ? t("已同步") : t("待同步")}
              </Badge>
            </span>
          ) : null}
        </div>
        {dlp?.locked ? (
          <Alert tone="danger">
            {t(
              "当前会话已被安全锁定：最近 10 条自己发出的消息检测到疑似敏感数字序列（{types}）。已暂停输入与发送，解锁请联系 Manager / Admin。",
              { types: (dlp.lock_risk_types ?? []).join(" / ") || t("数字序列疑似") }
            )}
          </Alert>
        ) : null}
      </div>
    ) : null}
  </div>
);
