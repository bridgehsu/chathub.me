/*
 * #4 群聊创建/解散留痕。外联按 WhatsApp / Telegram 分栏；IM 独立入口。
 */
import { useEffect, useMemo, useState } from "react";
import { Table, Select, Badge, Alert, Button, Modal, Tabs } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { useArchiveFilterOptions } from "../../hooks/useArchiveFilterOptions";
import { useImArchiveFilterOptions } from "../../hooks/useImArchiveFilterOptions";
import {
  getArchivedGroup,
  getArchivedGroupEvents,
  getImArchivedGroup,
  getImArchivedGroupEvents,
  listArchivedGroups,
  listImArchivedGroups,
  type ExternalArchivePlatform,
  type GroupArchiveFilters,
} from "../../api/archiveApi";
import type { ArchivedGroupEventRow, ArchivedGroupRow } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { GroupMemberExportDialog } from "./group-member-export-dialog";
import { t, useLocale } from "../../i18n";

export type GroupArchiveMode = "whatsapp" | "im";

const PAGE_SIZE = 20;

function fmtTime(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : "—";
}

function operatorLabel(row: {
  operator_name?: string | null;
  operator_user_id?: string | null;
}): string {
  return row.operator_name?.trim() || "—";
}

function platformLabel(platform: string | null | undefined): string {
  if (platform === "telegram") return "Telegram";
  if (platform === "whatsapp") return "WhatsApp";
  return platform?.trim() || "—";
}

