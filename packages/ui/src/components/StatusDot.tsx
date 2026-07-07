export type DotStatus = "online" | "offline" | "busy" | "error";

export interface StatusDotProps {
  status: DotStatus;
  label?: string;
}

export function StatusDot({ status, label }: StatusDotProps) {
  return <span className={`hx-dot hx-dot--${status}`} role="img" aria-label={label ?? status} />;
}
