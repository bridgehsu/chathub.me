/*
 * 操作日志。接入 GET /audit/logs。只读、无删除。
 * 红线：只展示 metadata_summary（脱敏摘要），绝不展示 metadata_encrypted / 聊天正文 /
 *       敏感原文 / DOM HTML / 截图路径。摘要由后端脱敏白名单产出。
 */
import { useMemo, useState } from "react";
import { Table, Select, Input, Alert, Button } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { LocaleDateInput } from "../../components/LocaleDateInput";
import { listAuditLogs, type AuditFilters } from "../../api/auditApi";
import type { AuditLogRow } from "../../api/types";
import { t, useLocale } from "../../i18n";

const ACTION_OPTS = [
  { value: "", label: "全部动作" },
  { value: "AUTH_LOGIN", label: "登录" },
  { value: "AUTH_LOGIN_FAILED", label: "登录失败" },
  { value: "AUTH_LOGOUT", label: "登出" },
  { value: "USER_CREATE", label: "创建用户" },
  { value: "USER_UPDATE", label: "修改用户" },
  { value: "USER_DISABLE", label: "停用用户" },
  { value: "PERMISSION_DENIED", label: "权限拒绝" },
  { value: "DLP_POLICY_UPDATE", label: "DLP 规则变更" },
  { value: "DLP_ALERT_ACK", label: "DLP 报警确认" },
];
const ROLE_OPTS = [
  { value: "", label: "全部角色" },
  { value: "Admin", label: "Admin" },
  { value: "Manager", label: "Manager" },
  { value: "Agent", label: "Agent" },
];
const PLATFORM_OPTS = [
  { value: "", label: "全部平台" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" },
];

const PAGE_SIZE = 20;

/** 摘要安全渲染：只展示白名单内的标量键，对象/数组折叠为计数，绝不展开原文。 */
function renderSummary(summary: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(summary)) {
    if (k === "platform") continue; // 单列展示
    if (v === null || v === undefined) continue;
    if (typeof v === "object") {
      parts.push(`${k}=[${Array.isArray(v) ? v.length : Object.keys(v).length}]`);
    } else {
      parts.push(`${k}=${String(v)}`);
    }
  }
  return parts.length ? parts.join(" · ") : "—";
}

export function AuditLogsPage() {
  useLocale();
  const [filters, setFilters] = useState<AuditFilters>({});
  const [page, setPage] = useState(1);

  const query = useMemo<AuditFilters>(
    () => ({
      ...filters,
      page,
      page_size: PAGE_SIZE,
    }),
    [filters, page]
  );
  const { data, loading, error, reload } = useAsync(() => listAuditLogs(query), [query]);

  function setFilter(patch: Partial<AuditFilters>) {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  }

  const total = data?.pagination?.filtered_total ?? 0;
  const hasNext = page * PAGE_SIZE < total;

  const cols: TableColumn<AuditLogRow>[] = [
    {
      key: "created_at",
      header: t("时间"),
      render: (r) => new Date(r.created_at).toLocaleString(),
    },
    {
      key: "user_id",
      header: t("操作人"),
      render: (r) => r.user_id ?? "—",
    },
    {
      key: "role",
      header: t("角色"),
      render: (r) => r.role ?? "—",
    },
    { key: "action_type", header: t("动作") },
    {
      key: "reason_code",
      header: "reason code",
      render: (r) => r.reason_code ?? "—",
    },
    {
      key: "platform",
      header: t("平台"),
      render: (r) => r.platform ?? "—",
    },
    {
      key: "metadata_summary",
      header: t("摘要（脱敏）"),
      render: (r) => <span className="hx-page-sub">{renderSummary(r.metadata_summary)}</span>,
    },
  ];

  return (
    <div>
      <div className="hx-page-title">{t("操作日志")}</div>
      <Alert tone="info">
        {t("只读 · 不可删除 · 仅展示脱敏摘要（metadata_summary）。不含聊天正文、敏感原文、DOM、截图。")}
      </Alert>

      <div className="hx-page-actions" style={{ flexWrap: "wrap", gap: "var(--hx-space-2)" }}>
        <Select
          options={ACTION_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={filters.action_type ?? ""}
          onChange={(e) => setFilter({ action_type: e.target.value || undefined })}
        />
        <Select
          options={ROLE_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={filters.role ?? ""}
          onChange={(e) => setFilter({ role: e.target.value || undefined })}
        />
        <Select
          options={PLATFORM_OPTS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={filters.platform ?? ""}
          onChange={(e) => setFilter({ platform: e.target.value || undefined })}
        />
        <Input
          placeholder="user_id"
          value={filters.user_id ?? ""}
          onChange={(e) => setFilter({ user_id: e.target.value || undefined })}
        />
        <Input
          placeholder="reason_code"
          value={filters.reason_code ?? ""}
          onChange={(e) => setFilter({ reason_code: e.target.value || undefined })}
        />
        <LocaleDateInput
          aria-label={t("开始日期")}
          value={filters.date_from}
          onChange={(next) => setFilter({ date_from: next })}
        />
        <LocaleDateInput
          aria-label={t("结束日期")}
          value={filters.date_to}
          onChange={(next) => setFilter({ date_to: next })}
        />
      </div>

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={data}
          onRetry={reload}
          isEmpty={(d) => d.rows.length === 0}
          emptyTitle={t("无匹配日志")}
        >
          {(d) => (
            <>
              <Table columns={cols} rows={d.rows} rowKey={(r) => r.id} />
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
