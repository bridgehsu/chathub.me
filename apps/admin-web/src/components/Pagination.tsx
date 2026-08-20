import { ConfigProvider, Pagination as AntdPagination } from "antd";
import zhCN from "antd/locale/zh_CN";

type PaginationProps = {
  current: number;
  total: number;
  pageSize?: number;
  onChange: (page: number, pageSize: number) => void;
  showSizeChanger?: boolean;
  pageSizeOptions?: string[];
};

/** 列表分页：Antd 标准页码、每页条数、快速跳转（中文）。 */
export function Pagination({
  current,
  total,
  pageSize = 20,
  onChange,
  showSizeChanger = true,
  pageSizeOptions = ["10", "20", "50", "100"],
}: PaginationProps) {
  return (
    <div className="hx-monitor-pagination">
      <ConfigProvider locale={zhCN}>
        <AntdPagination
          current={current}
          total={total}
          pageSize={pageSize}
          showSizeChanger={showSizeChanger}
          pageSizeOptions={pageSizeOptions}
          showQuickJumper
          showTotal={(count) => `共 ${count} 条`}
          onChange={onChange}
          onShowSizeChange={onChange}
        />
      </ConfigProvider>
    </div>
  );
}
