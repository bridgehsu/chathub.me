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
  backendOnline: boolean;
  archiveTrace: ArchiveTraceStatus | null;
  archiveHint: ArchiveTraceHint | null;
  archiveRefreshing: boolean;
  guard: GuardStatus | null;
  dlp: DlpStatus | null;
  redaction: RedactionStatus | null;
  canAdminUnlock: boolean;
  onRefreshArchive: () => void;
  onEnableRedaction: () => void;
  onEnableGuard: () => void;
  onDisableGuard: () => void;
  onRefreshGuardPolicies: () => void;
  onRefreshSafety: () => void;
  onEnableDlp: () => void;
  onDisableDlp: () => void;
  onAdminUnlockDlp: () => void;
  onOpenTts: () => void;
  onOpenVoiceSample?: () => void;
}

export const TgToolsPanel = ({
  toolsOpen,
  onToggleTools,
  backendOnline,
  archiveTrace,
  archiveHint,
  archiveRefreshing,
  guard,
  dlp,
  redaction,
  canAdminUnlock,
  onRefreshArchive,
  onEnableRedaction,
  onEnableGuard,
  onDisableGuard,
  onRefreshGuardPolicies,
  onRefreshSafety,
  onEnableDlp,
  onDisableDlp,
  onAdminUnlockDlp,
  onOpenTts,
  onOpenVoiceSample
}: TgToolsPanelProps) => (
  <div className="hx-wa__accordion">
    <button type="button" className="hx-wa__accordion-trigger" aria-expanded={toolsOpen} onClick={onToggleTools}>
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
          <Button variant="ghost" disabled={archiveRefreshing} onClick={onRefreshArchive}>
            {archiveRefreshing ? "刷新中…" : "刷新归档状态"}
          </Button>
        </div>

        <div className="hx-wa__bar" style={{ borderTop: "none" }}>
          <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>可见脱敏（电话/邮箱）</span>
          <Badge tone="success">登录后自动开启</Badge>
          <Button variant="ghost" onClick={onEnableRedaction}>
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
          <Button variant="primary" onClick={onEnableGuard}>
            启用
          </Button>
          <Button variant="ghost" onClick={onDisableGuard}>
            关闭
          </Button>
          <Button variant="ghost" onClick={onRefreshGuardPolicies}>
            刷新规则
          </Button>
          <Button variant="ghost" onClick={onRefreshSafety}>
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
          <Button variant="primary" onClick={onEnableDlp}>
            启用
          </Button>
          <Button variant="ghost" onClick={onDisableDlp}>
            关闭
          </Button>
          <Button variant="ghost" onClick={onRefreshSafety}>
            刷新状态
          </Button>
          {canAdminUnlock ? (
            <Button variant="ghost" onClick={onAdminUnlockDlp}>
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
            {backendOnline ? "合成后以音频附件发到当前 Telegram 会话" : "后端离线，暂不可用"}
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

        {archiveHint?.message ? <Alert tone="warning">{archiveHint.message}</Alert> : null}
      </div>
    ) : null}
  </div>
);
