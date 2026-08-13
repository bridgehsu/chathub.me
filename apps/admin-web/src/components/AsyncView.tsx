/*
 * 统一渲染加载态 / 错误态 / 空态 / 数据。各页面复用，保证四态一致。
 */
import type { ReactNode } from "react";
import { Alert, Button, EmptyState, Skeleton } from "@hx/ui";
import type { ApiError } from "../api/errors";

interface AsyncViewProps<T> {
  loading: boolean;
  error: ApiError | null;
  data: T | null;
  onRetry?: () => void;
  /** 判定空态：默认对数组判空。 */
  isEmpty?: (data: T) => boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  children: (data: T) => ReactNode;
}

function defaultEmpty(data: unknown): boolean {
  return Array.isArray(data) && data.length === 0;
}

export function AsyncView<T>({
  loading,
  error,
  data,
  onRetry,
  isEmpty = defaultEmpty,
  emptyTitle = "暂无数据",
  emptyDescription,
  children,
}: AsyncViewProps<T>) {
  if (loading && data === null) {
    return (
      <div className="hx-stack" aria-busy="true" aria-live="polite">
        <Skeleton height={18} width="40%" />
        <Skeleton height={120} />
      </div>
    );
  }
  if (error) {
    return (
      <Alert tone="danger">
        <div
          className="hx-row"
          style={{
            justifyContent: "space-between",
            gap: "var(--hx-space-3)",
            alignItems: "center",
          }}
        >
          <span>{error.message}</span>
          {onRetry && (
            <Button variant="secondary" onClick={onRetry}>
              重试
            </Button>
          )}
        </div>
      </Alert>
    );
  }
  if (data === null) return null;
  if (isEmpty(data)) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }
  return <>{children(data)}</>;
}
