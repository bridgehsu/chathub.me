import type { ReactNode } from "react";

type MonitorTablePanelProps = {
  children: ReactNode;
};

/** 监控相关列表页共用的表格卡片容器。 */
export function MonitorTablePanel({ children }: MonitorTablePanelProps) {
  return (
    <div className="hx-monitor-table-panel">
      <div className="hx-monitor-table-panel__body">{children}</div>
    </div>
  );
}
