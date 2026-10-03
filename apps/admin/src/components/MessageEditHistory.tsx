/*
 * 归档消息编辑/删除时间线：收起看最终态，展开看从首次发送到最后一次操作。
 */
import { useEffect, useState } from "react";
import { Badge } from "@hx/ui";
import { getImMessageRevisions, getMessageRevisions } from "../api/archiveApi";
import type { ArchiveExportRevision, RevisionRow } from "../api/types";
import { t, useLocale } from "../i18n";

const OP_LABEL: Record<string, string> = {
  create: "发送",
  edit: "编辑",
  delete: "删除",
};

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

function previewContent(content: string | null | undefined, op: string): string {
  if (op === "delete") return t("（已删除）");
  const text = (content ?? "").trim();
  if (!text) return "—";
  if (text.length > 200) return `${text.slice(0, 200)}…`;
  return text;
}

export function hasEditHistory(row: {
  edited?: boolean;
  deleted?: boolean;
  edit_count?: number;
  revisions?: unknown[];
}): boolean {
  if (row.edited || row.deleted) return true;
  if ((row.edit_count ?? 0) > 0) return true;
  if (Array.isArray(row.revisions) && row.revisions.length > 0) return true;
  return false;
}

/** 列表页：按需拉取修订 */
export function MessageEditHistoryLoader({
  messageId,
  mode,
  expanded,
}: {
  messageId: string;
  mode: "whatsapp" | "im";
  expanded: boolean;
}) {
  useLocale();
  const [rows, setRows] = useState<RevisionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);

    setError(null);
    const fetchRevs =
      mode === "im" ? getImMessageRevisions(messageId) : getMessageRevisions(messageId);
    void fetchRevs
      .then((data) => {
        if (!cancelled) setRows(data ?? []);
      })
      .catch(() => {
        if (!cancelled) setError("加载详情失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, messageId, mode]);

  if (!expanded) return null;
  if (loading)
    return (
      <div className="hx-page-sub" style={{ marginTop: 6 }}>
        {t("加载详情…")}
      </div>
    );
  if (error)
    return (
      <div className="hx-page-sub" style={{ marginTop: 6, color: "var(--hx-danger, #f87171)" }}>
        {t(error)}
      </div>
    );
  if (!rows || rows.length === 0) {
    return (
      <div className="hx-page-sub" style={{ marginTop: 6 }}>
        {t("暂无修订记录")}
      </div>
    );
  }
  return <MessageEditHistoryTimeline revisions={rows} />;
}

/** 导出预览：使用已随 payload 带回的 revisions */
export function MessageEditHistoryTimeline({
  revisions,
}: {
  revisions: Array<RevisionRow | ArchiveExportRevision>;
}) {
  useLocale();
  return (
    <div
      style={{
        marginTop: 8,
        padding: "8px 10px",
        borderRadius: 8,
        border: "1px solid var(--hx-border-subtle, #2a3140)",
        background: "rgba(255,255,255,0.03)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div className="hx-page-sub" style={{ fontWeight: 600 }}>
        {t("查看详情（{count}）", { count: revisions.length })}
      </div>
      {revisions.map((r) => {
        const opToneMap: Record<string, "danger" | "warning" | "info"> = {
          delete: "danger",
          edit: "warning",
        };
        const opTone = opToneMap[r.op] ?? "info";
        return (
          <div
            key={`${r.revision}-${r.op}-${r.occurred_at}`}
            style={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: "4px 10px",
              fontSize: 12,
            }}
          >
            <span>
              <Badge tone={opTone}>
                {t(OP_LABEL[r.op] ?? r.op)}#{r.revision}
              </Badge>
            </span>
            <span className="hx-page-sub">{fmtTime(r.occurred_at)}</span>
            <span
              className="hx-page-sub"
              style={{ gridColumn: "1 / -1", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
            >
              {previewContent(r.content, r.op)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function EditHistoryToggle({
  expanded,
  onToggle,
  label = "查看详情",
}: {
  expanded: boolean;
  onToggle: () => void;
  label?: string;
}) {
  useLocale();
  return (
    <button
      type="button"
      className="hx-page-sub"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      style={{
        background: "none",
        border: "none",
        padding: 0,
        color: "var(--hx-accent, #3b82f6)",
        cursor: "pointer",
        textDecoration: "underline",
        whiteSpace: "nowrap",
        font: "inherit",
      }}
    >
      {expanded ? t("收起") : t(label)}
    </button>
  );
}
