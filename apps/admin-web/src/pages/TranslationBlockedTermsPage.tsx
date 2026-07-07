import { useState } from "react";
import { Table, Badge, Button, Modal, Input, Select, Alert } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { getBlockedTerms, createBlockedTerm, disableBlockedTerm } from "../api/translationQualityApi";
import type { BlockedTermRow } from "../api/types";

const SEVERITY_TONE = { low: "info", medium: "warning", high: "danger" } as const;

const SEVERITY_OPTS = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" }
];

const MATCH_OPTS = [
  { value: "exact", label: "精确匹配" },
  { value: "contains", label: "包含匹配" },
  { value: "regex", label: "正则表达式" }
];

const cols: TableColumn<BlockedTermRow>[] = [
  { key: "match_type", header: "匹配类型", render: (r) => r.match_type },
  { key: "severity", header: "严重等级", render: (r) => <Badge tone={SEVERITY_TONE[r.severity] ?? "neutral"}>{r.severity}</Badge> },
  { key: "enabled", header: "状态", render: (r) => <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "启用" : "禁用"}</Badge> },
  { key: "term_hash", header: "词条 Hash", render: (r) => <code className="hx-page-sub">{r.term_hash.slice(0, 16)}…</code> },
  { key: "created_at", header: "创建时间", render: (r) => r.created_at.slice(0, 10) }
];

export function TranslationBlockedTermsPage() {
  const { matrix, user } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "TRANSLATION_TERMS_WRITE");

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ term: "", match_type: "exact" as "exact" | "contains" | "regex", severity: "medium" as "low" | "medium" | "high" });
  const [createError, setCreateError] = useState<string | null>(null);
  const [disabling, setDisabling] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(() => getBlockedTerms(), []);

  async function handleCreate() {
    if (!form.term.trim()) { setCreateError("请填写词条内容"); return; }
    setCreateError(null);
    try {
      await createBlockedTerm(form);
      setShowCreate(false);
      setForm({ term: "", match_type: "exact", severity: "medium" });
      reload();
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "创建失败");
    }
  }

  async function handleDisable(id: string) {
    setDisabling(id);
    try { await disableBlockedTerm(id); reload(); }
    finally { setDisabling(null); }
  }

  return (
    <div className="hx-page">
      <div className="hx-page-header">
        <h2 className="hx-page-title">黑名单词管理</h2>
        <span className="hx-page-sub">不允许出现在翻译结果中的词。命中后标记低质量，不自动插入输入框。词条加密存储，不显示明文，不显示聊天内容。</span>
      </div>

      {canWrite && (
        <div style={{ marginBottom: "var(--hx-space-3)" }}>
          <Button variant="primary" onClick={() => setShowCreate(true)}>新增黑名单词</Button>
        </div>
      )}

      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={(d) => (d.data ?? []).length === 0} emptyTitle="暂无黑名单词">
        {(envelope) => (
          <Table<BlockedTermRow>
            columns={[
              ...cols,
              ...(canWrite ? [{
                key: "actions" as keyof BlockedTermRow,
                header: "操作",
                render: (r: BlockedTermRow) => r.enabled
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
        <Modal open={showCreate} title="新增黑名单词" onClose={() => setShowCreate(false)}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-2)" }}>
            {createError && <Alert tone="danger">{createError}</Alert>}
            <Input label="词条内容" value={form.term} onChange={(e) => setForm((f) => ({ ...f, term: e.target.value }))} placeholder="禁止在翻译结果中出现的词" />
            <Select label="匹配类型" value={form.match_type} options={MATCH_OPTS} onChange={(e) => setForm((f) => ({ ...f, match_type: e.target.value as "exact" | "contains" | "regex" }))} />
            <Select label="严重等级" value={form.severity} options={SEVERITY_OPTS} onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value as "low" | "medium" | "high" }))} />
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
