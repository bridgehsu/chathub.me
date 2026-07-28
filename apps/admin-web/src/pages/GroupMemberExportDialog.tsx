/*
 * 群聊留痕 / IM 群聊留痕：选择群后导出成员信息（CSV，不含 hash / @lid 账号）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Modal, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { getArchivedGroupMembers, getImArchivedGroupMembers, listArchivedGroups, listImArchivedGroups } from "../api/archiveApi";
import type { ArchivedGroupMemberRow, ArchivedGroupRow } from "../api/types";
import { ApiError } from "../api/errors";
import type { GroupArchiveMode } from "./GroupArchivePage";

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}

function roleLabel(role: string | null | undefined, isAdmin: boolean): string {
  const r = (role || "").toLowerCase();
  if (r === "owner") return "群主";
  if (r === "admin" || isAdmin) return "管理员";
  if (r === "member") return "成员";
  return role?.trim() || (isAdmin ? "管理员" : "成员");
}

function csvEscape(v: string): string {
  if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

/** WA 不导出 @lid 账号列；IM 保留可读用户名作为「账号」 */
function buildCsv(groupTitle: string, members: ArchivedGroupMemberRow[], mode: GroupArchiveMode): string {
  const isIm = mode === "im";
  const headers = isIm
    ? ["IM昵称", "账号", "角色", "进群时间", "状态"]
    : ["WhatsApp昵称", "电话", "角色", "进群时间", "状态"];
  const lines = [
    `# 群标题: ${groupTitle || "未命名群"}`,
    headers.join(",")
  ];
  for (const m of members) {
    const row = isIm
      ? [
          csvEscape(m.display_name?.trim() || ""),
          csvEscape(m.account?.trim() || ""),
          csvEscape(roleLabel(m.role, m.is_admin)),
          csvEscape(fmtTime(m.joined_at)),
          csvEscape(m.status === "left" ? "已退群" : "在群")
        ]
      : [
          csvEscape(m.display_name?.trim() || ""),
          csvEscape(m.phone?.trim() || ""),
          csvEscape(roleLabel(m.role, m.is_admin)),
          csvEscape(fmtTime(m.joined_at)),
          csvEscape(m.status === "left" ? "已退群" : "在群")
        ];
    lines.push(row.join(","));
  }
  return `\uFEFF${lines.join("\n")}`;
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function GroupMemberExportDialog({
  open,
  mode,
  onClose,
  initialGroupId
}: {
  open: boolean;
  mode: GroupArchiveMode;
  onClose: () => void;
  initialGroupId?: string | null;
}) {
  const isIm = mode === "im";
  const [groups, setGroups] = useState<ArchivedGroupRow[]>([]);
  const [groupId, setGroupId] = useState(initialGroupId || "");
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<ArchivedGroupMemberRow[]>([]);
  const exportingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setGroupId(initialGroupId || "");
    setMembers([]);
    setTitle("");
    exportingRef.current = false;
    let cancelled = false;
    setLoadingGroups(true);
    void (isIm ? listImArchivedGroups({ page: 1, page_size: 100 }) : listArchivedGroups({ page: 1, page_size: 100 }))
      .then((res) => {
        if (cancelled) return;
        setGroups(res.data ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : "加载群列表失败");
      })
      .finally(() => {
        if (!cancelled) setLoadingGroups(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isIm, initialGroupId]);

  useEffect(() => {
    if (!open || !groupId) {
      setMembers([]);
      setTitle("");
      setLoadingMembers(false);
      return;
    }
    let cancelled = false;
    setLoadingMembers(true);
    setError(null);
    void (isIm ? getImArchivedGroupMembers(groupId) : getArchivedGroupMembers(groupId))
      .then((payload) => {
        if (cancelled) return;
        setTitle(payload.title?.trim() || groups.find((g) => g.id === groupId)?.title?.trim() || "");
        setMembers(payload.members ?? []);
      })
      .catch((e) => {
        if (!cancelled) {
          setMembers([]);
          setError(e instanceof ApiError ? e.message : "加载群成员失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMembers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, groupId, isIm, groups]);

  const groupOpts = useMemo(
    () => [
      { value: "", label: loadingGroups ? "加载群列表…" : "请选择要导出的群" },
      ...groups.map((g) => ({
        value: g.id,
        label: `${g.title?.trim() || "未命名群"}（${g.member_count ?? "?"}人${g.status === "dissolved" ? "·已解散" : ""}）`
      }))
    ],
    [groups, loadingGroups]
  );

  const cols = useMemo<TableColumn<ArchivedGroupMemberRow>[]>(() => {
    if (isIm) {
      return [
        { key: "display_name", header: "IM昵称", render: (r) => r.display_name?.trim() || "—" },
        { key: "account", header: "账号", render: (r) => r.account?.trim() || "—" },
        { key: "role", header: "角色", render: (r) => roleLabel(r.role, r.is_admin) },
        { key: "joined_at", header: "进群时间", render: (r) => fmtTime(r.joined_at) || "—" },
        { key: "status", header: "状态", render: (r) => (r.status === "left" ? "已退群" : "在群") }
      ];
    }
    return [
      { key: "display_name", header: "WhatsApp昵称", render: (r) => r.display_name?.trim() || "—" },
      { key: "phone", header: "电话", render: (r) => r.phone?.trim() || "—" },
      { key: "role", header: "角色", render: (r) => roleLabel(r.role, r.is_admin) },
      { key: "joined_at", header: "进群时间", render: (r) => fmtTime(r.joined_at) || "—" },
      { key: "status", header: "状态", render: (r) => (r.status === "left" ? "已退群" : "在群") }
    ];
  }, [isIm]);

  const onExport = () => {
    if (exportingRef.current) return;
    if (!groupId) {
      setError("请先选择群");
      return;
    }
    if (!members.length) {
      setError(isIm ? "该群暂无成员可导出" : "该群暂无成员快照。请确认桌面端已同步群成员后再试。");
      return;
    }
    exportingRef.current = true;
    try {
      const safeName = (title || "group").replace(/[\\/:*?"<>|]/g, "_").slice(0, 40);
      downloadText(
        `${isIm ? "IM" : "WA"}-群成员-${safeName}.csv`,
        buildCsv(title, members, mode),
        "text/csv;charset=utf-8"
      );
    } finally {
      window.setTimeout(() => {
        exportingRef.current = false;
      }, 800);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isIm ? "导出 IM 群成员" : "导出群成员"}
      footer={
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Button type="button" variant="ghost" onClick={onClose}>
            关闭
          </Button>
          <Button type="button" variant="primary" disabled={!groupId || loadingMembers} onClick={onExport}>
            导出 CSV
          </Button>
        </div>
      }
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--hx-space-3)",
          width: "100%",
          maxWidth: "100%",
          minWidth: 0,
          boxSizing: "border-box"
        }}
      >
        <Select label="选择群" options={groupOpts} value={groupId} onChange={(e) => setGroupId(e.target.value)} />
        {error ? (
          <Alert tone="danger">
            <span style={{ display: "block", whiteSpace: "normal", wordBreak: "break-word", lineHeight: 1.5 }}>{error}</span>
          </Alert>
        ) : null}
        {groupId && loadingMembers ? <div className="hx-page-sub">加载成员…</div> : null}
        {!loadingMembers && groupId && members.length === 0 ? (
          <Alert tone="warning">
            <span style={{ display: "block", whiteSpace: "normal", wordBreak: "break-word", lineHeight: 1.5 }}>
              {isIm
                ? "未找到成员。若群已解散且无快照，将无法导出历史成员。"
                : "暂无成员快照。桌面端同步群信息后会自动采集成员，请稍后刷新再试。"}
            </span>
          </Alert>
        ) : null}
        {members.length > 0 ? (
          <>
            <div className="hx-page-sub">
              {title || "未命名群"} · 共 {members.length} 人
            </div>
            <div style={{ maxHeight: "min(360px, 45vh)", overflow: "auto", width: "100%", minWidth: 0 }}>
              <Table columns={cols} rows={members} rowKey={(r) => `${r.account || ""}|${r.joined_at || ""}|${r.display_name || ""}`} />
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
