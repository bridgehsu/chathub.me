/*
 * DLP 规则与报警。接入 /dlp/policies、/dlp/alerts、/dlp/stats（M3.11）。
 * RBAC：Admin 增删改启停；Manager 只读 + 可确认报警；Agent 不可见。
 * 红线：只展示规则名/等级/类型/条件摘要/hash/类型计数；报警 metadata 仅 sensitive_types/counts，无原文。
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Alert, Button, Modal, Input, Select, Tabs } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { dlpUiCaps } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { Pagination } from "../../components/Pagination";
import { MonitorTablePanel } from "../../components/MonitorTablePanel";
import {
  MonitorThemeProvider,
  Table,
  type TableColumn,
} from "../monitor/components/AntdUi";
import {
  listPolicies,
  listAlerts,
  listSessionLocks,
  getDlpStats,
  createPolicy,
  updatePolicy,
  deletePolicy,
  setPolicyEnabled,
  ackAlert,
  unlockSessionLock,
  getAlert,
  getSessionLock,
  getDlpNotifySettings,
  updateDlpNotifySettings,
  testDlpNotifySettings,
  getDlpModelReviewSettings,
  updateDlpModelReviewSettings,
  testDlpModelReviewSettings,
} from "../../api/dlpApi";
import { useDlpAlertNotify } from "../../state/DlpAlertNotifyContext";
import { ApiError } from "../../api/errors";
import type {
  DlpAlert,
  DlpModelReviewSettings,
  DlpNotifySettings,
  DlpPolicy,
  DlpSessionLock,
  DlpStats,
} from "../../api/types";
import { t, useLocale } from "../../i18n";

const DEFAULT_PAGE_SIZE = 20;

type Level = "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY";

const LEVEL_BADGE: Record<
  string,
  { tone: "danger" | "warning" | "info" | "neutral"; label: string }
> = {
  LEVEL_1_LOCK_CHAT: { tone: "danger", label: "一级·锁定会话" },
  LEVEL_2_REPLACE_AND_ALERT: { tone: "warning", label: "二级·替换发送" },
  LEVEL_3_ALERT_ONLY: { tone: "info", label: "三级·仅报警" },
};
const levelBadge = (lvl: string) => {
  const entry = LEVEL_BADGE[lvl];
  return entry
    ? { tone: entry.tone, label: t(entry.label) }
    : { tone: "neutral" as const, label: lvl };
};

const LEVEL_OPTS = [
  { value: "LEVEL_1_LOCK_CHAT", label: "一级·锁定会话" },
  { value: "LEVEL_2_REPLACE_AND_ALERT", label: "二级·替换发送" },
  { value: "LEVEL_3_ALERT_ONLY", label: "三级·仅报警" },
];
const RULE_TYPE_OPTS = [
  { value: "SENSITIVE_TYPE", label: "敏感类型" },
  { value: "KEYWORD", label: "关键词" },
  { value: "REGEX", label: "正则" },
  { value: "RECENT_10_WINDOW", label: "最近10条窗口" },
];
const SENSITIVE_OPTS = [
  { value: "PHONE", label: "手机号 PHONE" },
  { value: "EMAIL", label: "邮箱 EMAIL" },
  { value: "BANK_CARD", label: "银行卡 BANK_CARD" },
  { value: "CRYPTO_ADDRESS", label: "加密地址 CRYPTO_ADDRESS" },
  { value: "MNEMONIC", label: "助记词 MNEMONIC" },
  { value: "ADDRESS", label: "地址 ADDRESS" },
];
const RULE_TYPE_LABEL: Record<string, string> = Object.fromEntries(
  RULE_TYPE_OPTS.map((o) => [o.value, o.label])
);

function actionsForLevel(level: Level): string[] {
  if (level === "LEVEL_1_LOCK_CHAT") return ["lock_chat", "require_admin_unlock", "backend_alert"];
  if (level === "LEVEL_2_REPLACE_AND_ALERT")
    return ["replace_with_placeholder", "block_send", "backend_alert"];
  return ["alert_only", "backend_alert"];
}

function summarizeConditions(
  ruleType: string,
  conditions: Record<string, unknown> | undefined
): string {
  if (!conditions) return "—";
  if (ruleType === "KEYWORD") {
    const kws = Array.isArray(conditions.keywords) ? (conditions.keywords as string[]) : [];
    if (!kws.length) return t("关键词：—");
    const preview = kws.slice(0, 3).join("、");
    return kws.length > 3
      ? t("关键词：{preview}…(+{extra})", { preview, extra: kws.length - 3 })
      : t("关键词：{preview}", { preview });
  }
  if (ruleType === "SENSITIVE_TYPE") {
    const types = Array.isArray(conditions.sensitive_types)
      ? (conditions.sensitive_types as string[])
      : [];
    return types.length ? t("类型：{types}", { types: types.join("、") }) : t("类型：—");
  }
  if (ruleType === "REGEX") {
    const regex = typeof conditions.regex === "string" ? conditions.regex : "";
    return regex
      ? t("正则：{regex}", {
          regex: regex.length > 24 ? `${regex.slice(0, 24)}…` : regex,
        })
      : t("正则：—");
  }
  if (ruleType === "RECENT_10_WINDOW") {
    const th =
      typeof conditions.digit_unit_threshold === "number" ? conditions.digit_unit_threshold : 9;
    const win =
      typeof conditions.recent_window_size === "number" ? conditions.recent_window_size : 10;
    return t("最近 {win} 条自己发出的 · 数字单元 ≥ {th}", { win, th });
  }
  return "—";
}

function alertMetaSummary(metadata: Record<string, unknown> | undefined): string {
  if (!metadata) return "—";
  const types = Array.isArray(metadata.sensitive_types)
    ? (metadata.sensitive_types as string[])
    : [];
  const counts =
    metadata.counts && typeof metadata.counts === "object"
      ? Object.entries(metadata.counts as Record<string, number>)
          .map(([k, v]) => `${k}:${v}`)
          .join(" ")
      : "";
  const parts = [types.length ? types.join(",") : "", counts].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

interface DlpBundle {
  policies: DlpPolicy[];
  stats: DlpStats;
}

const LOCK_SOURCE_LABEL: Record<string, string> = {
  recent_message_dlp: "最近消息 DLP",
  send_guard: "发送策略 DLP",
};

const TELEGRAM_NOTIFY_LABEL: Record<string, { label: string; tone: "success" | "danger" | "neutral" | "warning" }> = {
  sent: { label: "已推送", tone: "success" },
  failed: { label: "推送失败", tone: "danger" },
  disabled: { label: "未启用", tone: "neutral" },
  not_configured: { label: "未配置", tone: "warning" },
};

function buildPolicyMap(policies: DlpPolicy[] | undefined): Map<string, DlpPolicy> {
  return new Map((policies ?? []).map((p) => [p.id, p]));
}

/** 命中规则：规则类型 · 规则名称；无 rule_ids 时回退 metadata 敏感类型。 */
function formatRuleHitReason(
  ruleIds: string[] | undefined,
  policyById: Map<string, DlpPolicy>,
  metadata?: Record<string, unknown>
): string {
  const ids = ruleIds?.length ? ruleIds : [];
  if (ids.length) {
    const groups = new Map<string, string[]>();
    const unknown: string[] = [];
    for (const id of ids) {
      const policy = policyById.get(id);
      if (policy) {
        const typeLabel = t(RULE_TYPE_LABEL[policy.rule_type] ?? policy.rule_type);
        const names = groups.get(typeLabel) ?? [];
        names.push(policy.name);
        groups.set(typeLabel, names);
      } else {
        unknown.push(id);
      }
    }
    const parts = Array.from(groups.entries()).map(([typeLabel, names]) =>
      t("{typeLabel} · {names}", { typeLabel, names: names.join("、") })
    );
    if (unknown.length) parts.push(...unknown);
    return parts.length ? parts.join("；") : "—";
  }
  const types = Array.isArray(metadata?.sensitive_types)
    ? (metadata.sensitive_types as string[])
    : [];
  if (types.length) {
    return t("敏感类型 · {types}", { types: types.join("、") });
  }
  return "—";
}

