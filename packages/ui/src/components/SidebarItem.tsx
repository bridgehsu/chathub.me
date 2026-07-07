import type { ReactNode } from "react";

export interface SidebarItemProps {
  label: string;
  icon?: ReactNode;
  selected?: boolean;
  planned?: boolean;
  onClick?: () => void;
}

export function SidebarItem({ label, icon, selected, planned, onClick }: SidebarItemProps) {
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
      {planned && <span style={{ marginLeft: "auto", fontSize: "var(--hx-fs-12)" }}>规划</span>}
    </button>
  );
}
