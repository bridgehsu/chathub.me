import { Button } from "@hx/ui";
import type { ReactNode } from "react";

type PaginationProps = {
  currentPage: number;
  totalLabel: ReactNode;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
};

/** 标准列表分页栏；数据加载和页码状态由页面本身负责。 */
export function Pagination({
  currentPage,
  totalLabel,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
}: PaginationProps) {
  return (
    <div className="hx-monitor-pagination">
      <Button variant="ghost" disabled={!hasPrevious} onClick={onPrevious}>
        上一页
      </Button>
      <span className="hx-page-sub">
        第 {currentPage} 页 · 共 {totalLabel} 条
      </span>
      <Button variant="ghost" disabled={!hasNext} onClick={onNext}>
        下一页
      </Button>
    </div>
  );
}
