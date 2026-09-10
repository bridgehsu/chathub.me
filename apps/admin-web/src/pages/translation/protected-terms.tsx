import { useState } from "react";
import { Table, Badge, Button, Modal, Input, Select, Alert } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  getProtectedTerms,
  createProtectedTerm,
  updateProtectedTerm,
  disableProtectedTerm,
  deleteProtectedTerm,
} from "../../api/translationQualityApi";
import { ApiError } from "../../api/errors";
import type { ProtectedTermRow } from "../../api/types";
import { t, useLocale } from "../../i18n";

const CATEGORY_OPTS = [
  { value: "brand", label: "品牌词" },
  { value: "product", label: "产品词" },
  { value: "person", label: "人名代号" },
  { value: "domain", label: "业务专有词" },
];

const MATCH_OPTS = [
  { value: "exact", label: "精确匹配" },
  { value: "contains", label: "包含匹配" },
  { value: "regex", label: "正则表达式" },
];

const FILTER_CATEGORY_OPTS = [{ value: "", label: "全部分类" }, ...CATEGORY_OPTS];
const FILTER_ENABLED_OPTS = [
  { value: "", label: "全部状态" },
  { value: "true", label: "仅启用" },
  { value: "false", label: "仅禁用" },
];

export function TranslationProtectedTermsPage() {
  useLocale();
  const { matrix, user } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "TRANSLATION_TERMS_WRITE");

  const [categoryFilter, setCategoryFilter] = useState("");
  const [enabledFilter, setEnabledFilter] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<ProtectedTermRow | null>(null);
  const [form, setForm] = useState({
    term: "",
    match_type: "exact" as "exact" | "contains" | "regex",
    category: "brand",
  });
  const [editCategory, setEditCategory] = useState("brand");
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const protectedEnabledParam: { enabled?: boolean } = {};
  if (enabledFilter === "true") protectedEnabledParam.enabled = true;
  else if (enabledFilter === "false") protectedEnabledParam.enabled = false;
  const { data, loading, error, reload } = useAsync(
    () =>
      getProtectedTerms({
        ...(categoryFilter ? { category: categoryFilter } : {}),
        ...protectedEnabledParam,
      }),
    [categoryFilter, enabledFilter]
  );

  async function handleCreate() {
    if (!form.term.trim()) {
      setFormError(t("请填写词条内容"));
      return;
    }
    setFormError(null);
    try {
      await createProtectedTerm(form);
      setShowCreate(false);
      setForm({
        term: "",
        match_type: "exact",
        category: "brand",
      });
      reload();
    } catch (e) {
      const msg = e instanceof ApiError || e instanceof Error ? e.message : t("创建失败");
      setFormError(
        msg.toLowerCase().includes("sensitive")
          ? t("该词条含敏感信息（手机/邮箱等），不能设为保护词")
          : msg
      );
    }
  }

  async function handleSaveEdit() {
    if (!editing) return;
    setFormError(null);
    setBusyId(editing.id);
    try {
      await updateProtectedTerm(editing.id, { category: editCategory });
      setEditing(null);
      reload();
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : t("保存失败"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggle(row: ProtectedTermRow) {
    setActionError(null);
    setBusyId(row.id);
    try {
      if (row.enabled) await disableProtectedTerm(row.id);
      else await updateProtectedTerm(row.id, { enabled: true });
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("操作失败"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(row: ProtectedTermRow) {
    if (
      // eslint-disable-next-line no-alert
      !window.confirm(
        `${t("确认删除该保护词？")}\n${t("词条：")}${row.term || `${row.term_hash.slice(0, 16)}…`}\n${t("删除后不可恢复，桌面端将不再原样保留该词。")}`
      )
    ) {
      return;
    }
    setActionError(null);
    setBusyId(row.id);
    try {
      await deleteProtectedTerm(row.id);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("删除失败"));
    } finally {
      setBusyId(null);
    }
  }

  const cols: TableColumn<ProtectedTermRow>[] = [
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
      key: "category",
      header: t("分类"),
      render: (r) => {
        const opt = CATEGORY_OPTS.find((o) => o.value === r.category);
        return opt ? t(opt.label) : r.category;
      },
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
        <h2 className="hx-page-title">{t("保护词管理")}</h2>
        <span className="hx-page-sub">
          {t(
            "品牌名、产品名、专有词 — 翻译时原样保留。词条加密落库；管理列表可查看词文（不含聊天内容）。词文本身创建后不可修改，可改分类或启停，也可删除。"
          )}
        </span>
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <Alert tone="info">
            {t("手机号、邮箱、银行卡等敏感信息不得设为保护词，系统会自动拒绝。")}
          </Alert>
        </div>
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
          label={t("分类筛选")}
          options={FILTER_CATEGORY_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        />
        <Select
          label={t("状态筛选")}
          options={FILTER_ENABLED_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={enabledFilter}
          onChange={(e) => setEnabledFilter(e.target.value)}
        />
        {canWrite && (
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            {t("新增保护词")}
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
        emptyTitle={t("暂无保护词")}
      >
        {(envelope) => (
          <Table<ProtectedTermRow>
            columns={[
              ...cols,
              ...(canWrite
                ? [
                    {
                      key: "actions" as keyof ProtectedTermRow,
                      header: t("操作"),
                      render: (r: ProtectedTermRow) => (
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-1)", flexWrap: "wrap" }}
                        >
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setEditing(r);
                              setEditCategory(r.category);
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
        <Modal open={showCreate} title={t("新增保护词")} onClose={() => setShowCreate(false)}>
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
              placeholder={t("品牌词/产品词（不要输入手机号/邮箱）")}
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
              label={t("分类")}
              value={form.category}
              options={CATEGORY_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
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
        <Modal open title={t("编辑保护词")} onClose={() => setEditing(null)}>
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
              label={t("分类")}
              value={editCategory}
              options={CATEGORY_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(e) => setEditCategory(e.target.value)}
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