export function GroupArchivePage({ mode = "whatsapp" }: { mode?: GroupArchiveMode }) {
  const locale = useLocale();
  const isIm = mode === "im";

  const STATUS_OPTS = useMemo(
    () => [
      { value: "", label: t("全部状态") },
      { value: "active", label: t("活跃") },
      { value: "dissolved", label: t("已解散") },
    ],
    [locale]
  );

  const eventLabel = (event: string) => {
    const map: Record<string, string> = {
      created: t("创建"),
      updated: t("更新"),
      title_changed: t("标题变更"),
      member_count_changed: t("人数变更"),
      dissolved: t("解散"),
    };
    return map[event] ?? event;
  };
  const { user, matrix } = useAuth();
  const canExport = can(matrix, user?.role ?? null, "ARCHIVE_EXPORT");
  const waFilters = useArchiveFilterOptions();
  const imFilters = useImArchiveFilterOptions();
  const accountOptions = isIm ? imFilters.accountOptions : waFilters.operatorOptions;
  const envOptions = waFilters.envOptions;
  const accountLabel = isIm ? t("账号") : t("客服");
  const [platform, setPlatform] = useState<ExternalArchivePlatform>("whatsapp");
  const [filters, setFilters] = useState<GroupArchiveFilters>({});
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportGroupId, setExportGroupId] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPage(1);

    setDetailId(null);

    setFilters({});
  }, [platform]);

  const query = useMemo<GroupArchiveFilters>(() => {
    const base: GroupArchiveFilters = {
      ...filters,
      page,
      page_size: PAGE_SIZE,
    };
    if (isIm) {
      delete base.env_id;
      delete base.platform;
    } else {
      base.platform = platform;
    }
    return base;
  }, [filters, page, isIm, platform]);

  const { data, loading, error, reload } = useAsync(
    () => (isIm ? listImArchivedGroups(query) : listArchivedGroups(query)),
    [query, isIm]
  );

  const detailQuery = useAsync(async () => {
    if (!detailId) return null;
    const [group, events] = await Promise.all(
      isIm
        ? [getImArchivedGroup(detailId), getImArchivedGroupEvents(detailId)]
        : [getArchivedGroup(detailId, platform), getArchivedGroupEvents(detailId, platform)]
    );
    return { group, events };
  }, [detailId, isIm, platform]);

  function setFilter(patch: Partial<GroupArchiveFilters>) {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  }

  const cols = useMemo<TableColumn<ArchivedGroupRow>[]>(() => {
    const base: TableColumn<ArchivedGroupRow>[] = [
      {
        key: "title",
        header: t("群标题"),
        render: (r) => r.title?.trim() || "—",
      },
      {
        key: "status",
        header: t("状态"),
        render: (r) =>
          r.status === "dissolved" ? (
            <Badge tone="danger">{t("已解散")}</Badge>
          ) : (
            <Badge tone="success">{t("活跃")}</Badge>
          ),
      },
      {
        key: "member_count",
        header: t("人数"),
        render: (r) => (r.member_count == null ? "—" : String(r.member_count)),
      },
      {
        key: "creator_name",
        header: t("创建人"),
        render: (r) => r.creator_name?.trim() || "—",
      },
      {
        key: "operator_name",
        header: accountLabel,
        render: (r) => operatorLabel(r),
      },
    ];
    if (!isIm) {
      base.push(
        {
          key: "platform",
          header: t("平台"),
          render: (r) => (
            <Badge tone={(r.platform ?? platform) === "telegram" ? "warning" : "success"}>
              {platformLabel(r.platform ?? platform)}
            </Badge>
          ),
        },
        {
          key: "env_id",
          header: t("环境"),
          render: (r) => r.env_id ?? "—",
        }
      );
    }
    base.push(
      {
        key: "created_at_src",
        header: t("创建时间"),
        render: (r) => fmtTime(r.created_at_src),
      },
      {
        key: "updated_at_src",
        header: t("修改时间"),
        render: (r) => fmtTime(r.updated_at_src),
      },
      {
        key: "dissolved_at",
        header: t("解散时间"),
        render: (r) => fmtTime(r.dissolved_at),
      },
      {
        key: "id",
        header: t("操作"),
        render: (r) => (
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <button
              type="button"
              className="hx-page-sub"
              style={{
                background: "none",
                border: "none",
                padding: 0,
                color: "var(--hx-accent, #3b82f6)",
                cursor: "pointer",
                textDecoration: "underline",
              }}
              onClick={() => setDetailId(r.id)}
            >
              {t("查看详情")}
            </button>
            {canExport ? (
              <button
                type="button"
                className="hx-page-sub"
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  color: "var(--hx-accent, #3b82f6)",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
                onClick={() => {
                  setExportGroupId(r.id);
                  setExportOpen(true);
                }}
              >
                {t("导出成员")}
              </button>
            ) : null}
          </span>
        ),
      }
    );
    return base;
  }, [isIm, accountLabel, canExport, platform, locale]);

  const eventCols = useMemo<TableColumn<ArchivedGroupEventRow>[]>(
    () => [
      {
        key: "occurred_at",
        header: t("发生时间"),
        render: (r) => fmtTime(r.occurred_at),
      },
      {
        key: "event",
        header: t("事件"),
        render: (r) => eventLabel(r.event),
      },
      {
        key: "title",
        header: t("标题"),
        render: (r) => r.title?.trim() || "—",
      },
      {
        key: "member_count",
        header: t("人数"),
        render: (r) => (r.member_count == null ? "—" : String(r.member_count)),
      },
      {
        key: "operator_name",
        header: accountLabel,
        render: (r) => operatorLabel(r),
      },
    ],
    [accountLabel, locale]
  );

  const total = data?.pagination?.filtered_total ?? 0;
  const hasNext = page * PAGE_SIZE < total;
  const nonImGroupEmptyTitle =
    platform === "telegram" ? t("暂无 Telegram 群聊留痕") : t("暂无 WhatsApp 群聊留痕");
  const groupEmptyTitle = isIm ? t("暂无 IM 群聊留痕") : nonImGroupEmptyTitle;

  return (
    <div>
      <div className="hx-page-title">{isIm ? t("IM 群聊留痕") : t("群聊留痕")}</div>
      <Alert tone="info">
        {isIm
          ? t(
              "只读 · 内部 IM 群创建 / 标题变更 / 人数变更 / 解散档案。可选择群后导出成员（昵称、进群时间等）。"
            )
          : t("只读 · 按平台浏览外联群创建 / 标题变更 / 人数变更 / 解散档案。可选择群后导出成员。")}
      </Alert>

      {!isIm ? (
        <div style={{ marginTop: "var(--hx-space-3)" }}>
          <Tabs
            items={[
              { key: "whatsapp", label: "WhatsApp" },
              { key: "telegram", label: "Telegram" },
            ]}
            value={platform}
            onChange={(key) => setPlatform(key === "telegram" ? "telegram" : "whatsapp")}
          />
        </div>
      ) : null}

      <div
        className="hx-page-actions"
        style={{
          flexWrap: "wrap",
          gap: "var(--hx-space-2)",
          marginTop: "var(--hx-space-3)",
        }}
      >
        <Select
          options={STATUS_OPTS}
          value={filters.status ?? ""}
          onChange={(e) =>
            setFilter({ status: (e.target.value as GroupArchiveFilters["status"]) || undefined })
          }
        />
        <Select
          options={accountOptions}
          value={filters.operator_user_id ?? ""}
          onChange={(e) => setFilter({ operator_user_id: e.target.value || undefined })}
        />
        {!isIm ? (
          <div style={{ width: 200, flex: "0 0 450px" }}>
            <Select
              options={envOptions}
              value={filters.env_id ?? ""}
              onChange={(e) => setFilter({ env_id: e.target.value || undefined })}
            />
          </div>
        ) : null}
        <Button variant="ghost" onClick={reload}>
          {t("刷新")}
        </Button>
        {canExport ? (
          <Button
            variant="secondary"
            onClick={() => {
              setExportGroupId(null);
              setExportOpen(true);
            }}
          >
            {t("导出群成员")}
          </Button>
        ) : null}
      </div>

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={data}
          onRetry={reload}
          isEmpty={(d) => (d.data ?? []).length === 0}
          emptyTitle={groupEmptyTitle}
        >
          {(d) => (
            <>
              <Table columns={cols} rows={d.data ?? []} rowKey={(r) => r.id} />
              <div
                className="hx-row"
                style={{
                  gap: "var(--hx-space-2)",
                  marginTop: "var(--hx-space-3)",
                  alignItems: "center",
                }}
              >
                <Button
                  variant="ghost"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t("上一页")}
                </Button>
                <span className="hx-page-sub">
                  {t("第 {page} 页 · 共 {total} 条", { page, total })}
                </span>
                <Button variant="ghost" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>
                  {t("下一页")}
                </Button>
              </div>
            </>
          )}
        </AsyncView>
      </div>

      <Modal
        open={!!detailId}
        title={!isIm ? `${t("群聊详情")} · ${platformLabel(platform)}` : t("群聊详情")}
        onClose={() => setDetailId(null)}
        footer={
          <Button variant="ghost" onClick={() => setDetailId(null)}>
            {t("关闭")}
          </Button>
        }
      >
        <AsyncView
          loading={detailQuery.loading}
          error={detailQuery.error}
          data={detailQuery.data}
          onRetry={detailQuery.reload}
          isEmpty={(d) => !d}
          emptyTitle={t("暂无详情")}
        >
          {(d) => (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                minHeight: 0,
                flex: 1,
                overflow: "hidden",
              }}
            >
              <div
                className="hx-page-sub"
                style={{
                  display: "grid",
                  gridTemplateColumns: "auto 1fr",
                  gap: "4px 12px",
                  flexShrink: 0,
                }}
              >
                <span>{t("群标题")}</span>
                <span>{d.group.title?.trim() || "—"}</span>
                <span>{t("状态")}</span>
                <span>{d.group.status === "dissolved" ? t("已解散") : t("活跃")}</span>
                {!isIm ? (
                  <>
                    <span>{t("平台")}</span>
                    <span>{platformLabel(d.group.platform ?? platform)}</span>
                  </>
                ) : null}
                <span>{t("人数")}</span>
                <span>{d.group.member_count ?? "—"}</span>
                <span>{t("创建人")}</span>
                <span>{d.group.creator_name?.trim() || "—"}</span>
                <span>{accountLabel}</span>
                <span>{operatorLabel(d.group)}</span>
                {!isIm ? (
                  <>
                    <span>{t("环境")}</span>
                    <span>{d.group.env_id ?? "—"}</span>
                  </>
                ) : null}
                <span>{t("创建时间")}</span>
                <span>{fmtTime(d.group.created_at_src)}</span>
                <span>{t("修改时间")}</span>
                <span>{fmtTime(d.group.updated_at_src)}</span>
                <span>{t("解散时间")}</span>
                <span>{fmtTime(d.group.dissolved_at)}</span>
              </div>
              <div className="hx-page-sub" style={{ fontWeight: 600, flexShrink: 0 }}>
                {t("事件流水")}
              </div>
              {(() => {
                const rows = (d.events ?? []).filter(
                  (e) =>
                    e.event !== "updated" &&
                    !(
                      e.event === "member_count_changed" &&
                      (e.member_count == null || e.member_count <= 0)
                    )
                );
                if (rows.length === 0) return <div className="hx-page-sub">{t("暂无事件")}</div>;
                return (
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      overflow: "auto",
                    }}
                  >
                    <Table
                      columns={eventCols}
                      rows={rows}
                      rowKey={(r) =>
                        `${r.event}|${r.occurred_at}|${r.title ?? ""}|${r.member_count ?? ""}|${r.operator_user_id ?? ""}`
                      }
                    />
                  </div>
                );
              })()}
            </div>
          )}
        </AsyncView>
      </Modal>

      <GroupMemberExportDialog
        open={exportOpen}
        mode={mode}
        platform={platform}
        initialGroupId={exportGroupId}
        onClose={() => {
          setExportOpen(false);
          setExportGroupId(null);
        }}
      />
    </div>
  );
}
