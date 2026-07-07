import type { ReactNode } from "react";
import { IconSparkleEmpty } from "./icons";

export interface EmptyStateProps {
  /** 可选自定义图标节点；不传则使用默认单色 SVG。 */
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="hx-empty">
      <div className="hx-empty__glyph">{icon ?? <IconSparkleEmpty size={28} />}</div>
      <div style={{ color: "var(--hx-text-primary)", fontWeight: 500 }}>{title}</div>
      {description && <div>{description}</div>}
      {action}
    </div>
  );
}
