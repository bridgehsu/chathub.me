import { Badge, Card, Alert } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { getQualityStats } from "../../api/translationQualityApi";
import { t, useLocale } from "../../i18n";

export function TranslationQualityStatsPage() {
  useLocale();
  const { data, loading, error, reload } = useAsync(() => getQualityStats(), []);

  return (
    <div className="hx-page">
      <div className="hx-page-header">
        <h2 className="hx-page-title">{t("翻译质量统计")}</h2>
        <span className="hx-page-sub">
          {t("质量评分统计。不显示聊天原文、翻译结果原文、敏感信息。仅展示聚合数字。")}
        </span>
      </div>

      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={() => false}>
        {(stats) => {
          if (!stats) return <Alert tone="info">{t("暂无质量统计数据")}</Alert>;
          const lowPct =
            stats.total_events > 0
              ? Math.round((stats.low_quality_count / stats.total_events) * 100)
              : 0;
          const lowPctMedium = lowPct > 10 ? "warning" : "success";
          const lowPctTone = lowPct > 20 ? "danger" : lowPctMedium;
          const avgScoreLow = stats.avg_score >= 60 ? "warning" : "danger";
          const avgScoreTone = stats.avg_score >= 80 ? "success" : avgScoreLow;

          return (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                gap: "var(--hx-space-3)",
              }}
            >
              <Card>
                <div className="hx-page-sub">{t("总评估次数")}</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  {stats.total_events}
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">{t("低质量次数")}</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  {stats.low_quality_count}
                  <span style={{ marginLeft: "var(--hx-space-1)" }}>
                    <Badge tone={lowPctTone}>{lowPct}%</Badge>
                  </span>
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">{t("平均质量分")}</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  <Badge tone={avgScoreTone}>{stats.avg_score}</Badge>
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">{t("黑名单词命中")}</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  <Badge tone={stats.blocked_term_hits > 0 ? "danger" : "success"}>
                    {stats.blocked_term_hits}
                  </Badge>
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">{t("保护词丢失次数")}</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  <Badge tone={stats.protected_term_missing_count > 0 ? "warning" : "success"}>
                    {stats.protected_term_missing_count}
                  </Badge>
                </div>
              </Card>

              {Object.keys(stats.provider_breakdown).length > 0 && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <Card>
                    <div className="hx-page-sub" style={{ marginBottom: "var(--hx-space-2)" }}>
                      {t("Provider 质量对比")}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        gap: "var(--hx-space-3)",
                        flexWrap: "wrap",
                      }}
                    >
                      {Object.entries(stats.provider_breakdown).map(([prov, pb]) => {
                        const provScoreLow = pb.avg_score >= 60 ? "warning" : "danger";
                        const provScoreTone = pb.avg_score >= 80 ? "success" : provScoreLow;
                        return (
                          <div key={prov} style={{ textAlign: "center" }}>
                            <div style={{ fontWeight: 600 }}>{prov}</div>
                            <div className="hx-page-sub">
                              {pb.count} {t("次")}
                            </div>
                            <Badge tone={provScoreTone}>
                              {t("均分")} {pb.avg_score}
                            </Badge>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                </div>
              )}

              <div style={{ gridColumn: "1 / -1" }}>
                <Card>
                  <div className="hx-page-sub" style={{ marginBottom: "var(--hx-space-2)" }}>
                    {t("今日统计")}
                  </div>
                  <div style={{ display: "flex", gap: "var(--hx-space-3)" }}>
                    <span>
                      {t("总计:")}
                      <strong>{stats.today_counts.total}</strong>
                    </span>
                    <span>
                      {t("低质量:")}
                      <Badge tone={stats.today_counts.low_quality > 0 ? "warning" : "success"}>
                        {stats.today_counts.low_quality}
                      </Badge>
                    </span>
                    <span>
                      {t("黑名单命中:")}
                      <Badge tone={stats.today_counts.blocked_term_hits > 0 ? "danger" : "success"}>
                        {stats.today_counts.blocked_term_hits}
                      </Badge>
                    </span>
                  </div>
                </Card>
              </div>
            </div>
          );
        }}
      </AsyncView>
    </div>
  );
}
