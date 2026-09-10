/*
 * 首页概览。无专用 dashboard API → 从 /users、/audit/logs、/dlp/stats 拼装真实计数。
 * 每张卡片标注来源；某来源无权限(403)/不可达时显示「不可用」，绝不伪造成真实数据。
 */
import { Alert } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { listUsers } from "../../api/usersApi";
import { listAuditLogs } from "../../api/auditApi";
import { getDlpStats } from "../../api/dlpApi";
import { t, useLocale } from "../../i18n";

function todayStartISO(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

interface Metric {
  key: string;
  label: string;
  value: string;
  source: string;
}

async function loadMetrics(): Promise<Metric[]> {
  const since = todayStartISO();
  const [users, audit, dlp] = await Promise.allSettled([
    listUsers(),
    listAuditLogs({
      date_from: since,
      page: 1,
      page_size: 1,
    }),
    getDlpStats(),
  ]);

  const val = <T,>(r: PromiseSettledResult<T>, pick: (v: T) => number): string =>
    r.status === "fulfilled" ? String(pick(r.value)) : "不可用";

  const todayAlerts =
    dlp.status === "fulfilled"
      ? dlp.value.today_level1_locks +
        dlp.value.today_level2_replaces +
        dlp.value.today_level3_alerts
      : NaN;

  return [
    {
      key: "users",
      label: "子账号数",
      value: val(users, (u) => u.length),
      source: "来源 /users",
    },
    {
      key: "audit",
      label: "今日审计数量",
      value: val(audit, (a) => a.pagination?.filtered_total ?? a.rows.length),
      source: "来源 /audit/logs",
    },
    {
      key: "dlp_today",
      label: "今日 DLP 命中",
      value: Number.isNaN(todayAlerts) ? "不可用" : String(todayAlerts),
      source: "来源 /dlp/stats",
    },
    {
      key: "dlp_pending",
      label: "待处理报警",
      value: val(dlp, (d) => d.pending_alerts),
      source: "来源 /dlp/stats",
    },
  ];
}

export function HomePage() {
  useLocale();
  const { data, loading, error } = useAsync(() => loadMetrics(), []);

  return (
    <div className="hx-admin__content-inner">
      <div className="hx-page-title">
        {t("首页 · 概览")}
        <span className="hx-page-sub">{t("真实计数（按来源拼装）")}</span>
      </div>
      {error && <Alert tone="danger">{error.message}</Alert>}
      <div className="hx-metric-grid">
        {(data ?? []).map((m) => (
          <div key={m.key} className="hx-metric">
            <div className="hx-metric__label">{t(m.label)}</div>
            <div className="hx-metric__value">
              {loading ? "…" : m.value === "不可用" ? t("不可用") : m.value}
            </div>
            <div className="hx-metric__hint">{t(m.source)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
