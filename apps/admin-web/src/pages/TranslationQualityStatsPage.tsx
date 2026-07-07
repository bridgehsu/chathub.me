import { Badge, Card, Alert } from "@hx/ui";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { getQualityStats } from "../api/translationQualityApi";

export function TranslationQualityStatsPage() {
  const { data, loading, error, reload } = useAsync(() => getQualityStats(), []);

  return (
    <div className="hx-page">
      <div className="hx-page-header">
        <h2 className="hx-page-title">翻译质量统计</h2>
        <span className="hx-page-sub">质量评分统计。不显示聊天原文、翻译结果原文、敏感信息。仅展示聚合数字。</span>
      </div>

      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={() => false}>
        {(stats) => {
          if (!stats) return <Alert tone="info">暂无质量统计数据</Alert>;
          const lowPct = stats.total_events > 0
            ? Math.round((stats.low_quality_count / stats.total_events) * 100)
            : 0;

          return (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "var(--hx-space-3)" }}>
              <Card>
                <div className="hx-page-sub">总评估次数</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>{stats.total_events}</div>
              </Card>
              <Card>
                <div className="hx-page-sub">低质量次数</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  {stats.low_quality_count}
                  <span style={{ marginLeft: "var(--hx-space-1)" }}>
                    <Badge tone={lowPct > 20 ? "danger" : lowPct > 10 ? "warning" : "success"}>
                      {lowPct}%
                    </Badge>
                  </span>
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">平均质量分</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  <Badge tone={stats.avg_score >= 80 ? "success" : stats.avg_score >= 60 ? "warning" : "danger"}>
                    {stats.avg_score}
                  </Badge>
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">黑名单词命中</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  <Badge tone={stats.blocked_term_hits > 0 ? "danger" : "success"}>{stats.blocked_term_hits}</Badge>
                </div>
              </Card>
              <Card>
                <div className="hx-page-sub">保护词丢失次数</div>
                <div style={{ fontSize: "var(--hx-font-size-xl)", fontWeight: 700 }}>
                  <Badge tone={stats.protected_term_missing_count > 0 ? "warning" : "success"}>{stats.protected_term_missing_count}</Badge>
                </div>
              </Card>

              {Object.keys(stats.provider_breakdown).length > 0 && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <Card>
                    <div className="hx-page-sub" style={{ marginBottom: "var(--hx-space-2)" }}>Provider 质量对比</div>
                    <div style={{ display: "flex", gap: "var(--hx-space-3)", flexWrap: "wrap" }}>
                      {Object.entries(stats.provider_breakdown).map(([prov, pb]) => (
                        <div key={prov} style={{ textAlign: "center" }}>
                          <div style={{ fontWeight: 600 }}>{prov}</div>
                          <div className="hx-page-sub">{pb.count} 次</div>
                          <Badge tone={pb.avg_score >= 80 ? "success" : pb.avg_score >= 60 ? "warning" : "danger"}>
                            均分 {pb.avg_score}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </Card>
                </div>
              )}

              <div style={{ gridColumn: "1 / -1" }}>
                <Card>
                  <div className="hx-page-sub" style={{ marginBottom: "var(--hx-space-2)" }}>今日统计</div>
                  <div style={{ display: "flex", gap: "var(--hx-space-3)" }}>
                    <span>总计: <strong>{stats.today_counts.total}</strong></span>
                    <span>低质量: <Badge tone={stats.today_counts.low_quality > 0 ? "warning" : "success"}>{stats.today_counts.low_quality}</Badge></span>
                    <span>黑名单命中: <Badge tone={stats.today_counts.blocked_term_hits > 0 ? "danger" : "success"}>{stats.today_counts.blocked_term_hits}</Badge></span>
                  </div>
                </Card>
              </div>

              <div style={{ gridColumn: "1 / -1" }}>
                <Alert tone="info">
                  no_chat_text_logged: true · no_translation_text_stored: true
                </Alert>
              </div>
            </div>
          );
        }}
      </AsyncView>
    </div>
  );
}
