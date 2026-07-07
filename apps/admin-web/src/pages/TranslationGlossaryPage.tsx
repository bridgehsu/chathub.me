import { useState } from "react";
import { Table, Badge, Button, Modal, Input, Select, Alert } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { getGlossaryTerms, createGlossaryTerm, disableGlossaryTerm } from "../api/translationQualityApi";
import type { GlossaryTermRow } from "../api/types";

const CATEGORY_OPTS = [
  { value: "general", label: "通用" },
  { value: "brand", label: "品牌词" },
  { value: "product", label: "产品词" },
  { value: "domain", label: "行业术语" }
];

const cols: TableColumn<GlossaryTermRow>[] = [
  { key: "source_lang", header: "源语言", render: (r) => r.source_lang },
  { key: "target_lang", header: "目标语言", render: (r) => r.target_lang },
  { key: "category", header: "分类", render: (r) => r.category },
  { key: "priority", header: "优先级", render: (r) => String(r.priority) },
  { key: "enabled", header: "状态", render: (r) => <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "启用" : "禁用"}</Badge> },
  { key: "source_term_hash", header: "词条 Hash", render: (r) => <code className="hx-page-sub">{r.source_term_hash.slice(0, 16)}…</code> },
  { key: "created_at", header: "创建时间", render: (r) => r.created_at.slice(0, 10) }
];

export function TranslationGlossaryPage() {
  const { matrix, user } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "TRANSLATION_GLOSSARY_WRITE");

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ source_term: "", target_term: "", source_lang: "en", target_lang: "zh-cn", category: "general", priority: 0 });
  const [createError, setCreateError] = useState<string | null>(null);
  const [disabling, setDisabling] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(() => getGlossaryTerms(), []);

  async function handleCreate() {
    if (!form.source_term.trim() || !form.target_term.trim()) { setCreateError("请填写源词条和目标词条"); return; }
    setCreateError(null);
    try {
      await createGlossaryTerm(form);
      setShowCreate(false);
      setForm({ source_term: "", target_term: "", source_lang: "en", target_lang: "zh-cn", category: "general", priority: 0 });
      reload();
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "创建失败");
    }
  }

  async function handleDisable(id: string) {
    setDisabling(id);
    try { await disableGlossaryTerm(id); reload(); }
    finally { setDisabling(null); }
  }

  return (
    <div className="hx-page">
      <div className="hx-page-header">
        <h2 className="hx-page-title">翻译术语表</h2>
        <span className="hx-page-sub">配置源语言词条与对应目标语言术语。词条内容加密存储，列表不显示明文。不显示聊天内容。</span>
      </div>

      {canWrite && (
        <div style={{ marginBottom: "var(--hx-space-3)" }}>
          <Button variant="primary" onClick={() => setShowCreate(true)}>新增术语</Button>
        </div>
      )}

      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={(d) => (d.data ?? []).length === 0} emptyTitle="暂无术语">
        {(envelope) => (
          <Table<GlossaryTermRow>
            columns={[
              ...cols,
              ...(canWrite ? [{
                key: "actions" as keyof GlossaryTermRow,
                header: "操作",
                render: (r: GlossaryTermRow) => r.enabled
                  ? <Button variant="ghost" onClick={() => void handleDisable(r.id)} disabled={disabling === r.id}>禁用</Button>
                  : <span className="hx-page-sub">已禁用</span>
              }] : [])
            ]}
            rows={envelope.data ?? []}
            rowKey={(r) => r.id}
          />
        )}
      </AsyncView>

      {showCreate && (
        <Modal open={showCreate} title="新增术语" onClose={() => setShowCreate(false)}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-2)" }}>
            {createError && <Alert tone="danger">{createError}</Alert>}
            <Input label="源词条" value={form.source_term} onChange={(e) => setForm((f) => ({ ...f, source_term: e.target.value }))} placeholder="原文词条（不要输入手机号/邮箱）" />
            <Input label="目标词条" value={form.target_term} onChange={(e) => setForm((f) => ({ ...f, target_term: e.target.value }))} placeholder="目标语言对应词条" />
            <Input label="源语言" value={form.source_lang} onChange={(e) => setForm((f) => ({ ...f, source_lang: e.target.value }))} />
            <Input label="目标语言" value={form.target_lang} onChange={(e) => setForm((f) => ({ ...f, target_lang: e.target.value }))} />
            <Select label="分类" value={form.category} options={CATEGORY_OPTS} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} />
            <div style={{ display: "flex", gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
              <Button variant="ghost" onClick={() => setShowCreate(false)}>取消</Button>
              <Button variant="primary" onClick={() => void handleCreate()}>创建</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
