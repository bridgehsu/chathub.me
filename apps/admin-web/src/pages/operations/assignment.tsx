/*
 * #5 客服顺序分配 & 客户来源追踪。
 * 接入 GET/PUT /assignment/config，GET /customers。
 * Admin/Manager 可查看，Admin/Manager 可改策略。
 */
import { useMemo, useState } from "react";
import { Table, Select, Input, Button, Alert, Badge, Switch } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  getAssignmentConfig,
  updateAssignmentConfig,
  listCustomers,
  type CustomerFilters,
} from "../../api/assignmentApi";
import { ApiError } from "../../api/errors";
import type { CustomerRow, AssignmentConfig } from "../../api/types";
import { t, useLocale } from "../../i18n";

const PAGE_SIZE = 20;

export function AssignmentPage() {
  const locale = useLocale();
  const { user, matrix } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "ASSIGNMENT_WRITE");

  const PLATFORM_OPTS = useMemo(
    () => [
      { value: "", label: t("全部平台") },
      { value: "whatsapp", label: "WhatsApp" },
      { value: "telegram", label: "Telegram" },
      { value: "instagram", label: "Instagram" },
      { value: "other", label: t("其他") },
    ],
    [locale]
  );

  const STATUS_OPTS = useMemo(
    () => [
      { value: "", label: t("全部状态") },
      { value: "active", label: t("活跃") },
      { value: "closed", label: t("已关闭") },
    ],
    [locale]
  );

  const SCOPE_OPTS = useMemo(
    () => [
      { value: "env", label: t("按会话环境") },
      { value: "team", label: t("按团队") },
    ],
    [locale]
  );

  const customerCols: TableColumn<CustomerRow>[] = useMemo(
    () => [
      {
        key: "first_seen_at",
        header: t("首次出现"),
        render: (r) => new Date(r.first_seen_at).toLocaleString(),
      },
      {
        key: "platform",
        header: t("平台"),
        render: (r) => <Badge tone="neutral">{r.platform}</Badge>,
      },
      {
        key: "source",
        header: t("来源"),
        render: (r) => r.source,
      },
      { key: "ref_masked", header: t("联系人（脱敏）") },
      {
        key: "display_name_masked",
        header: t("显示名"),
        render: (r) => r.display_name_masked ?? "—",
      },
      {
        key: "assigned_user_id",
        header: t("分配客服"),
        render: (r) => r.assigned_user_id ?? <span className="hx-page-sub">{t("未分配")}</span>,
      },
      {
        key: "assigned_at",
        header: t("分配时间"),
        render: (r) => (r.assigned_at ? new Date(r.assigned_at).toLocaleString() : "—"),
      },
      {
        key: "status",
        header: t("状态"),
        render: (r) => (
          <Badge tone={r.status === "active" ? "success" : "neutral"}>
            {r.status === "active" ? t("活跃") : t("已关闭")}
          </Badge>
        ),
      },
    ],
    [locale]
  );

  // 分配策略
  const {
    data: config,
    loading: cfgLoading,
    error: cfgError,
    reload: reloadConfig,
  } = useAsync(() => getAssignmentConfig(), []);
  const [cfgDraft, setCfgDraft] = useState<AssignmentConfig | null>(null);
  const [cfgSaving, setCfgSaving] = useState(false);
  const [cfgActionError, setCfgActionError] = useState<string | null>(null);

  const displayConfig = cfgDraft ?? config;

  async function saveConfig() {
    if (!displayConfig) return;
    setCfgSaving(true);
    setCfgActionError(null);
    try {
      await updateAssignmentConfig(displayConfig);
      setCfgDraft(null);
      reloadConfig();
    } catch (e) {
      setCfgActionError(e instanceof ApiError ? e.message : t("保存失败"));
    } finally {
      setCfgSaving(false);
    }
  }

  // 客户列表
  const [filters, setFilters] = useState<CustomerFilters>({});
  const [page, setPage] = useState(1);
  const query: CustomerFilters = {
    ...filters,
    page,
    page_size: PAGE_SIZE,
  };
  const {
    data: customers,
    loading: custLoading,
    error: custError,
    reload: reloadCustomers,
  } = useAsync(() => listCustomers(query), [JSON.stringify(query)]);

  function setFilter(patch: Partial<CustomerFilters>) {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  }

  const total = customers?.pagination?.filtered_total ?? 0;
  const hasNext = page * PAGE_SIZE < total;

  return (
    <div>
      <div className="hx-page-title">{t("客服分配")}</div>

      {/* 分配策略 */}
      <div style={{ marginBottom: "var(--hx-space-4)" }}>
        <div className="hx-page-sub" style={{ fontWeight: 600, marginBottom: "var(--hx-space-2)" }}>
          {t("分配策略")}
        </div>
        <AsyncView loading={cfgLoading} error={cfgError} data={config} onRetry={reloadConfig}>
          {() =>
            displayConfig ? (
              <div
                className="hx-row"
                style={{
                  gap: "var(--hx-space-3)",
                  flexWrap: "wrap",
                  alignItems: "flex-end",
                }}
              >
                <label>
                  <div className="hx-page-sub">{t("分配范围")}</div>
                  <Select
                    options={SCOPE_OPTS}
                    value={displayConfig.scope}
                    disabled={!canWrite}
                    onChange={(e) =>
                      setCfgDraft({ ...displayConfig, scope: e.target.value as "env" | "team" })
                    }
                  />
                </label>
                <label>
                  <div className="hx-page-sub">{t("跳过离线客服")}</div>
                  <Switch
                    checked={displayConfig.skip_offline}
                    disabled={!canWrite}
                    onChange={(v) => setCfgDraft({ ...displayConfig, skip_offline: v })}
                  />
                </label>
                <label>
                  <div className="hx-page-sub">{t("按平台分别轮询")}</div>
                  <Switch
                    checked={displayConfig.per_platform}
                    disabled={!canWrite}
                    onChange={(v) => setCfgDraft({ ...displayConfig, per_platform: v })}
                  />
                </label>
                {canWrite && cfgDraft && (
                  <Button onClick={() => void saveConfig()} disabled={cfgSaving}>
                    {cfgSaving ? t("保存中…") : t("保存策略")}
                  </Button>
                )}
                {canWrite && cfgDraft && (
                  <Button variant="ghost" onClick={() => setCfgDraft(null)}>
                    {t("取消")}
                  </Button>
                )}
              </div>
            ) : null
          }
        </AsyncView>
        {cfgActionError && (
          <div style={{ marginTop: "var(--hx-space-2)" }}>
            <Alert tone="danger">{cfgActionError}</Alert>
          </div>
        )}
      </div>

      {/* 客户列表 */}
      <div className="hx-page-sub" style={{ fontWeight: 600, marginBottom: "var(--hx-space-2)" }}>
        {t("客户列表（脱敏）")}
      </div>
      <Alert tone="info">
        {t("联系人号码以脱敏形式显示。查看原始号码需 SENSITIVE_VIEW 权限并记录审计。")}
      </Alert>
      <div className="hx-page-actions" style={{ flexWrap: "wrap", gap: "var(--hx-space-2)" }}>
        <Select
          options={PLATFORM_OPTS}
          value={filters.platform ?? ""}
          onChange={(e) => setFilter({ platform: e.target.value || undefined })}
        />
        <Select
          options={STATUS_OPTS}
          value={filters.status ?? ""}
          onChange={(e) =>
            setFilter({ status: (e.target.value as CustomerFilters["status"]) || undefined })
          }
        />
        <Input
          placeholder={t("分配客服 user_id")}
          value={filters.assigned_user_id ?? ""}
          onChange={(e) => setFilter({ assigned_user_id: e.target.value || undefined })}
        />
        <Button variant="ghost" onClick={reloadCustomers}>
          {t("刷新")}
        </Button>
      </div>

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={custLoading}
          error={custError}
          data={customers}
          onRetry={reloadCustomers}
          isEmpty={(d) => (d.data ?? []).length === 0}
          emptyTitle={t("暂无客户记录")}
        >
          {(d) => (
            <>
              <Table columns={customerCols} rows={d.data ?? []} rowKey={(r) => r.id} />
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
    </div>
  );
}