/** 锁定原因：触发的规则类型 + 规则名称；无 rule_ids 时回退 metadata / 来源。 */
function formatLockReason(lock: DlpSessionLock, policyById: Map<string, DlpPolicy>): string {
  const fromRules = formatRuleHitReason(lock.rule_ids, policyById, lock.metadata);
  if (fromRules !== "—") return fromRules;
  if (lock.lock_reason && lock.lock_reason !== "level1_lock") {
    return lock.lock_reason;
  }
  return t(LOCK_SOURCE_LABEL[lock.lock_source] ?? lock.lock_reason ?? "—");
}

function formatAlertReason(alert: DlpAlert, policyById: Map<string, DlpPolicy>): string {
  const rc = typeof alert.metadata?.reason_code === "string" ? alert.metadata.reason_code : "";
  if (rc === "ai_model_review" || alert.source === "ai_model_review") {
    const level = typeof alert.metadata?.ai_risk_level === "string" ? alert.metadata.ai_risk_level : "";
    return level ? t("模型判断 · {level}", { level }) : t("模型判断");
  }
  if (rc === "违规删除聊天" || alert.rule_ids?.includes("seed_l3_delete_chat"))
    return t("违规删除聊天");
  if (rc === "违规清空聊天" || alert.rule_ids?.includes("seed_l3_clear_chat"))
    return t("违规清空聊天");
  if (rc === "进行退群操作" || alert.rule_ids?.includes("seed_l3_leave_group"))
    return t("进行退群操作");
  if (rc === "违规删除" || rc === "DELETE_VIOLATION") return t("违规删除");
  if (alert.rule_ids?.includes("seed_l3_delete_has_digit")) return t("违规删除");
  if (alert.source === "desktop_delete_guard") return t("违规删除");
  return formatRuleHitReason(alert.rule_ids, policyById, alert.metadata);
}

function metaDetailLines(metadata: Record<string, unknown> | undefined): string[] {
  if (!metadata) return [];
  const lines: string[] = [];
  const types = Array.isArray(metadata.sensitive_types) ? (metadata.sensitive_types as string[]) : [];
  if (types.length) lines.push(t("敏感类型：{types}", { types: types.join(", ") }));
  if (metadata.counts && typeof metadata.counts === "object") {
    lines.push(
      t("计数：{counts}", {
        counts: Object.entries(metadata.counts as Record<string, number>)
          .map(([k, v]) => `${k}:${v}`)
          .join(" "),
      })
    );
  }
  if (typeof metadata.reason_code === "string")
    lines.push(t("原因码：{code}", { code: metadata.reason_code }));
  if (typeof metadata.risk_hash === "string")
    lines.push(t("风险 hash：{hash}…", { hash: metadata.risk_hash.slice(0, 16) }));
  if (typeof metadata.level === "string")
    lines.push(t("等级：{level}", { level: metadata.level }));
  if (typeof metadata.ai_risk_level === "string")
    lines.push(t("AI 风险等级：{level}", { level: metadata.ai_risk_level }));
  if (Array.isArray(metadata.ai_reasons) && metadata.ai_reasons.length) {
    lines.push(
      t("AI 原因：{reasons}", {
        reasons: (metadata.ai_reasons as unknown[])
          .filter((r): r is string => typeof r === "string")
          .join("；"),
      })
    );
  }
  if (typeof metadata.ai_message === "string" && metadata.ai_message.trim()) {
    lines.push(t("AI 摘要：{message}", { message: metadata.ai_message }));
  }
  if (typeof metadata.model_status === "string") {
    lines.push(t("模型状态：{status}", { status: metadata.model_status }));
  }
  if (metadata.degraded === true) lines.push(t("模型降级：是"));
  return lines;
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "danger" | "warning" | "info" | "neutral";
}) {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return (
    <div
      style={{
        minWidth: 0,
        padding: "var(--hx-space-3)",
        border: "1px solid var(--hx-border)",
        borderRadius: "var(--hx-radius-md)",
      }}
    >
      <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>{label}</div>
      <div style={{ fontSize: "22px", fontWeight: 600 }}>
        <Badge tone={tone}>{n}</Badge>
      </div>
    </div>
  );
}

