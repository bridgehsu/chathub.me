/*
 * DLP 规则与报警。接入 /dlp/policies、/dlp/alerts、/dlp/stats（M3.11）。
 * RBAC：Admin 增删改启停；Manager 只读 + 可确认报警；Agent 不可见。
 * 红线：只展示规则名/等级/类型/条件摘要/hash/类型计数；报警 metadata 仅 sensitive_types/counts，无原文。
 */
import { useState } from "react";
import { Table, Badge, Alert, Button, Modal, Input, Select } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { dlpUiCaps } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  listPolicies,
  listAlerts,
  getDlpStats,
  createPolicy,
  updatePolicy,
  deletePolicy,
  setPolicyEnabled,
  ackAlert,
} from "../../api/dlpApi";
import { ApiError } from "../../api/errors";
import type { DlpAlert, DlpPolicy, DlpStats } from "../../api/types";

type Level = "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY";

const LEVEL_BADGE: Record<
  string,
  { tone: "danger" | "warning" | "info" | "neutral"; label: string }
> = {
  LEVEL_1_LOCK_CHAT: { tone: "danger", label: "一级·锁定会话" },
  LEVEL_2_REPLACE_AND_ALERT: { tone: "warning", label: "二级·替换发送" },
  LEVEL_3_ALERT_ONLY: { tone: "info", label: "三级·仅报警" },
};
const levelBadge = (lvl: string) => LEVEL_BADGE[lvl] ?? { tone: "neutral" as const, label: lvl };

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
    if (!kws.length) return "关键词：—";
    const preview = kws.slice(0, 3).join("、");
    return kws.length > 3 ? `关键词：${preview}…(+${kws.length - 3})` : `关键词：${preview}`;
  }
  if (ruleType === "SENSITIVE_TYPE") {
    const types = Array.isArray(conditions.sensitive_types)
      ? (conditions.sensitive_types as string[])
      : [];
    return types.length ? `类型：${types.join("、")}` : "类型：—";
  }
  if (ruleType === "REGEX") {
    const regex = typeof conditions.regex === "string" ? conditions.regex : "";
    return regex ? `正则：${regex.length > 24 ? `${regex.slice(0, 24)}…` : regex}` : "正则：—";
  }
  if (ruleType === "RECENT_10_WINDOW") {
    const th =
      typeof conditions.digit_unit_threshold === "number" ? conditions.digit_unit_threshold : 9;
    return `数字单元 ≥ ${th}`;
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
  alerts: DlpAlert[];
  stats: DlpStats;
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
  const { user, matrix } = useAuth();
  const caps = dlpUiCaps(matrix, user?.role ?? null);
  const { data, loading, error, reload } = useAsync<DlpBundle>(async () => {
    const [policies, alerts, stats] = await Promise.all([
      listPolicies(),
      listAlerts(),
      getDlpStats(),
    ]);
    return {
      policies,
      alerts,
      stats,
    };
  }, []);

  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<DlpPolicy | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function runMutation(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "操作失败。");
    }
  }

  async function handleDelete(policy: DlpPolicy) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`确认删除规则「${policy.name}」？删除后桌面端将不再使用该规则。`)) return;
    setBusyId(policy.id);
    try {
      await runMutation(() => deletePolicy(policy.id));
    } finally {
      setBusyId(null);
    }
  }

  const policyCols: TableColumn<DlpPolicy>[] = [
    { key: "name", header: "规则名称" },
    {
      key: "level",
      header: "等级",
      render: (r) => <Badge tone={levelBadge(r.level).tone}>{levelBadge(r.level).label}</Badge>,
    },
    {
      key: "rule_type",
      header: "类型",
      render: (r) => RULE_TYPE_LABEL[r.rule_type] ?? r.rule_type,
    },
    {
      key: "conditions",
      header: "条件摘要",
      render: (r) => (
        <span className="hx-page-sub">{summarizeConditions(r.rule_type, r.conditions)}</span>
      ),
    },
    { key: "priority", header: "优先级" },
    {
      key: "enabled",
      header: "状态",
      render: (r) => (
        <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "启用" : "停用"}</Badge>
      ),
    },
    {
      key: "ops",
      header: "操作",
      render: (r) =>
        caps.canManagePolicies ? (
          <div className="hx-row" style={{ gap: "var(--hx-space-1)", flexWrap: "wrap" }}>
            <Button variant="ghost" onClick={() => setEditing(r)}>
              编辑
            </Button>
            <Button
              variant="ghost"
              disabled={busyId === r.id}
              onClick={() => void runMutation(() => setPolicyEnabled(r.id, !r.enabled))}
            >
              {r.enabled ? "停用" : "启用"}
            </Button>
            <Button variant="ghost" disabled={busyId === r.id} onClick={() => void handleDelete(r)}>
              删除
            </Button>
          </div>
        ) : (
          <span className="hx-page-sub">只读</span>
        ),
    },
  ];

  const alertCols: TableColumn<DlpAlert>[] = [
    {
      key: "created_at",
      header: "时间",
      render: (r) => new Date(r.created_at).toLocaleString(),
    },
    {
      key: "role",
      header: "角色",
      render: (r) => r.role ?? "—",
    },
    {
      key: "platform",
      header: "平台",
      render: (r) => r.platform ?? "—",
    },
    {
      key: "conversation_hash",
      header: "会话 hash",
      render: (r) => (r.conversation_hash ? `${r.conversation_hash.slice(0, 10)}…` : "—"),
    },
    {
      key: "rule_ids",
      header: "命中规则",
      render: (r) =>
        r.rule_ids?.length
          ? r.rule_ids.map((id) => id.slice(0, 8)).join(", ") +
            (r.rule_ids.some((id) => id.length > 8) ? "…" : "")
          : "—",
    },
    {
      key: "metadata",
      header: "类型/计数",
      render: (r) => <span className="hx-page-sub">{alertMetaSummary(r.metadata)}</span>,
    },
    {
      key: "action_taken",
      header: "动作",
      render: (r) => r.action_taken ?? "—",
    },
    {
      key: "status",
      header: "状态",
      render: (r) => (
        <Badge tone={r.status === "open" ? "warning" : "success"}>
          {r.status === "open" ? "待处理" : "已处理"}
        </Badge>
      ),
    },
    {
      key: "ops",
      header: "操作",
      render: (r) =>
        caps.canAckAlerts && r.status === "open" ? (
          <Button variant="ghost" onClick={() => void runMutation(() => ackAlert(r.id))}>
            确认
          </Button>
        ) : (
          <span className="hx-page-sub">—</span>
        ),
    },
  ];

  return (
    <div>
      <div className="hx-page-title">DLP 规则与报警</div>
      {/* <Alert tone="info">
        三级策略：<b>一级</b>锁定会话 → <b>二级</b>替换为占位符发送 → <b>三级</b>仅后台报警。多规则命中按最高等级执行。
        所有报警仅存类型/数量/hash，<b>不含原文</b>。{caps.canManagePolicies ? "" : " 当前角色为只读。"}
      </Alert> */}

      <div className="hx-page-actions">
        {caps.canManagePolicies && (
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            新建规则
          </Button>
        )}
        <Button variant="ghost" onClick={reload}>
          刷新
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
                <Stat label="今日一级锁定" value={bundle.stats.today_level1_locks} tone="danger" />
                <Stat
                  label="今日二级替换"
                  value={bundle.stats.today_level2_replaces}
                  tone="warning"
                />
                <Stat label="今日三级报警" value={bundle.stats.today_level3_alerts} tone="info" />
                <Stat
                  label="昨天一级锁定"
                  value={bundle.stats.yesterday_level1_locks}
                  tone="danger"
                />
                <Stat
                  label="昨天二级替换"
                  value={bundle.stats.yesterday_level2_replaces}
                  tone="warning"
                />
                <Stat
                  label="昨天三级报警"
                  value={bundle.stats.yesterday_level3_alerts}
                  tone="info"
                />
                <Stat label="总的一级锁定" value={bundle.stats.total_level1_locks} tone="danger" />
                <Stat
                  label="总的二级替换"
                  value={bundle.stats.total_level2_replaces}
                  tone="warning"
                />
                <Stat label="总的三级报警" value={bundle.stats.total_level3_alerts} tone="info" />
              </div>
              <div style={{ maxWidth: 220 }}>
                <Stat label="待处理报警" value={bundle.stats.pending_alerts} tone="neutral" />
              </div>
            </div>

            {bundle.stats.by_policy?.length ? (
              <div style={{ marginBottom: "var(--hx-space-3)" }}>
                <div style={{ fontWeight: 600, marginBottom: "var(--hx-space-2)" }}>
                  按规则命中（今日）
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

            <div style={{ fontWeight: 600, margin: "var(--hx-space-3) 0 var(--hx-space-2)" }}>
              规则（{bundle.policies.length} 条）
            </div>
            {bundle.policies.length ? (
              <Table columns={policyCols} rows={bundle.policies} rowKey={(r) => r.id} />
            ) : (
              <Alert tone="info">
                暂无规则。可新建关键词/敏感类型/正则规则，或依赖桌面端内置 fallback。
              </Alert>
            )}

            <div style={{ fontWeight: 600, margin: "var(--hx-space-4) 0 var(--hx-space-2)" }}>
              报警（metadata-only · 无原文）
            </div>
            {bundle.alerts.length ? (
              <Table columns={alertCols} rows={bundle.alerts} rowKey={(r) => r.id} />
            ) : (
              <Alert tone="info">暂无报警。</Alert>
            )}
          </>
        )}
      </AsyncView>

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
    return { digit_unit_threshold: Number.isFinite(th) && th > 0 ? th : 9, recent_window_size: 10 };
  }

  async function submit() {
    setErr(null);
    if (!form.name.trim()) {
      setErr("请填写规则名称。");
      return;
    }
    const conditions = buildConditions();
    if (!conditions) {
      setErr(form.ruleType === "REGEX" ? "请填写正则表达式。" : "请至少填写一个敏感词。");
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
      recent_window_size: 10,
      priority: Number.isFinite(priority) ? priority : 50,
    };
    setBusy(true);
    try {
      if (mode === "create") await createPolicy(payload);
      else if (policy) await updatePolicy(policy.id, payload);
      onSaved();
    } catch (e) {
      const fallbackMsg = mode === "create" ? "创建失败。" : "保存失败。";
      setErr(e instanceof ApiError ? e.message : fallbackMsg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={mode === "create" ? "新建 DLP 规则" : "编辑 DLP 规则"}
      onClose={onClose}
      footer={
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!form.name.trim()}
            onClick={() => void submit()}
          >
            {mode === "create" ? "创建" : "保存"}
          </Button>
        </div>
      }
    >
      <div className="hx-stack">
        <Input
          label="规则名称"
          value={form.name}
          onChange={(e) => setField("name", e.target.value)}
          placeholder="例如：敏感词替换发送"
        />
        <Select
          label="等级"
          options={LEVEL_OPTS}
          value={form.level}
          onChange={(e) => setField("level", e.target.value as Level)}
        />
        <Select
          label="类型"
          options={RULE_TYPE_OPTS}
          value={form.ruleType}
          onChange={(e) => setField("ruleType", e.target.value)}
        />
        <Input
          label="优先级（数字越大越优先）"
          value={form.priority}
          onChange={(e) => setField("priority", e.target.value)}
          placeholder="50"
        />
        {form.ruleType === "KEYWORD" ? (
          <Input
            label="敏感词（逗号分隔）"
            value={form.keywordsText}
            onChange={(e) => setField("keywordsText", e.target.value)}
            placeholder="充值,钱包,私下联系"
          />
        ) : null}
        {form.ruleType === "SENSITIVE_TYPE" ? (
          <Select
            label="敏感类型"
            options={SENSITIVE_OPTS}
            value={form.sensitiveType}
            onChange={(e) => setField("sensitiveType", e.target.value)}
          />
        ) : null}
        {form.ruleType === "REGEX" ? (
          <Input
            label="正则表达式"
            value={form.regexText}
            onChange={(e) => setField("regexText", e.target.value)}
            placeholder="例如：\\d{11}"
          />
        ) : null}
        {form.ruleType === "RECENT_10_WINDOW" ? (
          <Input
            label="数字单元阈值"
            value={form.digitThreshold}
            onChange={(e) => setField("digitThreshold", e.target.value)}
            placeholder="9"
          />
        ) : null}
        {form.level === "LEVEL_2_REPLACE_AND_ALERT" ? (
          <>
            <Input
              label="替换占位符"
              value={form.placeholder}
              onChange={(e) => setField("placeholder", e.target.value)}
              placeholder="🔒"
            />
            <Alert tone="info">
              二级规则命中后：原文不发出，替换为占位符再发送，并写入后台报警。
            </Alert>
          </>
        ) : null}
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Modal>
  );
}
