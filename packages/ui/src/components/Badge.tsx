import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "success" | "info" | "warning" | "danger";

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
}

export function Badge({ tone = "neutral", children }: BadgeProps) {
  return <span className={`hx-badge hx-badge--${tone}`}>{children}</span>;
}