export function DlpPoliciesPage() {
  useLocale();
  const { user, matrix } = useAuth();
  const caps = dlpUiCaps(matrix, user?.role ?? null);
  const { refreshPendingCount } = useDlpAlertNotify();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState("rules");
  const [lockPage, setLockPage] = useState(1);
  const [lockPageSize, setLockPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [alertPage, setAlertPage] = useState(1);
  const [alertPageSize, setAlertPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [lockStatus, setLockStatus] = useState<"locked" | "unlocked" | "all">("all");
  const [alertStatus, setAlertStatus] = useState<"open" | "acknowledged" | "all">("all");
  const [detailLockId, setDetailLockId] = useState<string | null>(null);
  const [detailAlertId, setDetailAlertId] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync<DlpBundle>(async () => {
    const [policies, stats] = await Promise.all([listPolicies(), getDlpStats()]);
    return { policies, stats };
  }, []);

  const locksQuery = useAsync(
    () => listSessionLocks({ page: lockPage, page_size: lockPageSize, status: lockStatus }),
    [lockPage, lockPageSize, lockStatus, tab]
  );

  const alertsQuery = useAsync(
    () => listAlerts({ page: alertPage, page_size: alertPageSize, status: alertStatus }),
    [alertPage, alertPageSize, alertStatus, tab]
  );

  const lockDetail = useAsync(async () => {
    if (!detailLockId) return null;
    return getSessionLock(detailLockId);
  }, [detailLockId]);

  const alertDetail = useAsync(async () => {
    if (!detailAlertId) return null;
    return getAlert(detailAlertId);
  }, [detailAlertId]);

  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<DlpPolicy | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (
      tabParam === "rules" ||
      tabParam === "locks" ||
      tabParam === "alerts" ||
      tabParam === "notify" ||
      tabParam === "model-review"
    )
      setTab(tabParam);
  }, [searchParams]);

  const notifyQuery = useAsync(() => getDlpNotifySettings(), [tab]);
  const modelReviewQuery = useAsync(() => getDlpModelReviewSettings(), [tab]);

  async function runMutation(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("操作失败。"));
    }
  }

  async function handleDelete(policy: DlpPolicy) {
    // eslint-disable-next-line no-alert
    if (
      !window.confirm(
        t("确认删除规则「{name}」？删除后桌面端将不再使用该规则。", { name: policy.name })
      )
    )
      return;
    setBusyId(policy.id);
    try {
      await runMutation(() => deletePolicy(policy.id));
    } finally {
      setBusyId(null);
    }
  }

  const policyById = buildPolicyMap(data?.policies);

  const policyCols: TableColumn<DlpPolicy>[] = [
    { key: "name", header: t("规则名称") },
    {
      key: "level",
      header: t("等级"),
      render: (r) => <Badge tone={levelBadge(r.level).tone}>{levelBadge(r.level).label}</Badge>,
    },
    {
      key: "rule_type",
      header: t("类型"),
      render: (r) => t(RULE_TYPE_LABEL[r.rule_type] ?? r.rule_type),
    },
    {
      key: "conditions",
      header: t("条件摘要"),
      render: (r) => (
        <span className="hx-page-sub">{summarizeConditions(r.rule_type, r.conditions)}</span>
      ),
    },
    { key: "priority", header: t("优先级") },
    {
      key: "enabled",
      header: t("状态"),
      render: (r) => (
        <Badge tone={r.enabled ? "success" : "neutral"}>
          {r.enabled ? t("启用") : t("停用")}
        </Badge>
      ),
    },
    {
      key: "ops",
      header: t("操作"),
      fixed: "right",
      width: 220,
      render: (r) =>
        caps.canManagePolicies ? (
          <span className="hx-row" style={{ justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="hx-monitor-op" onClick={() => setEditing(r)}>
              {t("编辑")}
            </button>
            <button
              type="button"
              className="hx-monitor-op"
              disabled={busyId === r.id}
              onClick={() => void runMutation(() => setPolicyEnabled(r.id, !r.enabled))}
            >
              {r.enabled ? t("停用") : t("启用")}
            </button>
            <button
              type="button"
              className="hx-monitor-op hx-monitor-op--danger"
              disabled={busyId === r.id}
              onClick={() => void handleDelete(r)}
            >
              {t("删除")}
            </button>
          </span>
        ) : (
          <span className="hx-page-sub">{t("只读")}</span>
        ),
    },
  ];

  const alertCols: TableColumn<DlpAlert>[] = [
    {
      key: "created_at",
      header: t("时间"),
      render: (r) => new Date(r.created_at).toLocaleString(),
    },
    {
      key: "username",
      header: t("账号"),
      render: (r) => r.username ?? "—",
    },
    {
      key: "role",
      header: t("角色"),
      render: (r) => r.role ?? "—",
    },
    {
      key: "platform",
      header: t("平台"),
      render: (r) => r.platform ?? "—",
    },
    {
      key: "alert_reason",
      header: t("报警原因"),
      render: (r) => formatAlertReason(r, policyById),
    },
    {
      key: "metadata",
      header: t("类型/计数"),
      render: (r) => <span className="hx-page-sub">{alertMetaSummary(r.metadata)}</span>,
    },
    {
      key: "action_taken",
      header: t("动作"),
      render: (r) => r.action_taken ?? "—",
    },
    {
      key: "status",
      header: t("状态"),
      render: (r) => (
        <Badge tone={r.status === "open" ? "warning" : "success"}>
          {r.status === "open" ? t("待处理") : t("已处理")}
        </Badge>
      ),
    },
    {
      key: "telegram_notify",
      header: t("TG 推送"),
      render: (r) => {
        const st = r.telegram_notify_status;
        if (!st) return "—";
        const info = TELEGRAM_NOTIFY_LABEL[st];
        return info ? <Badge tone={info.tone}>{t(info.label)}</Badge> : st;
      },
    },
    {
      key: "ops",
      header: t("操作"),
      fixed: "right",
      width: 160,
      render: (r) => (
        <span className="hx-row" style={{ justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
          <button type="button" className="hx-monitor-op" onClick={() => setDetailAlertId(r.id)}>
            {t("详情")}
          </button>
          {caps.canAckAlerts && r.status === "open" ? (
            <button
              type="button"
              className="hx-monitor-op"
              onClick={() =>
                void runMutation(() =>
                  ackAlert(r.id).then(() => {
                    alertsQuery.reload();
                    void refreshPendingCount();
                  })
                )
              }
            >
              {t("确认")}
            </button>
          ) : null}
        </span>
      ),
    },
  ];

  const lockCols: TableColumn<DlpSessionLock>[] = [
    {
      key: "locked_at",
      header: t("触发时间"),
      render: (r) => new Date(r.locked_at).toLocaleString(),
    },
    {
      key: "username",
      header: t("账号"),
      render: (r) => r.username ?? r.user_id.slice(0, 8) + "…",
    },
    {
      key: "role",
      header: t("触发角色"),
      render: (r) => r.role ?? "—",
    },
    {
      key: "platform",
      header: t("触发平台"),
      render: (r) => r.platform ?? "—",
    },
    {
      key: "account_env_id",
      header: t("会话环境"),
      render: (r) => (r.account_env_id ? `${r.account_env_id.slice(0, 12)}…` : "—"),
    },
    {
      key: "lock_reason",
      header: t("锁定原因"),
      render: (r) => formatLockReason(r, policyById),
    },
    {
      key: "lock_source",
      header: t("来源"),
      render: (r) => t(LOCK_SOURCE_LABEL[r.lock_source] ?? r.lock_source),
    },
    {
      key: "status",
      header: t("状态"),
      render: (r) => (
        <Badge tone={r.status === "locked" ? "danger" : "success"}>
          {r.status === "locked" ? t("锁定中") : t("已解除")}
        </Badge>
      ),
    },
    {
      key: "ops",
      header: t("操作"),
      fixed: "right",
      width: 180,
      render: (r) => (
        <span className="hx-row" style={{ justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
          <button type="button" className="hx-monitor-op" onClick={() => setDetailLockId(r.id)}>
            {t("详情")}
          </button>
          {caps.canManagePolicies && r.status === "locked" ? (
            <button
              type="button"
              className="hx-monitor-op"
              onClick={() =>
                void runMutation(() =>
                  unlockSessionLock(r.id).then(() => {
                    locksQuery.reload();
                    reload();
                  })
                )
              }
            >
              {t("解除锁定")}
            </button>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <MonitorThemeProvider>
    <div>
      <div className="hx-page-title">{t("DLP 规则与报警")}</div>
      {/* <Alert tone="info">
        三级策略：<b>一级</b>锁定会话 → <b>二级</b>替换为占位符发送 → <b>三级</b>仅后台报警。多规则命中按最高等级执行。
        所有报警仅存类型/数量/hash，<b>不含原文</b>。{caps.canManagePolicies ? "" : " 当前角色为只读。"}
      </Alert> */}

      <div className="hx-page-actions">
        {caps.canManagePolicies && (
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            {t("新建规则")}
          </Button>
        )}
        <Button variant="ghost" onClick={reload}>
          {t("刷新")}
        </Button>
      </div>

      {actionError && <Alert tone="danger">{actionError}</Alert>}

      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={() => false}>
        {(bundle) => (
          <>
            <div
              style={{
                margin: "var(--hx-space-3) 0",
                display: "grid",
                gap: "var(--hx-space-3)",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: "var(--hx-space-3)",
                }}
              >
                <Stat label={t("今日一级锁定")} value={bundle.stats.today_level1_locks} tone="danger" />
                <Stat
                  label={t("今日二级替换")}
                  value={bundle.stats.today_level2_replaces}
                  tone="warning"
                />
                <Stat label={t("今日三级报警")} value={bundle.stats.today_level3_alerts} tone="info" />
                <Stat
                  label={t("昨天一级锁定")}
                  value={bundle.stats.yesterday_level1_locks}
                  tone="danger"
                />
                <Stat
                  label={t("昨天二级替换")}
                  value={bundle.stats.yesterday_level2_replaces}
                  tone="warning"
                />
                <Stat
                  label={t("昨天三级报警")}
                  value={bundle.stats.yesterday_level3_alerts}
                  tone="info"
                />
                <Stat label={t("总的一级锁定")} value={bundle.stats.total_level1_locks} tone="danger" />
                <Stat
                  label={t("总的二级替换")}
                  value={bundle.stats.total_level2_replaces}
                  tone="warning"
                />
                <Stat label={t("总的三级报警")} value={bundle.stats.total_level3_alerts} tone="info" />
              </div>
              <div style={{ maxWidth: 220 }}>
                <Stat label={t("待处理报警")} value={bundle.stats.pending_alerts} tone="neutral" />
              </div>
            </div>

            {bundle.stats.by_policy?.length ? (
              <div style={{ marginBottom: "var(--hx-space-3)" }}>
                <div style={{ fontWeight: 600, marginBottom: "var(--hx-space-2)" }}>
                  {t("按规则命中（今日）")}
                </div>
                <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
                  {bundle.stats.by_policy.map((row) => {
                    const name =
                      bundle.policies.find((p) => p.id === row.policy_id)?.name ??
                      row.policy_id.slice(0, 8);
                    return (
                      <Badge key={row.policy_id} tone="neutral">
                        {name} · {row.count}
                      </Badge>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <Tabs
              value={tab}
              onChange={setTab}
              items={[
                { key: "rules", label: t("规则配置") },
                { key: "locks", label: t("锁定会话") },
                { key: "alerts", label: t("报警记录") },
                ...(caps.canManagePolicies
                  ? [
                      { key: "notify", label: t("报警推送") },
                      { key: "model-review", label: t("模型判断") },
                    ]
                  : []),
              ]}
            />

            {tab === "rules" ? (
              <>
                <div style={{ fontWeight: 600, margin: "var(--hx-space-3) 0 var(--hx-space-2)" }}>
                  {t("规则（{count} 条）", { count: bundle.policies.length })}
                </div>
                {bundle.policies.length ? (
                  <MonitorTablePanel>
                    <Table columns={policyCols} rows={bundle.policies} rowKey={(r) => r.id} scrollX />
                  </MonitorTablePanel>
                ) : (
                  <Alert tone="info">
                    {t("暂无规则。可新建关键词/敏感类型/正则规则，或依赖桌面端内置 fallback。")}
                  </Alert>
                )}
              </>
            ) : null}

            {tab === "locks" ? (
              <>
                <div className="hx-page-actions" style={{ marginTop: "var(--hx-space-3)" }}>
                  <Select
                    label={t("状态")}
                    options={[
                      { value: "locked", label: t("锁定中") },
                      { value: "unlocked", label: t("已解除") },
                      { value: "all", label: t("全部") },
                    ]}
                    value={lockStatus}
                    onChange={(e) => {
                      setLockPage(1);
                      setLockStatus(e.target.value as "locked" | "unlocked" | "all");
                    }}
                  />
                  <Button variant="ghost" onClick={() => void locksQuery.reload()}>
                    {t("刷新")}
                  </Button>
                </div>
                <div style={{ marginTop: "var(--hx-space-3)" }}>
                  <MonitorTablePanel>
                    <AsyncView
                      loading={locksQuery.loading}
                      error={locksQuery.error}
                      data={locksQuery.data}
                      onRetry={locksQuery.reload}
                      isEmpty={(p) => !p.data.length}
                      emptyTitle={t("暂无锁定会话")}
                    >
                      {(page) => (
                        <>
                          <Table columns={lockCols} rows={page.data} rowKey={(r) => r.id} scrollX />
                          <Pagination
                            current={lockPage}
                            total={page.pagination.filtered_total}
                            pageSize={lockPageSize}
                            onChange={(nextPage, nextSize) => {
                              setLockPage(nextPage);
                              setLockPageSize(nextSize);
                            }}
                          />
                        </>
                      )}
                    </AsyncView>
                  </MonitorTablePanel>
                </div>
              </>
            ) : null}

            {tab === "alerts" ? (
              <>
                <div className="hx-page-actions" style={{ marginTop: "var(--hx-space-3)" }}>
                  <Select
                    label={t("状态")}
                    options={[
                      { value: "all", label: t("全部") },
                      { value: "open", label: t("待处理") },
                      { value: "acknowledged", label: t("已处理") },
                    ]}
                    value={alertStatus}
                    onChange={(e) => {
                      setAlertPage(1);
                      setAlertStatus(e.target.value as "open" | "acknowledged" | "all");
                    }}
                  />
                  <Button variant="ghost" onClick={() => void alertsQuery.reload()}>
                    {t("刷新")}
                  </Button>
                </div>
                <div style={{ marginTop: "var(--hx-space-3)" }}>
                  <MonitorTablePanel>
                    <AsyncView
                      loading={alertsQuery.loading}
                      error={alertsQuery.error}
                      data={alertsQuery.data}
                      onRetry={alertsQuery.reload}
                      isEmpty={(p) => !p.data.length}
                      emptyTitle={t("暂无报警")}
                    >
                      {(page) => (
                        <>
                          <Table columns={alertCols} rows={page.data} rowKey={(r) => r.id} scrollX />
                          <Pagination
                            current={alertPage}
                            total={page.pagination.filtered_total}
                            pageSize={alertPageSize}
                            onChange={(nextPage, nextSize) => {
                              setAlertPage(nextPage);
                              setAlertPageSize(nextSize);
                            }}
                          />
                        </>
                      )}
                    </AsyncView>
                  </MonitorTablePanel>
                </div>
              </>
            ) : null}

            {tab === "notify" && caps.canManagePolicies ? (
              <AsyncView
                loading={notifyQuery.loading}
                error={notifyQuery.error}
                data={notifyQuery.data}
                onRetry={notifyQuery.reload}
              >
                {(settings) => (
                  <DlpNotifySettingsPanel
                    settings={settings}
                    onSaved={() => void notifyQuery.reload()}
                    onError={setActionError}
                  />
                )}
              </AsyncView>
            ) : null}

            {tab === "model-review" && caps.canManagePolicies ? (
              <AsyncView
                loading={modelReviewQuery.loading}
                error={modelReviewQuery.error}
                data={modelReviewQuery.data}
                onRetry={modelReviewQuery.reload}
              >
                {(settings) => (
                  <DlpModelReviewSettingsPanel
                    settings={settings}
                    onSaved={() => void modelReviewQuery.reload()}
                    onError={setActionError}
                  />
                )}
              </AsyncView>
            ) : null}
          </>
        )}
      </AsyncView>

      {detailLockId ? (
        <Modal open title={t("锁定会话详情")} onClose={() => setDetailLockId(null)}>
          <AsyncView loading={lockDetail.loading} error={lockDetail.error} data={lockDetail.data} onRetry={lockDetail.reload}>
            {(lock) => (
              <div className="hx-stack">
                <div>
                  {t("账号：")}
                  {lock.username ?? lock.user_id}
                </div>
                <div>
                  {t("角色：")}
                  {lock.role ?? "—"}
                </div>
                <div>
                  {t("平台：")}
                  {lock.platform ?? "—"}
                </div>
                <div>
                  {t("会话环境：")}
                  {lock.account_env_id ?? "—"}
                </div>
                <div>
                  {t("来源：")}
                  {t(LOCK_SOURCE_LABEL[lock.lock_source] ?? lock.lock_source)}
                </div>
                <div>
                  {t("锁定原因：")}
                  {formatLockReason(lock, policyById)}
                </div>
                <div>
                  {t("触发时间：")}
                  {new Date(lock.locked_at).toLocaleString()}
                </div>
                <div>
                  {t("状态：")}
                  {lock.status === "locked" ? t("锁定中") : t("已解除")}
                </div>
                {lock.unlocked_at ? (
                  <div>
                    {t("解除时间：")}
                    {new Date(lock.unlocked_at).toLocaleString()}
                  </div>
                ) : null}
                {metaDetailLines(lock.metadata).map((line) => (
                  <div key={line} className="hx-page-sub">
                    {line}
                  </div>
                ))}
              </div>
            )}
          </AsyncView>
        </Modal>
      ) : null}

      {detailAlertId ? (
        <Modal open title={t("报警详情")} onClose={() => setDetailAlertId(null)}>
          <AsyncView loading={alertDetail.loading} error={alertDetail.error} data={alertDetail.data} onRetry={alertDetail.reload}>
            {(alert) => (
              <div className="hx-stack">
                <div>
                  {t("时间：")}
                  {new Date(alert.created_at).toLocaleString()}
                </div>
                <div>
                  {t("账号：")}
                  {alert.username ?? "—"}
                </div>
                <div>
                  {t("角色：")}
                  {alert.role ?? "—"}
                </div>
                <div>
                  {t("平台：")}
                  {alert.platform ?? "—"}
                </div>
                <div>
                  {t("报警原因：")}
                  {formatAlertReason(alert, policyById)}
                </div>
                <div>
                  {t("动作：")}
                  {alert.action_taken ?? "—"}
                </div>
                <div>
                  {t("严重度：")}
                  {alert.severity}
                </div>
                <div>
                  {t("状态：")}
                  {alert.status === "open" ? t("待处理") : t("已处理")}
                </div>
                {typeof alert.metadata?.trigger_text === "string" && alert.metadata.trigger_text.trim() ? (
                  <div
                    style={{
                      padding: "var(--hx-space-3)",
                      border: "1px solid var(--hx-border)",
                      borderRadius: "var(--hx-radius-md)",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      fontFamily: "var(--hx-font-mono, monospace)",
                      fontSize: "var(--hx-fs-13)",
                    }}
                  >
                    <div style={{ fontWeight: 600, marginBottom: "var(--hx-space-2)" }}>
                      {t("触发内容")}
                    </div>
                    {alert.metadata.trigger_text.trim()}
                  </div>
                ) : null}
                {Array.isArray(alert.metadata?.ai_reasons) &&
                (alert.metadata.ai_reasons as unknown[]).some((r) => typeof r === "string") ? (
                  <div
                    style={{
                      padding: "var(--hx-space-3)",
                      border: "1px solid var(--hx-border)",
                      borderRadius: "var(--hx-radius-md)",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    <div style={{ fontWeight: 600, marginBottom: "var(--hx-space-2)" }}>
                      {t("AI 原因")}
                    </div>
                    {(alert.metadata.ai_reasons as unknown[])
                      .filter((r): r is string => typeof r === "string")
                      .join("\n")}
                  </div>
                ) : null}
                <div>
                  {t("TG 推送：")}
                  {alert.telegram_notify_status
                    ? t(
                        TELEGRAM_NOTIFY_LABEL[alert.telegram_notify_status]?.label ??
                          alert.telegram_notify_status
                      )
                    : "—"}
                  {alert.telegram_notify_at
                    ? `（${new Date(alert.telegram_notify_at).toLocaleString()}）`
                    : ""}
                </div>
                {metaDetailLines(alert.metadata).map((line) => (
                  <div key={line} className="hx-page-sub">
                    {line}
                  </div>
                ))}
              </div>
            )}
          </AsyncView>
        </Modal>
      ) : null}

      {showCreate && caps.canManagePolicies && (
        <PolicyFormModal
          mode="create"
          onClose={() => setShowCreate(false)}
          onSaved={() => {
            setShowCreate(false);
            reload();
          }}
        />
      )}
      {editing && caps.canManagePolicies && (
        <PolicyFormModal
          mode="edit"
          policy={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
    </MonitorThemeProvider>
  );
}

interface PolicyFormState {
  name: string;
  level: Level;
  ruleType: string;
  keywordsText: string;
  sensitiveType: string;
  regexText: string;
  digitThreshold: string;
  windowSize: string;
  priority: string;
  placeholder: string;
}

function formFromPolicy(policy?: DlpPolicy | null): PolicyFormState {
  const c = policy?.conditions ?? {};
  const kws = Array.isArray(c.keywords) ? (c.keywords as string[]) : [];
  const types = Array.isArray(c.sensitive_types) ? (c.sensitive_types as string[]) : [];
  return {
    name: policy?.name ?? "",
    level: (policy?.level as Level) ?? "LEVEL_2_REPLACE_AND_ALERT",
    ruleType: policy?.rule_type ?? "KEYWORD",
    keywordsText: kws.join(","),
    sensitiveType: types[0] ?? "PHONE",
    regexText: typeof c.regex === "string" ? c.regex : "",
    digitThreshold: String(typeof c.digit_unit_threshold === "number" ? c.digit_unit_threshold : 9),
    windowSize: String(
      typeof c.recent_window_size === "number"
        ? c.recent_window_size
        : typeof policy?.recent_window_size === "number"
          ? policy.recent_window_size
          : 10
    ),
    priority: String(policy?.priority ?? 50),
    placeholder: policy?.placeholder ?? "🔒",
  };
}

function PolicyFormModal({
  mode,
  policy,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  policy?: DlpPolicy;
  onClose: () => void;
  onSaved: () => void;
}) {
  useLocale();
  const [form, setForm] = useState<PolicyFormState>(() => formFromPolicy(policy));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function setField<K extends keyof PolicyFormState>(key: K, value: PolicyFormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function buildConditions(): Record<string, unknown> | null {
    if (form.ruleType === "KEYWORD") {
      const keywords = form.keywordsText
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!keywords.length) return null;
      return { keywords };
    }
    if (form.ruleType === "SENSITIVE_TYPE") {
      return { sensitive_types: [form.sensitiveType] };
    }
    if (form.ruleType === "REGEX") {
      const regex = form.regexText.trim();
      if (!regex) return null;
      return { regex };
    }
    const th = Number.parseInt(form.digitThreshold, 10);
    const win = Number.parseInt(form.windowSize, 10);
    return {
      digit_unit_threshold: Number.isFinite(th) && th > 0 ? th : 9,
      recent_window_size: Number.isFinite(win) && win > 0 ? win : 10
    };
  }

  async function submit() {
    setErr(null);
    if (!form.name.trim()) {
      setErr(t("请填写规则名称。"));
      return;
    }
    const conditions = buildConditions();
    if (!conditions) {
      setErr(form.ruleType === "REGEX" ? t("请填写正则表达式。") : t("请至少填写一个敏感词。"));
      return;
    }
    const priority = Number.parseInt(form.priority, 10);
    const payload = {
      name: form.name.trim(),
      level: form.level,
      rule_type: form.ruleType,
      conditions,
      actions: actionsForLevel(form.level),
      placeholder:
        form.level === "LEVEL_2_REPLACE_AND_ALERT" ? form.placeholder.trim() || "🔒" : undefined,
      scan_direction: form.ruleType === "RECENT_10_WINDOW" ? "recent_window" : "all",
      recent_window_size:
        form.ruleType === "RECENT_10_WINDOW"
          ? Number.parseInt(form.windowSize, 10) || 10
          : 10,
      priority: Number.isFinite(priority) ? priority : 50,
    };
    setBusy(true);
    try {
      if (mode === "create") await createPolicy(payload);
      else if (policy) await updatePolicy(policy.id, payload);
      onSaved();
    } catch (e) {
      const fallbackMsg = mode === "create" ? t("创建失败。") : t("保存失败。");
      setErr(e instanceof ApiError ? e.message : fallbackMsg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={mode === "create" ? t("新建 DLP 规则") : t("编辑 DLP 规则")}
      onClose={onClose}
      footer={
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onClose}>
            {t("取消")}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!form.name.trim()}
            onClick={() => void submit()}
          >
            {mode === "create" ? t("创建") : t("保存")}
          </Button>
        </div>
      }
    >
      <div className="hx-stack">
        <Input
          label={t("规则名称")}
          value={form.name}
          onChange={(e) => setField("name", e.target.value)}
          placeholder={t("例如：敏感词替换发送")}
        />
        <Select
          label={t("等级")}
          options={LEVEL_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={form.level}
          onChange={(e) => setField("level", e.target.value as Level)}
        />
        <Select
          label={t("类型")}
          options={RULE_TYPE_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={form.ruleType}
          onChange={(e) => setField("ruleType", e.target.value)}
        />
        <Input
          label={t("优先级（数字越大越优先）")}
          value={form.priority}
          onChange={(e) => setField("priority", e.target.value)}
          placeholder="50"
        />
        {form.ruleType === "KEYWORD" ? (
          <Input
            label={t("敏感词（逗号分隔）")}
            value={form.keywordsText}
            onChange={(e) => setField("keywordsText", e.target.value)}
            placeholder={t("充值,钱包,私下联系")}
          />
        ) : null}
        {form.ruleType === "SENSITIVE_TYPE" ? (
          <Select
            label={t("敏感类型")}
            options={SENSITIVE_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
            value={form.sensitiveType}
            onChange={(e) => setField("sensitiveType", e.target.value)}
          />
        ) : null}
        {form.ruleType === "REGEX" ? (
          <Input
            label={t("正则表达式")}
            value={form.regexText}
            onChange={(e) => setField("regexText", e.target.value)}
            placeholder={t("例如：\\d{11}")}
          />
        ) : null}
        {form.ruleType === "RECENT_10_WINDOW" ? (
          <>
            <Input
              label={t("数字单元阈值")}
              value={form.digitThreshold}
              onChange={(e) => setField("digitThreshold", e.target.value)}
              placeholder="9"
            />
            <Input
              label={t("扫描窗口条数")}
              value={form.windowSize}
              onChange={(e) => setField("windowSize", e.target.value)}
              placeholder="10"
            />
            <Alert tone="info">
              {t(
                "最近 N 条自己发出的消息中数字单元累计达到阈值时锁定会话并报警。对方发来的消息不计入。报警详情会展示输入框和命中消息原文。"
              )}
            </Alert>
          </>
        ) : null}
        {form.level === "LEVEL_2_REPLACE_AND_ALERT" ? (
          <>
            <Input
              label={t("替换占位符")}
              value={form.placeholder}
              onChange={(e) => setField("placeholder", e.target.value)}
              placeholder="🔒"
            />
            <Alert tone="info">
              {t("二级规则命中后：原文不发出，替换为占位符再发送，并写入后台报警。")}
            </Alert>
          </>
        ) : null}
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Modal>
  );
}

const DEFAULT_NOTIFY_TEXT =
  "[HX DLP] 账号 {{username}}（{{role}}）于 {{time}} 触发报警\n原因：{{reason}}\n平台：{{platform}}\n触发内容：{{trigger_text}}";

/** Telegram 推送模板变量说明（与后端 DLP_NOTIFY_TEMPLATE_VARS 一致） */
const DLP_NOTIFY_TEMPLATE_VAR_HINTS: Record<string, string> = {
  username: "触发账号用户名",
  role: "触发角色（如 Admin / Manager / Agent）",
  platform: "触发平台（如 whatsapp / telegram）",
  time: "触发时间（本地格式）",
  reason: "报警原因（规则类型 · 规则名称）",
  severity: "严重度（如 critical / high）",
  action: "执行动作（如 lock_chat / alert_only）",
  sensitive_types: "命中的敏感类型列表",
  counts: "各敏感类型的命中次数",
  alert_id: "报警记录 ID",
  kind: "事件类型（DLP 报警 / 会话锁定）",
  trigger_text: "触发时的输入框或命中消息原文"
};

function DlpNotifySettingsPanel({
  settings,
  onSaved,
  onError
}: {
  settings: DlpNotifySettings;
  onSaved: () => void;
  onError: (msg: string | null) => void;
}) {
  useLocale();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [endpointUrl, setEndpointUrl] = useState(settings.endpoint_url);
  const [chatId, setChatId] = useState(String(settings.request_body.chat_id ?? ""));
  const [textTemplate, setTextTemplate] = useState(
    typeof settings.request_body.text === "string" ? settings.request_body.text : DEFAULT_NOTIFY_TEXT
  );
  const [requestBodyJson, setRequestBodyJson] = useState(
    JSON.stringify({ chat_id: settings.request_body.chat_id ?? "", text: settings.request_body.text ?? DEFAULT_NOTIFY_TEXT }, null, 2)
  );
  const [botToken, setBotToken] = useState("");
  const [advancedJson, setAdvancedJson] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(settings.enabled);
    setEndpointUrl(settings.endpoint_url);
    setChatId(String(settings.request_body.chat_id ?? ""));
    setTextTemplate(
      typeof settings.request_body.text === "string" ? settings.request_body.text : DEFAULT_NOTIFY_TEXT
    );
    setRequestBodyJson(JSON.stringify(settings.request_body, null, 2));
  }, [settings]);

  async function handleSave() {
    setBusy(true);
    setSavedHint(null);
    onError(null);
    try {
      let requestBody: Record<string, unknown>;
      if (advancedJson) {
        requestBody = JSON.parse(requestBodyJson) as Record<string, unknown>;
      } else {
        requestBody = { chat_id: chatId, text: textTemplate };
      }
      await updateDlpNotifySettings({
        enabled,
        endpoint_url: endpointUrl,
        ...(botToken.trim() ? { bot_token: botToken.trim() } : {}),
        request_body: requestBody
      });
      setBotToken("");
      setSavedHint(t("已保存"));
      onSaved();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : t("保存失败"));
    } finally {
      setBusy(false);
    }
  }

  async function handleTest() {
    setTestBusy(true);
    onError(null);
    try {
      await testDlpNotifySettings();
      setSavedHint(t("测试消息已发送（使用已保存的配置）"));
    } catch (e) {
      onError(
        e instanceof ApiError ? e.message : t("测试发送失败，请先保存配置并检查 API 与 chat_id")
      );
    } finally {
      setTestBusy(false);
    }
  }

  return (
    <div className="hx-stack" style={{ marginTop: "var(--hx-space-3)", maxWidth: 720 }}>
      <Alert tone="info">
        {t(
          "报警或会话锁定触发后，可向 Telegram 频道推送通知。支持配置完整 API URL 与 JSON 请求体；文本字段可使用以下模板变量："
        )}
      </Alert>
      <ul className="hx-page-sub" style={{ margin: 0, paddingLeft: "1.25rem", lineHeight: 1.7 }}>
        {(settings.template_variables.length
          ? settings.template_variables
          : Object.keys(DLP_NOTIFY_TEMPLATE_VAR_HINTS)
        ).map((v) => (
          <li key={v}>
            <code>{`{{${v}}}`}</code>
            {DLP_NOTIFY_TEMPLATE_VAR_HINTS[v] ? ` — ${t(DLP_NOTIFY_TEMPLATE_VAR_HINTS[v])}` : ""}
          </li>
        ))}
      </ul>
      <label className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t("启用 Telegram 报警频道推送")}
      </label>
      <Input
        label={t("API 地址（完整 URL）")}
        value={endpointUrl}
        onChange={(e) => setEndpointUrl(e.target.value)}
        placeholder="https://api.telegram.org/bot<token>/sendMessage"
      />
      <Input
        label={t("Bot Token（可选，留空则使用 URL 中的 token；已配置时不回显）")}
        type="password"
        value={botToken}
        onChange={(e) => setBotToken(e.target.value)}
        placeholder={
          settings.bot_token_configured ? t("已配置，输入新值可覆盖") : "8977396461:AAH..."
        }
      />
      <label className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
        <input type="checkbox" checked={advancedJson} onChange={(e) => setAdvancedJson(e.target.checked)} />
        {t("高级：直接编辑完整 JSON 请求体")}
      </label>
      {advancedJson ? (
        <label className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
          <span>{t("请求体 JSON")}</span>
          <textarea
            className="hx-input"
            rows={8}
            value={requestBodyJson}
            onChange={(e) => setRequestBodyJson(e.target.value)}
            style={{ fontFamily: "monospace", fontSize: "var(--hx-fs-12)" }}
          />
        </label>
      ) : (
        <>
          <Input
            label="chat_id"
            value={chatId}
            onChange={(e) => setChatId(e.target.value)}
            placeholder="7353796027"
          />
          <label className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
            <span>{t("消息模板（text）")}</span>
            <textarea
              className="hx-input"
              rows={5}
              value={textTemplate}
              onChange={(e) => setTextTemplate(e.target.value)}
            />
          </label>
        </>
      )}
      <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
        <Button variant="primary" disabled={busy} onClick={() => void handleSave()}>
          {t("保存配置")}
        </Button>
        <Button variant="ghost" disabled={testBusy} onClick={() => void handleTest()}>
          {t("发送测试消息")}
        </Button>
      </div>
      {savedHint ? <Alert tone="success">{savedHint}</Alert> : null}
    </div>
  );
}

function DlpModelReviewSettingsPanel({
  settings,
  onSaved,
  onError
}: {
  settings: DlpModelReviewSettings;
  onSaved: () => void;
  onError: (msg: string | null) => void;
}) {
  useLocale();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [endpointUrl, setEndpointUrl] = useState(settings.endpoint_url);
  const [apiKey, setApiKey] = useState("");
  const [defaultRegion, setDefaultRegion] = useState(settings.default_region || "CN");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(settings.enabled);
    setEndpointUrl(settings.endpoint_url);
    setDefaultRegion(settings.default_region || "CN");
    setApiKey("");
  }, [settings]);

  async function handleSave() {
    setBusy(true);
    setSavedHint(null);
    setTestResult(null);
    onError(null);
    try {
      await updateDlpModelReviewSettings({
        enabled,
        endpoint_url: endpointUrl,
        default_region: defaultRegion,
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {})
      });
      setApiKey("");
      setSavedHint(t("已保存"));
      onSaved();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : t("保存失败"));
    } finally {
      setBusy(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    onError(null);
    try {
      const result = await testDlpModelReviewSettings();
      const reasons =
        result.reasons?.length > 0 ? result.reasons.join("；") : t("（无原因明细）");
      setTestResult(
        t("测试成功 · 风险 {level} · {message} · {reasons}", {
          level: result.risk_level || "—",
          message: result.message || "—",
          reasons
        })
      );
    } catch (e) {
      onError(
        e instanceof ApiError
          ? e.message
          : t("测试调用失败，请先保存配置并确认 Agent 地址与密钥")
      );
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="hx-stack" style={{ marginTop: "var(--hx-space-3)", maxWidth: 720 }}>
      <Alert tone="info">
        {t(
          "启用后，最近10条长数字命中锁定前会先请求 Agent 模型判断。高风险才锁定会话；低风险仅报警并放行被拦截的发送内容。API Key 加密存储，读取时不回显明文。"
        )}
      </Alert>
      <label className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t("启用模型判断")}
      </label>
      <Input
        label={t("Agent 服务地址（基础 URL）")}
        value={endpointUrl}
        onChange={(e) => setEndpointUrl(e.target.value)}
        placeholder="http://192.168.1.200:8092"
      />
      <Input
        label={t("API Key（写入后不回显；已配置时留空表示保持原值）")}
        type="password"
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
        placeholder={
          settings.api_key_configured ? t("已配置（留空不修改）") : t("Agent 服务调用密钥")
        }
      />
      <Input
        label={t("默认号码地区（default_region）")}
        value={defaultRegion}
        onChange={(e) => setDefaultRegion(e.target.value.toUpperCase())}
        placeholder="CN"
      />
      <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
        <Button variant="primary" disabled={busy || testing} onClick={() => void handleSave()}>
          {t("保存配置")}
        </Button>
        <Button
          variant="secondary"
          disabled={busy || testing}
          onClick={() => void handleTest()}
        >
          {testing ? t("测试中…") : t("测试调用")}
        </Button>
      </div>
      {savedHint ? <Alert tone="success">{savedHint}</Alert> : null}
      {testResult ? <Alert tone="success">{testResult}</Alert> : null}
    </div>
  );
}
