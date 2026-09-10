/*
 * 群聊留痕 / IM 群聊留痕：选择群后导出成员信息（CSV，不含 hash / @lid 账号）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Modal, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import {
  getArchivedGroupMembers,
  getImArchivedGroupMembers,
  listArchivedGroups,
  listImArchivedGroups,
  type ExternalArchivePlatform,
} from "../../api/archiveApi";
import type { ArchivedGroupMemberRow, ArchivedGroupRow } from "../../api/types";
import { ApiError } from "../../api/errors";
import type { GroupArchiveMode } from "./group";
import { t, useLocale } from "../../i18n";

/** 与弹窗一致的本地化时间；固定 zh-CN + 24h，避免环境 locale 导致 CSV/界面不一致 */
export function fmtMemberTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function roleLabel(role: string | null | undefined, isAdmin: boolean): string {
  const r = (role || "").toLowerCase();
  if (r === "owner") return t("群主");
  if (r === "admin" || isAdmin) return t("管理员");
  if (r === "member") return t("成员");
  return role?.trim() || (isAdmin ? t("管理员") : t("成员"));
}

/** 展示电话：纯数字补 +；已有 + 则原样 */
export function formatMemberPhone(phone: string | null | undefined): string {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  if (raw.startsWith("+")) {
    const d = raw.slice(1).replace(/\D/g, "");
    return d.length >= 8 ? `+${d}` : raw;
  }
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return raw;
}

