import type { ReactNode } from "react";

export interface TooltipProps {
  content: string;
  children: ReactNode;
}

export function Tooltip({ content, children }: TooltipProps) {
  return (
    <span className="hx-tooltip" tabIndex={0}>
      {children}
      <span className="hx-tooltip__bubble" role="tooltip">
        {content}
      </span>
    </span>
  );
}
