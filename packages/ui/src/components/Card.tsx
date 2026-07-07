import type { ReactNode } from "react";

export interface CardProps {
  title?: ReactNode;
  children: ReactNode;
}

export function Card({ title, children }: CardProps) {
  return (
    <div className="hx-card">
      {title && <div className="hx-card__header">{title}</div>}
      <div className="hx-card__body">{children}</div>
    </div>
  );
}
