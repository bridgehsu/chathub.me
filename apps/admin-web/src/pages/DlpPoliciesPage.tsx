/*
 * DLP 规则与报警。接入 /dlp/policies、/dlp/alerts、/dlp/stats（M3.11 backend 已存在）。
 * RBAC：Admin 可增/启停；Manager 只读 + 可确认报警；Agent 不可见（侧栏已隐藏，后端亦 403）。
 * 红线：只展示 规则名/等级/类型/hash/类型计数；报警 metadata 仅 sensitive_types/counts，无原文。
 */
import { useState } from "react";
import { Table, Badge, Alert, Button, Modal, Input, Select } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { dlpUiCaps } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listPolicies, listAlerts, getDlpStats, createPolicy, setPolicyEnabled, ackAlert } from "../api/dlpApi";
import { ApiError } from "../api/errors";
import type { DlpAlert, DlpPolicy, DlpStats } from "../api/types";

type Level = "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY";
const LEVEL_BADGE: Record<string, { tone: "danger" | "warning" | "info" | "neutral"; label: string }> = {
  LEVEL_1_LOCK_CHAT: { tone: "danger", label: "一级·锁定会话" },
  LEVEL_2_REPLACE_AND_ALERT: { tone: "warning", label: "二级·替换发送" },
  LEVEL_3_ALERT_ONLY: { tone: "info", label: "三级·仅报警" }
};
const levelBadge = (lvl: string) => LEVEL_BADGE[lvl] ?? { tone: "neutral" as const, label: lvl };

const LEVEL_OPTS = [
  { value: "LEVEL_1_LOCK_CHAT", label: "一级·锁定会话" },
  { value: "LEVEL_2_REPLACE_AND_ALERT", label: "二级·替换发送" },
  { value: "LEVEL_3_ALERT_ONLY", label: "三级·仅报警" }
];
const RULE_TYPE_OPTS = [
  { value: "SENSITIVE_TYPE", label: "敏感类型" },
  { value: "KEYWORD", label: "关键词" },
  { value: "REGEX", label: "正则" },
  { value: "RECENT_10_WINDOW", label: "最近10条窗口" }
];

function defaultPolicyPayload(level: Level, ruleType: string) {
  const actions =
    level === "LEVEL_1_LOCK_CHAT"
      ? ["lock_chat", "require_admin_unlock", "backend_alert"]
      : level === "LEVEL_2_REPLACE_AND_ALERT"
        ? ["replace_with_placeholder", "block_send", "backend_alert"]
        : ["alert_only", "backend_alert"];
  const conditions =
    ruleType === "RECENT_10_WINDOW"
      ? { digit_unit_threshold: 9, recent_window_size: 10 }
      : ruleType === "SENSITIVE_TYPE"
        ? { sensitive_types: ["PHONE"] }
        : ruleType === "KEYWORD"
          ? { keywords: ["testalert"] }
          : { regex: "SAFE_TEST_PATTERN" };
  return {
    actions,
    conditions,
    placeholder: level === "LEVEL_2_REPLACE_AND_ALERT" ? "🔒" : undefined,
    scan_direction: ruleType === "RECENT_10_WINDOW" ? "recent_window" : "all",
    recent_window_size: 10
  };
}

interface DlpBundle {
  policies: DlpPolicy[];
  alerts: DlpAlert[];
  stats: DlpStats;
}

function Stat({ label, value, tone }: { label: string; value: number; tone: "danger" | "warning" | "info" | "neutral" }) {
  return (
    <div style={{ flex: 1, minWidth: 130, padding: "var(--hx-space-3)", border: "1px solid var(--hx-border)", borderRadius: "var(--hx-radius-md)" }}>
      <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>{label}</div>
      <div style={{ fontSize: "22px", fontWeight: 600 }}>
        <Badge tone={tone}>{value}</Badge>
      </div>
    </div>
  );
}

