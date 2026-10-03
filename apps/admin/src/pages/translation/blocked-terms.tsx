import { useState } from "react";
import { Table, Badge, Button, Modal, Input, Select, Alert } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  getBlockedTerms,
  createBlockedTerm,
  updateBlockedTerm,
  disableBlockedTerm,
  deleteBlockedTerm,
} from "../../api/translationQualityApi";
import { ApiError } from "../../api/errors";
import type { BlockedTermRow } from "../../api/types";
import { t, useLocale } from "../../i18n";

const SEVERITY_TONE = {
  low: "info",
  medium: "warning",
  high: "danger",
} as const;
const SEVERITY_LABEL = {
  low: "低",
  medium: "中",
  high: "高",
} as const;

const SEVERITY_OPTS = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
];

const MATCH_OPTS = [
  { value: "exact", label: "精确匹配" },
  { value: "contains", label: "包含匹配" },
  { value: "regex", label: "正则表达式" },
];

const FILTER_SEVERITY_OPTS = [{ value: "", label: "全部等级" }, ...SEVERITY_OPTS];
const FILTER_ENABLED_OPTS = [
  { value: "", label: "全部状态" },
  { value: "true", label: "仅启用" },
  { value: "false", label: "仅禁用" },
];

export function TranslationBlockedTermsPage() {
  useLocale();
  const { matrix, user } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "TRANSLATION_TERMS_WRITE");

  const [severityFilter, setSeverityFilter] = useState("");
  const [enabledFilter, setEnabledFilter] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<BlockedTermRow | null>(null);
  const [form, setForm] = useState({
    term: "",
    match_type: "exact" as "exact" | "contains" | "regex",
    severity: "medium" as "low" | "medium" | "high",
  });
  const [editSeverity, setEditSeverity] = useState<"low" | "medium" | "high">("medium");
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const enabledParam: { enabled?: boolean } = {};
  if (enabledFilter === "true") enabledParam.enabled = true;
  else if (enabledFilter === "false") enabledParam.enabled = false;
  const { data, loading, error, reload } = useAsync(
    () =>
      getBlockedTerms({
        ...(severityFilter ? { severity: severityFilter } : {}),
        ...enabledParam,
      }),
    [severityFilter, enabledFilter]
  );

  async function handleCreate() {
    if (!form.term.trim()) {
      setFormError(t("请填写词条内容"));
      return;
    }
    setFormError(null);
    try {
      await createBlockedTerm(form);
      setShowCreate(false);
      setForm({
        term: "",
        match_type: "exact",
        severity: "medium",
      });
      reload();
    } catch (e) {
      setFormError(e instanceof ApiError || e instanceof Error ? e.message : t("创建失败"));
    }
  }

  async function handleSaveEdit() {
    if (!editing) return;
    setFormError(null);
    setBusyId(editing.id);
    try {
      await updateBlockedTerm(editing.id, { severity: editSeverity });
      setEditing(null);
      reload();
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : t("保存失败"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggle(row: BlockedTermRow) {
    setActionError(null);
    setBusyId(row.id);
    try {
      if (row.enabled) await disableBlockedTerm(row.id);
      else await updateBlockedTerm(row.id, { enabled: true });
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("操作失败"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(row: BlockedTermRow) {
    if (
      // eslint-disable-next-line no-alert
      !window.confirm(
        `${t("确认删除该黑名单词？")}\n${t("词条：")}${row.term || `${row.term_hash.slice(0, 16)}…`}\n${t("删除后不可恢复，桌面端将不再匹配该词。")}`
      )
    )
      return;
    setActionError(null);
    setBusyId(row.id);
    try {
      await deleteBlockedTerm(row.id);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("删除失败"));
    } finally {
      setBusyId(null);
    }
  }

  const cols: TableColumn<BlockedTermRow>[] = [
    {
      key: "term",
      header: t("词条"),
      render: (r) => <span style={{ wordBreak: "break-word" }}>{r.term || "—"}</span>,
    },
    {
      key: "match_type",
      header: t("匹配类型"),
      render: (r) => {
        const opt = MATCH_OPTS.find((o) => o.value === r.match_type);
        return opt ? t(opt.label) : r.match_type;
      },
    },
    {
      key: "severity",
      header: t("严重等级"),
      render: (r) => (
        <Badge tone={SEVERITY_TONE[r.severity] ?? "neutral"}>
          {t(SEVERITY_LABEL[r.severity] ?? r.severity)}
        </Badge>
      ),
    },
    {
      key: "enabled",
      header: t("状态"),
      render: (r) => (
        <Badge tone={r.enabled ? "success" : "neutral"}>
          {r.enabled ? t("启用") : t("禁用")}
        </Badge>
      ),
    },
    {
      key: "term_hash",
      header: t("词条 Hash"),
      render: (r) => <code className="hx-page-sub">{r.term_hash.slice(0, 16)}…</code>,
    },
    {
      key: "created_at",
      header: t("创建时间"),
      render: (r) => r.created_at.slice(0, 10),
    },
  ];

  return (
    <div className="hx-page">
      <div className="hx-page-header">
        <h2 className="hx-page-title">{t("黑名单词管理")}</h2>
        <span className="hx-page-sub">
          {t(
            "不允许出现在翻译结果（译文）中的词。命中后标记低质量，并记入翻译质量统计。词条加密落库；管理列表可查看词文。词文创建后不可修改，可改严重等级或启停，也可删除。"
          )}
        </span>
      </div>

      <div
        className="hx-row"
        style={{
          gap: "var(--hx-space-2)",
          marginBottom: "var(--hx-space-3)",
          flexWrap: "wrap",
          alignItems: "flex-end",
        }}
      >
        <Select
          label={t("等级筛选")}
          options={FILTER_SEVERITY_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
        />
        <Select
          label={t("状态筛选")}
          options={FILTER_ENABLED_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={enabledFilter}
          onChange={(e) => setEnabledFilter(e.target.value)}
        />
        {canWrite && (
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            {t("新增黑名单词")}
          </Button>
        )}
        <Button variant="ghost" onClick={reload}>
          {t("刷新")}
        </Button>
      </div>

      {actionError && <Alert tone="danger">{actionError}</Alert>}

      <AsyncView
        loading={loading}
        error={error}
        data={data}
        onRetry={reload}
        isEmpty={(d) => (d.data ?? []).length === 0}
        emptyTitle={t("暂无黑名单词")}
      >
        {(envelope) => (
          <Table<BlockedTermRow>
            columns={[
              ...cols,
              ...(canWrite
                ? [
                    {
                      key: "actions" as keyof BlockedTermRow,
                      header: t("操作"),
                      render: (r: BlockedTermRow) => (
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-1)", flexWrap: "wrap" }}
                        >
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setEditing(r);
                              setEditSeverity(r.severity);
                              setFormError(null);
                            }}
                          >
                            {t("编辑")}
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={busyId === r.id}
                            onClick={() => void handleToggle(r)}
                          >
                            {r.enabled ? t("禁用") : t("启用")}
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={busyId === r.id}
                            onClick={() => void handleDelete(r)}
                          >
                            {t("删除")}
                          </Button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
            rows={envelope.data ?? []}
            rowKey={(r) => r.id}
          />
        )}
      </AsyncView>

      {showCreate && (
        <Modal open={showCreate} title={t("新增黑名单词")} onClose={() => setShowCreate(false)}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--hx-space-2)",
            }}
          >
            {formError && <Alert tone="danger">{formError}</Alert>}
            <Input
              label={t("词条内容")}
              value={form.term}
              onChange={(e) => setForm((f) => ({ ...f, term: e.target.value }))}
              placeholder={t("禁止在翻译结果中出现的词")}
            />
            <Select
              label={t("匹配类型")}
              value={form.match_type}
              options={MATCH_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  match_type: e.target.value as "exact" | "contains" | "regex",
                }))
              }
            />
            <Select
              label={t("严重等级")}
              value={form.severity}
              options={SEVERITY_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(e) =>
                setForm((f) => ({ ...f, severity: e.target.value as "low" | "medium" | "high" }))
              }
            />
            <div
              style={{
                display: "flex",
                gap: "var(--hx-space-2)",
                justifyContent: "flex-end",
              }}
            >
              <Button variant="ghost" onClick={() => setShowCreate(false)}>
                {t("取消")}
              </Button>
              <Button variant="primary" onClick={() => void handleCreate()}>
                {t("创建")}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {editing && (
        <Modal open title={t("编辑黑名单词")} onClose={() => setEditing(null)}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--hx-space-2)",
            }}
          >
            {formError && <Alert tone="danger">{formError}</Alert>}
            <Alert tone="info">
              {t("词条创建后不可修改（库内仍加密存储）。如需换词，请新建后删除或禁用旧词。")}
            </Alert>
            <div className="hx-page-sub">
              {t("词条：")}
              {editing.term || "—"} · Hash：
              <code>{editing.term_hash.slice(0, 16)}…</code> · {t("匹配：")}
              {editing.match_type}
            </div>
            <Select
              label={t("严重等级")}
              value={editSeverity}
              options={SEVERITY_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(e) => setEditSeverity(e.target.value as "low" | "medium" | "high")}
            />
            <div
              style={{
                display: "flex",
                gap: "var(--hx-space-2)",
                justifyContent: "flex-end",
              }}
            >
              <Button variant="ghost" onClick={() => setEditing(null)}>
                {t("取消")}
              </Button>
              <Button
                variant="primary"
                loading={busyId === editing.id}
                onClick={() => void handleSaveEdit()}
              >
                {t("保存")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
