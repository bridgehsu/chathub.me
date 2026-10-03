import type { ReactNode } from "react";

export interface SidebarItemProps {
  label: string;
  icon?: ReactNode;
  selected?: boolean;
  planned?: boolean;
  badge?: number;
  onClick?: () => void;
}

export function SidebarItem({ label, icon, selected, planned, badge, onClick }: SidebarItemProps) {
  const classes = [
    "hx-sidebar-item",
    selected ? "hx-sidebar-item--selected" : "",
    planned ? "hx-sidebar-item--planned" : ""
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      className={classes}
      aria-current={selected ? "page" : undefined}
      disabled={planned}
      title={planned ? "第二版规划，敬请期待" : undefined}
      onClick={onClick}
    >
      {icon && <span aria-hidden>{icon}</span>}
      <span>{label}</span>
      {typeof badge === "number" && badge > 0 ? (
        <span className="hx-sidebar-item__badge" aria-label={`${badge} 条待处理`}>
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
      {planned && <span style={{ marginLeft: "auto", fontSize: "var(--hx-fs-12)" }}>规划</span>}
    </button>
  );
}
