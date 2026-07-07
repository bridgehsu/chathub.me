import { useState } from "react";
import { Table, Badge, Button, Modal, Input, Select, Alert } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { getProtectedTerms, createProtectedTerm, disableProtectedTerm } from "../api/translationQualityApi";
import type { ProtectedTermRow } from "../api/types";

const CATEGORY_OPTS = [
  { value: "brand", label: "品牌词" },
  { value: "product", label: "产品词" },
  { value: "person", label: "人名代号" },
  { value: "domain", label: "业务专有词" }
];

const MATCH_OPTS = [
  { value: "exact", label: "精确匹配" },
  { value: "contains", label: "包含匹配" },
  { value: "regex", label: "正则表达式" }
];

const cols: TableColumn<ProtectedTermRow>[] = [
  { key: "match_type", header: "匹配类型", render: (r) => r.match_type },
  { key: "category", header: "分类", render: (r) => r.category },
  { key: "enabled", header: "状态", render: (r) => <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "启用" : "禁用"}</Badge> },
  { key: "term_hash", header: "词条 Hash", render: (r) => <code className="hx-page-sub">{r.term_hash.slice(0, 16)}…</code> },
  { key: "created_at", header: "创建时间", render: (r) => r.created_at.slice(0, 10) }
];

export function TranslationProtectedTermsPage() {
  const { matrix, user } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "TRANSLATION_TERMS_WRITE");

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ term: "", match_type: "exact" as "exact" | "contains" | "regex", category: "brand" });
  const [createError, setCreateError] = useState<string | null>(null);
  const [disabling, setDisabling] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(() => getProtectedTerms(), []);

  async function handleCreate() {
    if (!form.term.trim()) { setCreateError("请填写词条内容"); return; }
    setCreateError(null);
    try {
      await createProtectedTerm(form);
      setShowCreate(false);
      setForm({ term: "", match_type: "exact", category: "brand" });
      reload();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "创建失败";
      setCreateError(msg.includes("sensitive") ? "该词条含敏感信息（手机/邮箱等），不能设为保护词" : msg);
    }
  }

  async function handleDisable(id: string) {
    setDisabling(id);
    try { await disableProtectedTerm(id); reload(); }
    finally { setDisabling(null); }
  }

  return (
    <div className="hx-page">
      <div className="hx-page-header">
        <h2 className="hx-page-title">保护词管理</h2>
        <span className="hx-page-sub">品牌名、产品名、专有词 — 翻译时不应被翻译的词。词条内容加密存储，不显示明文，不显示聊天内容。</span>
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <Alert tone="info">手机号、邮箱、银行卡等敏感信息不得设为保护词，系统会自动拒绝。</Alert>
        </div>
      </div>

      {canWrite && (
        <div style={{ marginBottom: "var(--hx-space-3)" }}>
          <Button variant="primary" onClick={() => setShowCreate(true)}>新增保护词</Button>
        </div>
      )}

      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={(d) => (d.data ?? []).length === 0} emptyTitle="暂无保护词">
        {(envelope) => (
          <Table<ProtectedTermRow>
            columns={[
              ...cols,
              ...(canWrite ? [{
                key: "actions" as keyof ProtectedTermRow,
                header: "操作",
                render: (r: ProtectedTermRow) => r.enabled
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
        <Modal open={showCreate} title="新增保护词" onClose={() => setShowCreate(false)}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-2)" }}>
            {createError && <Alert tone="danger">{createError}</Alert>}
            <Input label="词条内容" value={form.term} onChange={(e) => setForm((f) => ({ ...f, term: e.target.value }))} placeholder="品牌词/产品词（不要输入手机号/邮箱）" />
            <Select label="匹配类型" value={form.match_type} options={MATCH_OPTS} onChange={(e) => setForm((f) => ({ ...f, match_type: e.target.value as "exact" | "contains" | "regex" }))} />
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
