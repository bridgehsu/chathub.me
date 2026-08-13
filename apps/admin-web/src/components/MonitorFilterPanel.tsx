import type { ReactNode } from "react";

type MonitorFilterPanelProps = {
  children: ReactNode;
  actions?: ReactNode;
};

/** 监控相关列表页共用的筛选区布局。 */
export function MonitorFilterPanel({ children, actions }: MonitorFilterPanelProps) {
  return (
    <div className="hx-monitor-filter-panel">
      <div className="hx-monitor-filters">
        {children}
        {actions !== undefined ? <span className="hx-monitor-config">{actions}</span> : null}
      </div>
    </div>
  );
}
