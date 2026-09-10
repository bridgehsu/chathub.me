import { t } from "../../i18n/t";
import { Button, Badge, Alert } from "@hx/ui";
import type {
  ArchiveTraceHint,
  ArchiveTraceStatus,
  DlpStatus,
  GuardStatus,
  RedactionStatus
} from "./types";

export interface TgToolsPanelProps {
  toolsOpen: boolean;
  onToggleTools: () => void;
  archiveTrace: ArchiveTraceStatus | null;
  archiveHint: ArchiveTraceHint | null;
  archiveRefreshing: boolean;
  guard: GuardStatus | null;
  dlp: DlpStatus | null;
  redaction: RedactionStatus | null;
  canAdminUnlock: boolean;
  onRefreshArchive: () => void;
  onEnableGuard: () => void;
  onDisableGuard: () => void;
  onRefreshGuardPolicies: () => void;
  onRefreshSafety: () => void;
  onEnableDlp: () => void;
  onDisableDlp: () => void;
  onAdminUnlockDlp: () => void;
}

export const TgToolsPanel = ({
  toolsOpen,
  onToggleTools,
  archiveTrace,
  archiveHint,
  archiveRefreshing,
  guard,
  dlp,
  redaction,
  canAdminUnlock,
  onRefreshArchive,
  onEnableGuard,
  onDisableGuard,
  onRefreshGuardPolicies,
  onRefreshSafety,
  onEnableDlp,
  onDisableDlp,
  onAdminUnlockDlp
}: TgToolsPanelProps) => (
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
          <Button variant="ghost" disabled={archiveRefreshing} onClick={onRefreshArchive}>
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
          <Button variant="primary" onClick={onEnableGuard}>
            {t("启用")}
          </Button>
          <Button variant="ghost" onClick={onDisableGuard}>
            {t("关闭")}
          </Button>
          <Button variant="ghost" onClick={onRefreshGuardPolicies}>
            {t("刷新规则")}
          </Button>
          <Button variant="ghost" onClick={onRefreshSafety}>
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
          <Button variant="primary" onClick={onEnableDlp}>
            {t("启用")}
          </Button>
          <Button variant="ghost" onClick={onDisableDlp}>
            {t("关闭")}
          </Button>
          <Button variant="ghost" onClick={onRefreshSafety}>
            {t("刷新状态")}
          </Button>
          {canAdminUnlock ? (
            <Button variant="ghost" onClick={onAdminUnlockDlp}>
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

        {archiveHint?.message ? <Alert tone="warning">{t(archiveHint.message)}</Alert> : null}
      </div>
    ) : null}
  </div>
);
