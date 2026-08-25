interface DeviceSummaryProps {
  total: number;
  online: number | null;
  offline: number | null;
  statusFilter: "" | "online" | "offline";
  loading?: boolean;
  onFilterStatus: (status: "" | "online" | "offline") => void;
}

export function DeviceSummary({
  total,
  online,
  offline,
  statusFilter,
  loading,
  onFilterStatus,
}: DeviceSummaryProps) {
  const onlineDisplay = loading && online === null ? "—" : (online ?? "—");
  const offlineDisplay = loading && offline === null ? "—" : (offline ?? "—");

  return (
    <div className="hx-monitor-summary" aria-label="终端概览">
      <button
        type="button"
        className={`hx-monitor-summary__item hx-monitor-summary__item--clickable${statusFilter === "" ? " hx-monitor-summary__item--active" : ""}`}
        onClick={() => onFilterStatus("")}
      >
        <span>终端总数</span>
        <strong>{loading ? "—" : total.toLocaleString()}</strong>
      </button>
      <button
        type="button"
        className={`hx-monitor-summary__item hx-monitor-summary__item--clickable hx-monitor-summary__item--online${statusFilter === "online" ? " hx-monitor-summary__item--active" : ""}`}
        onClick={() => onFilterStatus("online")}
      >
        <span>在线</span>
        <strong>{onlineDisplay}</strong>
      </button>
      <button
        type="button"
        className={`hx-monitor-summary__item hx-monitor-summary__item--clickable hx-monitor-summary__item--offline${statusFilter === "offline" ? " hx-monitor-summary__item--active" : ""}`}
        onClick={() => onFilterStatus("offline")}
      >
        <span>离线</span>
        <strong>{offlineDisplay}</strong>
      </button>
    </div>
  );
}