function csvEscape(v: string): string {
  if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

/**
 * Excel 打开 CSV 时会把「日期/长数字」自动转成单元格类型；
 * 列宽不足时进群时间显示成 ###，电话也会丢前导位。用 ="文本" 强制按文本显示。
 */
export function csvExcelText(v: string): string {
  const s = String(v || "");
  if (!s) return "";
  return `="${s.replace(/"/g, '""')}"`;
}

/** WA 不导出 @lid 账号列；TG/IM 保留可读账号；TG 另附电话（若有） */
export function buildGroupMembersCsv(
  groupTitle: string,
  members: ArchivedGroupMemberRow[],
  mode: GroupArchiveMode,
  platform: ExternalArchivePlatform = "whatsapp"
): string {
  const isIm = mode === "im";
  const isTg = !isIm && platform === "telegram";
  let headers: string[];
  if (isIm) headers = [t("IM昵称"), t("账号"), t("角色"), t("进群时间"), t("状态")];
  else if (isTg)
    headers = [t("Telegram昵称"), t("账号"), t("电话"), t("角色"), t("进群时间"), t("状态")];
  else headers = [t("WhatsApp昵称"), t("电话"), t("角色"), t("进群时间"), t("状态")];
  const lines = [`# ${t("群标题")}: ${groupTitle || t("未命名群")}`, headers.join(",")];
  for (const m of members) {
    const joined = fmtMemberTime(m.joined_at);
    const statusLabel = csvEscape(m.status === "left" ? t("已退群") : t("在群"));
    let row: string[];
    if (isIm) {
      row = [
        csvEscape(m.display_name?.trim() || ""),
        csvEscape(m.account?.trim() || ""),
        csvEscape(roleLabel(m.role, m.is_admin)),
        csvExcelText(joined),
        statusLabel,
      ];
    } else if (isTg) {
      row = [
        csvEscape(m.display_name?.trim() || ""),
        csvEscape(m.account?.trim() || ""),
        csvExcelText(formatMemberPhone(m.phone)),
        csvEscape(roleLabel(m.role, m.is_admin)),
        csvExcelText(joined),
        statusLabel,
      ];
    } else {
      row = [
        csvEscape(m.display_name?.trim() || ""),
        csvExcelText(formatMemberPhone(m.phone)),
        csvEscape(roleLabel(m.role, m.is_admin)),
        csvExcelText(joined),
        statusLabel,
      ];
    }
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
  platform = "whatsapp",
  onClose,
  initialGroupId,
}: {
  open: boolean;
  mode: GroupArchiveMode;
  platform?: ExternalArchivePlatform;
  onClose: () => void;
  initialGroupId?: string | null;
}) {
  const locale = useLocale();
  const isIm = mode === "im";
  const isTg = !isIm && platform === "telegram";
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
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);

    setGroupId(initialGroupId || "");

    setMembers([]);

    setTitle("");
    exportingRef.current = false;
    let cancelled = false;

    setLoadingGroups(true);
    void (
      isIm
        ? listImArchivedGroups({ page: 1, page_size: 100 })
        : listArchivedGroups({
            page: 1,
            page_size: 100,
            platform,
          })
    )
      .then((res) => {
        if (cancelled) return;
        setGroups(res.data ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : t("加载群列表失败"));
      })
      .finally(() => {
        if (!cancelled) setLoadingGroups(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isIm, initialGroupId, platform]);

  useEffect(() => {
    if (!open || !groupId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMembers([]);

      setTitle("");

      setLoadingMembers(false);
      return;
    }
    let cancelled = false;

    setLoadingMembers(true);

    setError(null);
    void (isIm ? getImArchivedGroupMembers(groupId) : getArchivedGroupMembers(groupId, platform))
      .then((payload) => {
        if (cancelled) return;
        setTitle(
          payload.title?.trim() || groups.find((g) => g.id === groupId)?.title?.trim() || ""
        );
        setMembers(payload.members ?? []);
      })
      .catch((e) => {
        if (!cancelled) {
          setMembers([]);
          setError(e instanceof ApiError ? e.message : t("加载群成员失败"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMembers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, groupId, isIm, groups, platform]);

  const groupOpts = useMemo(
    () => [
      { value: "", label: loadingGroups ? t("加载群列表…") : t("请选择要导出的群") },
      ...groups.map((g) => ({
        value: g.id,
        label: `${g.title?.trim() || t("未命名群")}（${g.member_count ?? "?"}${t("人")}${g.status === "dissolved" ? t("·已解散") : ""}）`,
      })),
    ],
    [groups, loadingGroups, locale]
  );

  const cols = useMemo<TableColumn<ArchivedGroupMemberRow>[]>(() => {
    if (isIm) {
      return [
        {
          key: "display_name",
          header: t("IM昵称"),
          render: (r) => r.display_name?.trim() || "—",
        },
        {
          key: "account",
          header: t("账号"),
          render: (r) => r.account?.trim() || "—",
        },
        {
          key: "role",
          header: t("角色"),
          render: (r) => roleLabel(r.role, r.is_admin),
        },
        {
          key: "joined_at",
          header: t("进群时间"),
          render: (r) => fmtMemberTime(r.joined_at) || "—",
        },
        {
          key: "status",
          header: t("状态"),
          render: (r) => (r.status === "left" ? t("已退群") : t("在群")),
        },
      ];
    }
    if (isTg) {
      return [
        {
          key: "display_name",
          header: t("Telegram昵称"),
          render: (r) => r.display_name?.trim() || "—",
        },
        {
          key: "account",
          header: t("账号"),
          render: (r) => r.account?.trim() || "—",
        },
        {
          key: "phone",
          header: t("电话"),
          render: (r) => formatMemberPhone(r.phone) || "—",
        },
        {
          key: "role",
          header: t("角色"),
          render: (r) => roleLabel(r.role, r.is_admin),
        },
        {
          key: "joined_at",
          header: t("进群时间"),
          render: (r) => fmtMemberTime(r.joined_at) || "—",
        },
        {
          key: "status",
          header: t("状态"),
          render: (r) => (r.status === "left" ? t("已退群") : t("在群")),
        },
      ];
    }
    return [
      {
        key: "display_name",
        header: t("WhatsApp昵称"),
        render: (r) => r.display_name?.trim() || "—",
      },
      {
        key: "phone",
        header: t("电话"),
        render: (r) => formatMemberPhone(r.phone) || "—",
      },
      {
        key: "role",
        header: t("角色"),
        render: (r) => roleLabel(r.role, r.is_admin),
      },
      {
        key: "joined_at",
        header: t("进群时间"),
        render: (r) => fmtMemberTime(r.joined_at) || "—",
      },
      {
        key: "status",
        header: t("状态"),
        render: (r) => (r.status === "left" ? t("已退群") : t("在群")),
      },
    ];
  }, [isIm, isTg, locale]);

  const onExport = () => {
    if (exportingRef.current) return;
    if (!groupId) {
      setError(t("请先选择群"));
      return;
    }
    if (!members.length) {
      setError(
        isIm ? t("该群暂无成员可导出") : t("该群暂无成员快照。请确认桌面端已同步群成员后再试。")
      );
      return;
    }
    exportingRef.current = true;
    try {
      const safeName = (title || "group").replace(/[\\/:*?"<>|]/g, "_").slice(0, 40);
      const prefixMap: Record<string, string> = { im: "IM", telegram: "TG" };
      const prefix = isIm ? "IM" : (prefixMap[platform] ?? "WA");
      downloadText(
        `${prefix}-群成员-${safeName}.csv`,
        buildGroupMembersCsv(title, members, mode, platform),
        "text/csv;charset=utf-8"
      );
    } finally {
      window.setTimeout(() => {
        exportingRef.current = false;
      }, 800);
    }
  };

  const modalTitleNonIm = isTg ? t("导出 Telegram 群成员") : t("导出 WhatsApp 群成员");
  const modalTitle = isIm ? t("导出 IM 群成员") : modalTitleNonIm;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={modalTitle}
      style={{ height: "50vh", width: "min(720px, calc(100vw - 32px))" }}
      footer={
        <div
          className="hx-row"
          style={{
            gap: "var(--hx-space-2)",
            justifyContent: "flex-end",
            flexWrap: "wrap",
          }}
        >
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("关闭")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!groupId || loadingMembers}
            onClick={onExport}
          >
            {t("导出 CSV")}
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
          flex: "1 1 auto",
          minHeight: 0,
          boxSizing: "border-box",
        }}
      >
        <Select
          label={t("选择群")}
          options={groupOpts}
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
        />
        {error ? (
          <Alert tone="danger">
            <span
              style={{
                display: "block",
                whiteSpace: "normal",
                wordBreak: "break-word",
                lineHeight: 1.5,
              }}
            >
              {error}
            </span>
          </Alert>
        ) : null}
        {groupId && loadingMembers ? <div className="hx-page-sub">{t("加载成员…")}</div> : null}
        {!loadingMembers && groupId && members.length === 0 ? (
          <Alert tone="warning">
            <span
              style={{
                display: "block",
                whiteSpace: "normal",
                wordBreak: "break-word",
                lineHeight: 1.5,
              }}
            >
              {isIm
                ? t("未找到成员。若群已解散且无快照，将无法导出历史成员。")
                : t("暂无成员快照。桌面端同步群信息后会自动采集成员，请稍后刷新再试。")}
            </span>
          </Alert>
        ) : null}
        {members.length > 0 ? (
          <>
            <div className="hx-page-sub">
              {title || t("未命名群")} · {t("共 {count} 人", { count: members.length })}
              {!isIm && members.every((m) => !formatMemberPhone(m.phone)) ? (
                <span style={{ display: "block", marginTop: 4 }}>
                  {t(
                    "电话为空时，请确认桌面端已重新打开该群并完成同步（WhatsApp 隐私账号可能无法获取号码）。"
                  )}
                </span>
              ) : null}
            </div>
            <div
              style={{
                flex: "1 1 auto",
                minHeight: 0,
                overflow: "auto",
                width: "100%",
                minWidth: 0,
              }}
            >
              <Table
                columns={cols}
                rows={members}
                rowKey={(r) => `${r.account || ""}|${r.joined_at || ""}|${r.display_name || ""}`}
              />
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