export function DlpPoliciesPage() {
  const { user, matrix } = useAuth();
  const caps = dlpUiCaps(matrix, user?.role ?? null);
  const { data, loading, error, reload } = useAsync<DlpBundle>(async () => {
    const [policies, alerts, stats] = await Promise.all([listPolicies(), listAlerts(), getDlpStats()]);
    return { policies, alerts, stats };
  }, []);

  const [showCreate, setShowCreate] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function runMutation(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "操作失败。");
    }
  }

  const policyCols: TableColumn<DlpPolicy>[] = [
    { key: "name", header: "规则名称" },
    { key: "level", header: "等级", render: (r) => <Badge tone={levelBadge(r.level).tone}>{levelBadge(r.level).label}</Badge> },
    { key: "rule_type", header: "类型" },
    { key: "priority", header: "优先级" },
    { key: "enabled", header: "状态", render: (r) => <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "启用" : "停用"}</Badge> },
    {
      key: "ops",
      header: "操作",
      render: (r) =>
        caps.canManagePolicies ? (
          <Button variant="ghost" onClick={() => void runMutation(() => setPolicyEnabled(r.id, !r.enabled))}>
            {r.enabled ? "停用" : "启用"}
          </Button>
        ) : (
          <span className="hx-page-sub">只读</span>
        )
    }
  ];

  const alertCols: TableColumn<DlpAlert>[] = [
    { key: "created_at", header: "时间", render: (r) => new Date(r.created_at).toLocaleString() },
    { key: "role", header: "角色", render: (r) => r.role ?? "—" },
    { key: "platform", header: "平台", render: (r) => r.platform ?? "—" },
    { key: "conversation_hash", header: "会话 hash", render: (r) => (r.conversation_hash ? r.conversation_hash.slice(0, 10) + "…" : "—") },
    { key: "action_taken", header: "动作", render: (r) => r.action_taken ?? "—" },
    { key: "status", header: "状态", render: (r) => <Badge tone={r.status === "open" ? "warning" : "success"}>{r.status === "open" ? "待处理" : "已处理"}</Badge> },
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
        )
    }
  ];

  return (
    <div>
      <div className="hx-page-title">DLP 规则与报警</div>
      <Alert tone="info">
        三级策略：<b>一级</b>锁定会话 → <b>二级</b>替换为占位符发送 → <b>三级</b>仅后台报警。多规则命中按最高等级执行。
        所有报警仅存类型/数量/hash，<b>不含原文</b>。{caps.canManagePolicies ? "" : " 当前角色为只读。"}
      </Alert>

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
            <div className="hx-row" style={{ gap: "var(--hx-space-3)", margin: "var(--hx-space-3) 0", flexWrap: "wrap" }}>
              <Stat label="今日一级锁定" value={bundle.stats.today_level1_locks} tone="danger" />
              <Stat label="今日二级替换" value={bundle.stats.today_level2_replaces} tone="warning" />
              <Stat label="今日三级报警" value={bundle.stats.today_level3_alerts} tone="info" />
              <Stat label="待处理报警" value={bundle.stats.pending_alerts} tone="neutral" />
            </div>

            <div style={{ fontWeight: 600, margin: "var(--hx-space-3) 0 var(--hx-space-2)" }}>规则（{bundle.policies.length} 条）</div>
            {bundle.policies.length ? (
              <Table columns={policyCols} rows={bundle.policies} rowKey={(r) => r.id} />
            ) : (
              <Alert tone="info">暂无规则。</Alert>
            )}

            <div style={{ fontWeight: 600, margin: "var(--hx-space-4) 0 var(--hx-space-2)" }}>报警（metadata-only · 无原文）</div>
            {bundle.alerts.length ? (
              <Table columns={alertCols} rows={bundle.alerts} rowKey={(r) => r.id} />
            ) : (
              <Alert tone="info">暂无报警。</Alert>
            )}
          </>
        )}
      </AsyncView>

      {showCreate && caps.canManagePolicies && (
        <CreatePolicyModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

function CreatePolicyModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [level, setLevel] = useState<Level>("LEVEL_3_ALERT_ONLY");
  const [ruleType, setRuleType] = useState("SENSITIVE_TYPE");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      await createPolicy({ name, level, rule_type: ruleType, ...defaultPolicyPayload(level, ruleType) });
      onCreated();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "创建失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="新建 DLP 规则"
      onClose={onClose}
      footer={
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} disabled={!name} onClick={() => void submit()}>
            创建
          </Button>
        </div>
      }
    >
      <div className="hx-stack">
        <Input label="规则名称" value={name} onChange={(e) => setName(e.target.value)} />
        <Select label="等级" options={LEVEL_OPTS} value={level} onChange={(e) => setLevel(e.target.value as Level)} />
        <Select label="类型" options={RULE_TYPE_OPTS} value={ruleType} onChange={(e) => setRuleType(e.target.value)} />
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Modal>
  );
}
