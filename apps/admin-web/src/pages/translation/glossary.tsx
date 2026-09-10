import { useState } from "react";
import { Table, Badge, Button, Modal, Input, Select, Alert } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  getGlossaryTerms,
  createGlossaryTerm,
  updateGlossaryTerm,
  disableGlossaryTerm,
  deleteGlossaryTerm,
} from "../../api/translationQualityApi";
import { ApiError } from "../../api/errors";
import type { GlossaryTermRow } from "../../api/types";
import { t, useLocale } from "../../i18n";

const CATEGORY_OPTS = [
  { value: "general", label: "通用" },
  { value: "brand", label: "品牌词" },
  { value: "product", label: "产品词" },
  { value: "domain", label: "行业术语" },
];

const FILTER_ENABLED_OPTS = [
  { value: "", label: "全部状态" },
  { value: "true", label: "仅启用" },
  { value: "false", label: "仅禁用" },
];

export function TranslationGlossaryPage() {
  useLocale();
  const { matrix, user } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "TRANSLATION_GLOSSARY_WRITE");

  const [enabledFilter, setEnabledFilter] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    source_term: "",
    target_term: "",
    source_lang: "en",
    target_lang: "zh-cn",
    category: "general",
    priority: 0,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const glossaryEnabledParam: { enabled?: boolean } = {};
  if (enabledFilter === "true") glossaryEnabledParam.enabled = true;
  else if (enabledFilter === "false") glossaryEnabledParam.enabled = false;
  const { data, loading, error, reload } = useAsync(
    () =>
      getGlossaryTerms({
        ...glossaryEnabledParam,
      }),
    [enabledFilter]
  );

  async function handleCreate() {
    if (!form.source_term.trim() || !form.target_term.trim()) {
      setFormError(t("请填写源词条和目标词条"));
      return;
    }
    setFormError(null);
    try {
      await createGlossaryTerm(form);
      setShowCreate(false);
      setForm({
        source_term: "",
        target_term: "",
        source_lang: "en",
        target_lang: "zh-cn",
        category: "general",
        priority: 0,
      });
      reload();
    } catch (e) {
      setFormError(e instanceof ApiError || e instanceof Error ? e.message : t("创建失败"));
    }
  }

  async function handleToggle(row: GlossaryTermRow) {
    setActionError(null);
    setBusyId(row.id);
    try {
      if (row.enabled) await disableGlossaryTerm(row.id);
      else await updateGlossaryTerm(row.id, { enabled: true });
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("操作失败"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(row: GlossaryTermRow) {
    if (
      // eslint-disable-next-line no-alert
      !window.confirm(
        `${t("确认删除该术语？")}\nHash：${row.source_term_hash.slice(0, 16)}…\n${t("删除后不可恢复，桌面端将不再应用该术语映射。")}`
      )
    ) {
      return;
    }
    setActionError(null);
    setBusyId(row.id);
    try {
      await deleteGlossaryTerm(row.id);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("删除失败"));
    } finally {
      setBusyId(null);
    }
  }

  const cols: TableColumn<GlossaryTermRow>[] = [
    {
      key: "source_lang",
      header: t("源语言"),
      render: (r) => r.source_lang,
    },
    {
      key: "target_lang",
      header: t("目标语言"),
      render: (r) => r.target_lang,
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
      key: "priority",
      header: t("优先级"),
      render: (r) => String(r.priority),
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
      key: "source_term_hash",
      header: t("词条 Hash"),
      render: (r) => <code className="hx-page-sub">{r.source_term_hash.slice(0, 16)}…</code>,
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
        <h2 className="hx-page-title">{t("翻译术语表")}</h2>
        <span className="hx-page-sub">
          {t(
            "配置源语言词条与对应目标语言术语。词条内容加密存储，列表不显示明文与聊天内容。可启停或删除词条。"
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
          label={t("状态筛选")}
          options={FILTER_ENABLED_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={enabledFilter}
          onChange={(e) => setEnabledFilter(e.target.value)}
        />
        {canWrite && (
          <Button variant="primary" onClick={() => setShowCreate(true)}>
            {t("新增术语")}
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
        emptyTitle={t("暂无术语")}
      >
        {(envelope) => (
          <Table<GlossaryTermRow>
            columns={[
              ...cols,
              ...(canWrite
                ? [
                    {
                      key: "actions" as keyof GlossaryTermRow,
                      header: t("操作"),
                      render: (r: GlossaryTermRow) => (
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-1)", flexWrap: "wrap" }}
                        >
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
        <Modal open={showCreate} title={t("新增术语")} onClose={() => setShowCreate(false)}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--hx-space-2)",
            }}
          >
            {formError && <Alert tone="danger">{formError}</Alert>}
            <Input
              label={t("源词条")}
              value={form.source_term}
              onChange={(e) => setForm((f) => ({ ...f, source_term: e.target.value }))}
              placeholder={t("原文词条（不要输入手机号/邮箱）")}
            />
            <Input
              label={t("目标词条")}
              value={form.target_term}
              onChange={(e) => setForm((f) => ({ ...f, target_term: e.target.value }))}
              placeholder={t("目标语言对应词条")}
            />
            <Input
              label={t("源语言")}
              value={form.source_lang}
              onChange={(e) => setForm((f) => ({ ...f, source_lang: e.target.value }))}
            />
            <Input
              label={t("目标语言")}
              value={form.target_lang}
              onChange={(e) => setForm((f) => ({ ...f, target_lang: e.target.value }))}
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
    </div>
  );
}
