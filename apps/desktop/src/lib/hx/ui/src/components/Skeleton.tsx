export interface SkeletonProps {
  width?: string | number;
  height?: string | number;
  radius?: string;
}

export function Skeleton({ width = "100%", height = 14, radius }: SkeletonProps) {
  return (
    <div
      className="hx-skeleton"
      style={{ width, height, borderRadius: radius }}
      aria-hidden
    />
  );
}
